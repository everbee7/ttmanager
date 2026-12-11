import { Muxer, StreamTarget } from "mp4-muxer";
import { keyBefore, sampleAt, type Mp4File, type Mp4Track, type ReadAt } from "./mp4Reader";
import { videoBitrate, videoConfig, type Sink } from "./recorderEngine";
import { cutSpans, keptSpans, muteSpans, stickerChanges, stickersAt, toEdited, type Edit, type Span } from "./veditor";
import { drawSticker } from "./veditorDraw";

const KEY_FRAME_S = 4;
const AUDIO_BITRATE = 160_000;
/** Sound fades this long (seconds) where it is silenced or cut, so there is no click. */
const FADE = 0.008;
/** Neither the picture nor the sound is prepared further ahead of the other than this (seconds). */
const LEAD = 1;

class Stopped extends Error {
  constructor() {
    super("Stopped");
    this.name = "AbortError";
  }
}
const check = (signal: AbortSignal) => { if (signal.aborted) throw new Stopped(); };

/**
 * Waits for an encoder or decoder to get through some of its work. Nothing
 * here waits on a clock alone: a window in the background has its clocks
 * slowed to one tick a second, and saving must not slow down with them. The
 * clock is only the way out if the event never comes.
 */
function worked(target: EventTarget) {
  return new Promise<void>((resolve) => {
    const done = () => { target.removeEventListener("dequeue", done); clearTimeout(timer); resolve(); };
    const timer = setTimeout(done, 300);
    target.addEventListener("dequeue", done);
  });
}

/** Lets the page handle what is waiting (a click on Cancel, a repaint) without a clock. */
function breathe() {
  return new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
    channel.port2.postMessage(0);
  });
}

/** Things handed from a decoder (which pushes) to a loop that takes them one at a time. */
function line<T>(discard: (item: T) => void) {
  const items: T[] = [];
  // One side may be waiting for something to take, the other for room to give.
  const waiting: Array<() => void> = [];
  let ended = false;
  let cleared = false;
  let failure: unknown = null;
  const nudge = () => { for (const call of waiting.splice(0)) call(); };
  const wait = () => new Promise<void>((resolve) => { waiting.push(resolve); });
  return {
    size: () => items.length,
    // A decoder that is being closed may still hand over what it had in the works.
    push: (item: T) => { if (cleared) return discard(item); items.push(item); nudge(); },
    end: () => { ended = true; nudge(); },
    fail: (error: unknown) => { failure = failure ?? error ?? new Error("Couldn't read the video"); nudge(); },
    /** The next item, or null when there are no more. */
    next: async (): Promise<T | null> => {
      for (;;) {
        if (failure) throw failure;
        if (items.length) { const item = items.shift()!; nudge(); return item; }
        if (ended) return null;
        await wait();
      }
    },
    /** For the pushing side: waits while the taker is behind. */
    room: async (most: number) => {
      while (items.length > most && !failure && !ended) await wait();
    },
    clear: () => { cleared = true; for (const item of items.splice(0)) discard(item); ended = true; nudge(); }
  };
}

export function videoDecoderConfig(track: Mp4Track): VideoDecoderConfig {
  return { codec: track.codec, codedWidth: track.width, codedHeight: track.height, ...(track.description ? { description: track.description } : {}) };
}

export function audioDecoderConfig(track: Mp4Track): AudioDecoderConfig {
  return { codec: track.codec, sampleRate: track.sampleRate, numberOfChannels: track.channels, ...(track.description ? { description: track.description } : {}) };
}

/** Says what stands in the way of editing a video, or null when it can be edited. */
export async function editProblem(file: Mp4File): Promise<string | null> {
  const video = file.video;
  if (!video || !video.codec || !video.width || !video.height) return "This kind of video can't be edited";
  const picture = await VideoDecoder.isConfigSupported(videoDecoderConfig(video)).catch(() => null);
  if (!picture?.supported) return "This computer can't read this kind of video";
  if (file.audio) {
    if (!file.audio.codec) return "The sound of this video is of a kind that can't be edited";
    const sound = await AudioDecoder.isConfigSupported(audioDecoderConfig(file.audio)).catch(() => null);
    if (!sound?.supported) return "This computer can't read the sound of this video";
  }
  return null;
}

type Shown = { frame: VideoFrame; from: number; to: number };

/**
 * The pictures of a part of the video, in order, each with the time it is on
 * screen (in seconds of the original, kept inside the part). The first one is
 * the picture that is showing when the part begins.
 */
async function* pictures(track: Mp4Track, read: ReadAt, span: Span, signal: AbortSignal): AsyncGenerator<Shown> {
  const samples = track.samples;
  const frames = line<VideoFrame>((frame) => frame.close());
  const decoder = new VideoDecoder({ output: (frame) => frames.push(frame), error: (error) => frames.fail(error) });
  decoder.configure(videoDecoderConfig(track));
  let halted = false;
  let first = keyBefore(samples, sampleAt(samples, span.start));
  // A picture shown later than it is decoded: start one group earlier, so the picture at the start is there.
  while (first > 0 && samples.pts[first] > span.start + 1e-6) first = keyBefore(samples, first - 1);
  const feeding = (async () => {
    let past = 0;
    for (let index = first; index < samples.count && !halted; index++) {
      // Pictures are not always stored in the order they are shown: a few past the end are still needed.
      if (samples.dts[index] >= span.end && (samples.key[index] || ++past > 16)) break;
      await frames.room(6);
      while (decoder.state === "configured" && decoder.decodeQueueSize > 6 && !halted) await worked(decoder);
      if (halted || decoder.state !== "configured") return;
      const data = await read(samples.offset[index], samples.size[index]);
      if (halted || decoder.state !== "configured") return;
      decoder.decode(new EncodedVideoChunk({ type: samples.key[index] ? "key" : "delta", timestamp: Math.round(samples.pts[index] * 1e6), duration: Math.round(samples.duration[index] * 1e6), data }));
    }
    if (!halted && decoder.state === "configured") await decoder.flush();
    frames.end();
  })().catch((error) => { if (!halted) frames.fail(error); });

  let held: VideoFrame | null = null;
  // The picture that came after the held one; both are given back whatever way this ends.
  let next: VideoFrame | null = null;
  try {
    for (;;) {
      check(signal);
      next = await frames.next();
      if (!next) break;
      const at = next.timestamp / 1e6;
      if (at >= span.end - 1e-6) break;
      if (held && at > span.start + 1e-6) {
        const heldAt = held.timestamp / 1e6;
        if (at > heldAt) yield { frame: held, from: Math.max(heldAt, span.start), to: at };
      }
      held?.close();
      held = next;
      next = null;
    }
    if (held) {
      const heldAt = held.timestamp / 1e6;
      yield { frame: held, from: Math.max(heldAt, span.start), to: span.end };
    }
  } finally {
    halted = true;
    held?.close();
    next?.close();
    frames.clear();
    if (decoder.state !== "closed") decoder.close();
    await feeding;
  }
}

type Heard = { channels: Float32Array[]; at: number };

/** The sound of a part of the video, piece by piece: its samples and the moment (seconds of the original) the piece begins. */
async function* sounds(track: Mp4Track, read: ReadAt, span: Span, signal: AbortSignal): AsyncGenerator<Heard> {
  const samples = track.samples;
  const pieces = line<AudioData>((data) => data.close());
  const decoder = new AudioDecoder({ output: (data) => pieces.push(data), error: (error) => pieces.fail(error) });
  decoder.configure(audioDecoderConfig(track));
  let halted = false;
  // A piece of AAC leans on the one before it: start a little early.
  const first = Math.max(0, sampleAt(samples, span.start) - 3);
  const feeding = (async () => {
    for (let index = first; index < samples.count && !halted; index++) {
      if (samples.dts[index] >= span.end) break;
      await pieces.room(24);
      while (decoder.state === "configured" && decoder.decodeQueueSize > 24 && !halted) await worked(decoder);
      if (halted || decoder.state !== "configured") return;
      const data = await read(samples.offset[index], samples.size[index]);
      if (halted || decoder.state !== "configured") return;
      decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: Math.round(samples.pts[index] * 1e6), duration: Math.round(samples.duration[index] * 1e6), data }));
    }
    if (!halted && decoder.state === "configured") await decoder.flush();
    pieces.end();
  })().catch((error) => { if (!halted) pieces.fail(error); });

  try {
    for (;;) {
      check(signal);
      const data = await pieces.next();
      if (!data) break;
      try {
        const at = data.timestamp / 1e6;
        const rate = data.sampleRate;
        const from = Math.max(0, Math.round((span.start - at) * rate));
        const to = Math.min(data.numberOfFrames, Math.round((span.end - at) * rate));
        if (to <= from) continue;
        const channels: Float32Array[] = [];
        for (let channel = 0; channel < Math.min(2, data.numberOfChannels); channel++) {
          const plane = new Float32Array(to - from);
          data.copyTo(plane, { planeIndex: channel, frameOffset: from, frameCount: to - from, format: "f32-planar" });
          channels.push(plane);
        }
        yield { channels, at: at + from / rate };
      } finally {
        data.close();
      }
    }
  } finally {
    halted = true;
    pieces.clear();
    if (decoder.state !== "closed") decoder.close();
    await feeding;
  }
}

/**
 * How loud a moment of the original is in the edited video: 0 inside a
 * silenced part, fading over a few milliseconds at its edges and at the edges
 * of a cut.
 */
export function gainAt(time: number, mutes: Span[], kept: Span, duration: number) {
  let gain = 1;
  for (const mute of mutes) {
    if (time >= mute.start && time < mute.end) return 0;
    if (time < mute.start && time > mute.start - FADE) gain = Math.min(gain, (mute.start - time) / FADE);
    if (time >= mute.end && time < mute.end + FADE) gain = Math.min(gain, (time - mute.end) / FADE);
  }
  if (kept.start > 0 && time < kept.start + FADE) gain = Math.min(gain, Math.max(0, time - kept.start) / FADE);
  if (kept.end < duration && time > kept.end - FADE) gain = Math.min(gain, Math.max(0, kept.end - time) / FADE);
  return gain;
}

export type ExportJob = {
  file: Mp4File;
  read: ReadAt;
  edit: Edit;
  sink: Sink;
  signal: AbortSignal;
  /** 0..1 as the work goes on. */
  onProgress: (done: number) => void;
};

/**
 * Writes the edited video: the parts that stay, back to back, with the
 * stickers drawn into the picture and the silenced parts quiet. The original
 * file is only read.
 */
export async function exportVideo({ file, read, edit, sink, signal, onProgress }: ExportJob) {
  const video = file.video;
  if (!video) throw new Error("This kind of video can't be edited");
  const audio = file.audio;
  const duration = file.duration;
  const cuts = cutSpans(edit);
  const mutes = muteSpans(edit);
  const kept = keptSpans(duration, cuts);
  const total = kept.reduce((sum, span) => sum + span.end - span.start, 0);
  if (total < 0.05) throw new Error("Nothing is left of the video");

  const even = (value: number) => Math.max(2, Math.floor(value / 2) * 2);
  const width = even(video.width);
  const height = even(video.height);
  // How fast the pictures usually follow each other; a screen that stood still does not count.
  const gaps = Array.from(video.samples.duration.subarray(0, 600)).filter((gap) => gap > 0).sort((a, b) => a - b);
  const fps = Math.min(60, Math.max(10, Math.round(1 / (gaps[Math.floor(gaps.length / 4)] || 1 / 30))));
  const bitrate = Math.round(Math.min(30_000_000, Math.max(video.bitrate * 1.15, videoBitrate(width, height, fps, "standard"))));
  const config = await videoConfig(width, height, fps, bitrate);
  const channels = audio ? Math.min(2, Math.max(1, audio.channels)) : 0;
  const soundConfig: AudioEncoderConfig | null = audio ? { codec: "mp4a.40.2", sampleRate: audio.sampleRate, numberOfChannels: channels, bitrate: channels === 1 ? AUDIO_BITRATE / 2 : AUDIO_BITRATE } : null;
  if (soundConfig && !(await AudioEncoder.isConfigSupported(soundConfig).catch(() => null))?.supported) throw new Error("The sound of this video can't be saved");

  let failure: unknown = null;
  const fail = (error: unknown) => { failure = failure ?? error ?? new Error("Couldn't save the video"); };
  const muxer = new Muxer({
    target: new StreamTarget({ onData: sink, chunked: true, chunkSize: 1024 * 1024 }),
    video: { codec: "avc", width, height },
    ...(soundConfig ? { audio: { codec: "aac" as const, numberOfChannels: channels, sampleRate: soundConfig.sampleRate } } : {}),
    fastStart: false,
    firstTimestampBehavior: "offset"
  });
  const pictureEncoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: fail });
  pictureEncoder.configure(config);
  const soundEncoder = soundConfig ? new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: fail }) : null;
  soundEncoder?.configure(soundConfig!);

  // How far each of the two has got, in seconds of the edited video.
  const reached = { picture: 0, sound: soundEncoder ? 0 : Infinity };
  // The one that is ahead waits here until the other has moved on.
  const waiting: Array<() => void> = [];
  const moved = () => { for (const call of waiting.splice(0)) call(); };
  signal.addEventListener("abort", moved);
  let lastBreath = performance.now();
  const report = () => {
    onProgress(Math.min(1, Math.min(reached.picture, reached.sound) / total));
    moved();
  };
  const turn = async (mine: "picture" | "sound") => {
    const other = mine === "picture" ? "sound" : "picture";
    while (reached[mine] > reached[other] + LEAD) {
      check(signal);
      if (failure) throw failure;
      await new Promise<void>((resolve) => { waiting.push(resolve); setTimeout(resolve, 300); });
    }
    if (performance.now() - lastBreath > 40) {
      await breathe();
      lastBreath = performance.now();
    }
  };

  const sheet = new OffscreenCanvas(width, height);
  const pen = sheet.getContext("2d", { alpha: false });
  if (!pen) throw new Error("Couldn't prepare the picture");

  const drawPictures = async () => {
    let lastKey = -KEY_FRAME_S;
    let lastStamp = -1;
    for (const span of kept) {
      const base = toEdited(span.start, cuts);
      const changes = stickerChanges(edit, span);
      for await (const shown of pictures(video, read, span, signal)) {
        // The picture stays, but what is drawn over it may change while it is on screen.
        const moments = [shown.from, ...changes.filter((time) => time > shown.from + 1e-4 && time < shown.to - 1e-4)];
        for (let n = 0; n < moments.length; n++) {
          check(signal);
          if (failure) throw failure;
          const from = moments[n];
          const to = moments[n + 1] ?? shown.to;
          const stamp = Math.max(lastStamp + 1, Math.round((base + from - span.start) * 1e6));
          const length = Math.max(1, Math.round((to - from) * 1e6));
          const over = stickersAt(edit, from + 1e-4);
          let out: VideoFrame;
          if (!over.length && shown.frame.displayWidth === width && shown.frame.displayHeight === height) {
            out = new VideoFrame(shown.frame, { timestamp: stamp, duration: length });
          } else {
            pen.drawImage(shown.frame, 0, 0, width, height);
            for (const sticker of over) drawSticker(pen, sticker, width, height, sheet);
            out = new VideoFrame(sheet, { timestamp: stamp, duration: length });
          }
          const keyFrame = stamp / 1e6 - lastKey >= KEY_FRAME_S;
          if (keyFrame) lastKey = stamp / 1e6;
          lastStamp = stamp;
          try {
            pictureEncoder.encode(out, { keyFrame });
          } finally {
            out.close();
          }
          while (pictureEncoder.encodeQueueSize > 4 && pictureEncoder.state === "configured" && !failure) await worked(pictureEncoder);
          reached.picture = base + to - span.start;
          report();
          await turn("picture");
        }
      }
      reached.picture = base + span.end - span.start;
      moved();
    }
    reached.picture = Infinity;
    moved();
    if (pictureEncoder.state === "configured") await pictureEncoder.flush();
  };

  const writeSounds = async () => {
    if (!audio || !soundEncoder || !soundConfig) return;
    const rate = soundConfig.sampleRate;
    let written = 0;
    const put = (planes: Float32Array[]) => {
      const length = planes[0].length;
      if (!length) return;
      const data = new Float32Array(length * channels);
      for (let channel = 0; channel < channels; channel++) data.set(planes[Math.min(channel, planes.length - 1)], channel * length);
      const packet = new AudioData({ format: "f32-planar", sampleRate: rate, numberOfFrames: length, numberOfChannels: channels, timestamp: Math.round((written / rate) * 1e6), data });
      written += length;
      soundEncoder.encode(packet);
      packet.close();
    };
    const quiet = (length: number) => { for (let left = length; left > 0; left -= rate) put([new Float32Array(Math.min(left, rate))]); };
    let begun = 0;
    for (const span of kept) {
      // Each part has exactly as many samples as it is long, so the sound never drifts from the picture.
      const want = Math.round((toEdited(span.end, cuts) * rate)) - begun;
      let have = 0;
      const nearMute = mutes.filter((mute) => mute.end + FADE > span.start && mute.start - FADE < span.end);
      for await (const heard of sounds(audio, read, span, signal)) {
        if (failure) throw failure;
        const due = Math.round((heard.at - span.start) * rate);
        // Sound that begins late, or has a hole in it: the gap stays quiet.
        if (due > have + 64) {
          const gap = Math.min(due, want) - have;
          if (gap > 0) { quiet(gap); have += gap; }
        }
        const length = Math.min(heard.channels[0].length, want - have);
        if (length <= 0) continue;
        const planes = heard.channels.map((plane) => plane.subarray(0, length));
        const endsAt = heard.at + length / rate;
        const touched = nearMute.some((mute) => mute.start - FADE < endsAt && mute.end + FADE > heard.at)
          || (span.start > 0 && heard.at < span.start + FADE)
          || (span.end < duration && endsAt > span.end - FADE);
        if (touched) {
          for (let n = 0; n < length; n++) {
            const gain = gainAt(heard.at + n / rate, nearMute, span, duration);
            if (gain < 1) for (const plane of planes) plane[n] *= gain;
          }
        }
        put(planes);
        have += length;
        while (soundEncoder.encodeQueueSize > 16 && soundEncoder.state === "configured" && !failure) await worked(soundEncoder);
        reached.sound = (begun + have) / rate;
        report();
        await turn("sound");
      }
      if (have < want) quiet(want - have);
      begun += want;
      reached.sound = begun / rate;
      moved();
    }
    reached.sound = Infinity;
    moved();
    if (soundEncoder.state === "configured") await soundEncoder.flush();
  };

  try {
    const work = [drawPictures(), writeSounds()];
    // One failing ends the other: each checks `failure` as it goes.
    await Promise.all(work.map((task) => task.catch((error) => { fail(error); reached.picture = Infinity; reached.sound = Infinity; moved(); })));
    if (failure) throw failure;
    check(signal);
    muxer.finalize();
    onProgress(1);
  } finally {
    signal.removeEventListener("abort", moved);
    if (pictureEncoder.state !== "closed") pictureEncoder.close();
    if (soundEncoder && soundEncoder.state !== "closed") soundEncoder.close();
  }
}

/**
 * How loud the video is over time, for drawing its sound: one value (0..1)
 * for each `1 / perSecond` of a second. Reported as it is worked out.
 */
export async function loudness(file: Mp4File, read: ReadAt, perSecond: number, signal: AbortSignal, onPart: (peaks: Float32Array, filled: number) => void) {
  const audio = file.audio;
  if (!audio) return;
  const peaks = new Float32Array(Math.max(1, Math.ceil(file.duration * perSecond)));
  let lastReport = performance.now();
  let filled = 0;
  for await (const heard of sounds(audio, read, { start: 0, end: file.duration }, signal)) {
    const rate = audio.sampleRate;
    const plane = heard.channels[0];
    // Every fourth sample is plenty to see where it is loud.
    for (let n = 0; n < plane.length; n += 4) {
      const slot = Math.floor((heard.at + n / rate) * perSecond);
      if (slot < 0 || slot >= peaks.length) continue;
      const value = Math.abs(plane[n]);
      if (value > peaks[slot]) peaks[slot] = value;
      if (slot > filled) filled = slot;
    }
    if (performance.now() - lastReport > 400) {
      lastReport = performance.now();
      onPart(peaks, filled);
      // The page stays responsive while a long video is read.
      await breathe();
    }
  }
  onPart(peaks, peaks.length);
}
