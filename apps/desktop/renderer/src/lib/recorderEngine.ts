import { Mp3Encoder } from "@breezystack/lamejs";
import { Muxer, StreamTarget } from "mp4-muxer";
import type { RecorderJob } from "@shared/contracts";

/** Where the finished file's bytes go. Pieces can arrive out of order; `position` says where each belongs. */
export type Sink = (data: Uint8Array, position: number) => void;

export type Capture = {
  /** The kind of file being written. */
  format: "mp4" | "mp3";
  hasMic: boolean;
  hasAudio: boolean;
  /** The recorded picture in pixels; null for sound only. */
  size: { width: number; height: number } | null;
  setMicMuted: (muted: boolean) => void;
  /** Loudness of what is being recorded right now, 0..1. */
  level: () => number;
  /** Recorded time so far, without the pauses. */
  elapsedMs: () => number;
  /** Bytes written to the file so far. */
  bytes: () => number;
  start: () => void;
  pause: () => void;
  resume: () => void;
  /** Writes what is left and completes the file. */
  stop: () => Promise<void>;
  /** Called when the captured screen goes away on its own (a display was unplugged). */
  onEnded: (handler: () => void) => void;
  /** Called when encoding fails; the recording cannot go on. */
  onError: (handler: (message: string) => void) => void;
  close: () => void;
};

const SAMPLE_RATE = 48_000;
const AUDIO_BITRATE = 160_000;
const MP3_KBPS = 160;
/** A still screen is written again this often, so the file can be searched through and the last picture lasts to the end. */
const STILL_FRAME_MS = 1000;
const KEY_FRAME_US = 4_000_000;
/** The encoder is behind by this many frames: skip new ones until it catches up. */
const MAX_QUEUED_FRAMES = 3;

/**
 * The H.264 flavour for a picture size: High profile, level 4.2 up to Full HD
 * and 5.1 above it. Players read the level to know they can show the file.
 */
export function avcCodec(width: number, height: number) {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  return blocks <= 8704 ? "avc1.64002A" : "avc1.640033";
}

/** Enough bits for sharp text on screen without huge files: scales with the picture size and frame rate. */
export function videoBitrate(width: number, height: number, fps: number, quality: RecorderJob["quality"]) {
  const perPixel = quality === "high" ? 0.14 : 0.07;
  return Math.round(Math.min(30_000_000, Math.max(1_500_000, width * height * fps * perPixel)));
}

/** mm:ss, or h:mm:ss from an hour on. */
export function formatElapsed(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  return hours ? `${hours}:${two(Math.floor((total % 3600) / 60))}:${two(total % 60)}` : `${two(Math.floor(total / 60))}:${two(total % 60)}`;
}

export function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/**
 * Opens everything a recording needs and encodes it straight into the file:
 * the screen (cut down to the chosen region) as H.264, and the microphone and
 * the computer's sound mixed into one AAC track, in an ordinary MP4 that any
 * player can show and search through. Sound alone becomes an MP3.
 */
export async function openCapture(job: RecorderJob, sink: Sink): Promise<Capture> {
  const cleanup: (() => void)[] = [];
  const close = () => { for (const step of cleanup.splice(0)) { try { step(); } catch { /* already gone */ } } };
  try {
    let display: MediaStream | null = null;
    if (job.test) {
      display = testPicture(job.fps, cleanup);
    } else if (job.kind === "screen" || job.systemAudio) {
      display = await navigator.mediaDevices.getDisplayMedia({ video: job.kind === "screen" ? { frameRate: job.fps } : true, audio: job.systemAudio });
    }
    if (display) cleanup.push(() => display!.getTracks().forEach((track) => track.stop()));

    let mic: MediaStream | null = null;
    if (job.mic && !job.test) {
      try {
        mic = await navigator.mediaDevices.getUserMedia({ audio: job.micDeviceId ? { deviceId: { exact: job.micDeviceId } } : true });
      } catch {
        // The chosen microphone is gone: fall back to the default one, and to no microphone at all.
        mic = job.micDeviceId ? await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null) : null;
      }
      if (mic) cleanup.push(() => mic!.getTracks().forEach((track) => track.stop()));
    }

    // Sound: everything goes through one mixer so the recording has a single audio track.
    const context = new AudioContext({ sampleRate: SAMPLE_RATE });
    cleanup.push(() => void context.close());
    const mix = context.createMediaStreamDestination();
    mix.channelCount = 2;
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    let sources = 0;
    const systemTracks = display?.getAudioTracks() ?? [];
    if (systemTracks.length) {
      const node = context.createMediaStreamSource(new MediaStream(systemTracks));
      node.connect(mix);
      node.connect(analyser);
      sources++;
    }
    if (job.test && job.systemAudio) {
      const tone = context.createOscillator();
      const quiet = context.createGain();
      quiet.gain.value = 0.2;
      tone.frequency.value = 440;
      tone.connect(quiet);
      quiet.connect(mix);
      quiet.connect(analyser);
      tone.start();
      sources++;
    }
    const micGain = context.createGain();
    if (mic) {
      context.createMediaStreamSource(mic).connect(micGain);
      micGain.connect(mix);
      micGain.connect(analyser);
      sources++;
    }
    if (context.state !== "running") await context.resume().catch(() => undefined);
    const hasAudio = sources > 0;

    // The clock of the recording: time spent recording, pauses left out.
    let banked = 0;
    let runningSince: number | null = null;
    const elapsedMs = () => banked + (runningSince === null ? 0 : performance.now() - runningSince);
    let stopped = false;
    let written = 0;
    // Encoded so far; the file itself is written in larger pieces, so this runs ahead of it.
    let produced = 0;
    const write: Sink = (data, position) => {
      written = Math.max(written, position + data.byteLength);
      sink(data, position);
    };
    let errorHandler = (_message: string) => {};
    let failed = false;
    const fail = (error: unknown) => {
      if (failed || stopped) return;
      failed = true;
      errorHandler(error instanceof Error && error.message ? `The recording stopped: ${error.message}` : "The recording stopped unexpectedly");
    };
    let endedHandler = () => {};
    const audioTrack = hasAudio ? mix.stream.getAudioTracks()[0] : null;
    const samples = new Float32Array(analyser.fftSize);
    const shared = {
      hasMic: Boolean(mic),
      hasAudio,
      setMicMuted: (muted: boolean) => { micGain.gain.value = muted ? 0 : 1; },
      level: () => {
        if (!hasAudio) return 0;
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += sample * sample;
        // Speech sits around 0.05–0.2 RMS; stretch that over the meter.
        return Math.min(1, Math.sqrt(sum / samples.length) * 5);
      },
      elapsedMs,
      bytes: () => Math.max(written, produced),
      start: () => { if (runningSince === null && !stopped) runningSince = performance.now(); },
      pause: () => { banked = elapsedMs(); runningSince = null; },
      resume: () => { if (runningSince === null && !stopped) runningSince = performance.now(); },
      onEnded: (handler: () => void) => { endedHandler = handler; },
      onError: (handler: (message: string) => void) => { errorHandler = handler; },
      close
    };

    if (job.kind === "audio") {
      if (!audioTrack) throw new Error(job.mic ? "No microphone was found" : "There is no sound to record");
      // Only the computer's sound was wanted from the screen capture.
      display?.getVideoTracks().forEach((track) => track.stop());
      const mp3 = new Mp3Encoder(2, SAMPLE_RATE, MP3_KBPS);
      const put = (piece: Uint8Array) => { if (piece.length) write(new Uint8Array(piece), written); };
      const reading = readSound(audioTrack, cleanup, (left, right) => {
        if (runningSince === null) return;
        put(mp3.encodeBuffer(toInt16(left), toInt16(right)));
      }, fail);
      return {
        ...shared,
        format: "mp3",
        size: null,
        stop: async () => {
          banked = elapsedMs();
          runningSince = null;
          stopped = true;
          reading.stop();
          put(mp3.flush());
        }
      };
    }

    const screenTrack = display?.getVideoTracks()[0];
    if (!screenTrack) throw new Error("Couldn't capture the screen");
    screenTrack.addEventListener("ended", () => endedHandler());
    const settings = screenTrack.getSettings();
    const full = { width: settings.width ?? 1920, height: settings.height ?? 1080 };
    // Always a region with even sides, as video encoders need; the whole picture when none was chosen.
    const crop = fitCrop(job.crop ?? { x: 0, y: 0, ...full }, full);
    const config = await videoConfig(crop.width, crop.height, job.fps, videoBitrate(crop.width, crop.height, job.fps, job.quality));

    const muxer = new Muxer({
      target: new StreamTarget({ onData: write, chunked: true, chunkSize: 1024 * 1024 }),
      video: { codec: "avc", width: crop.width, height: crop.height },
      ...(audioTrack ? { audio: { codec: "aac" as const, numberOfChannels: 2, sampleRate: SAMPLE_RATE } } : {}),
      // The index is written once, at the end, with the full length in it: that is what gives players their progress bar.
      fastStart: false,
      firstTimestampBehavior: "offset"
    });
    const video = new VideoEncoder({ output: (chunk, meta) => { produced += chunk.byteLength; muxer.addVideoChunk(chunk, meta); }, error: fail });
    video.configure(config);
    cleanup.push(() => { if (video.state !== "closed") video.close(); });

    let sound: AudioEncoder | null = null;
    let reading: { stop: () => void } | null = null;
    if (audioTrack) {
      const encoder = new AudioEncoder({ output: (chunk, meta) => { produced += chunk.byteLength; muxer.addAudioChunk(chunk, meta); }, error: fail });
      encoder.configure({ codec: "mp4a.40.2", sampleRate: SAMPLE_RATE, numberOfChannels: 2, bitrate: AUDIO_BITRATE });
      cleanup.push(() => { if (encoder.state !== "closed") encoder.close(); });
      sound = encoder;
      let count = 0;
      reading = readSound(audioTrack, cleanup, (left, right) => {
        if (runningSince === null || encoder.state !== "configured") return;
        // Sound that went missing (a busy moment) must not pull the rest ahead of the picture.
        const due = Math.round((elapsedMs() / 1000) * SAMPLE_RATE) - left.length;
        if (due - count > SAMPLE_RATE * 0.15) count = due;
        const data = new Float32Array(left.length * 2);
        data.set(left, 0);
        data.set(right, left.length);
        const packet = new AudioData({ format: "f32-planar", sampleRate: SAMPLE_RATE, numberOfFrames: left.length, numberOfChannels: 2, timestamp: Math.round((count / SAMPLE_RATE) * 1_000_000), data });
        count += left.length;
        encoder.encode(packet);
        packet.close();
      }, fail);
    }

    // The newest picture is kept, so a screen that stands still can be written again.
    let latest: VideoFrame | null = null;
    cleanup.push(() => { latest?.close(); latest = null; });
    let lastStamp = -1;
    let lastKey = -KEY_FRAME_US;
    let lastEncodedAt = 0;
    const gap = 1_000_000 / job.fps;
    const encode = (stamp: number, force = false) => {
      if (!latest || video.state !== "configured") return;
      if (!force && video.encodeQueueSize > MAX_QUEUED_FRAMES) return;
      const at = Math.max(Math.round(stamp), lastStamp + 1000);
      const frame = new VideoFrame(latest, { timestamp: at, duration: Math.round(gap) });
      const keyFrame = at - lastKey >= KEY_FRAME_US;
      if (keyFrame) lastKey = at;
      lastStamp = at;
      lastEncodedAt = performance.now();
      try {
        video.encode(frame, { keyFrame });
      } finally {
        frame.close();
      }
    };
    const pictures = new MediaStreamTrackProcessor<VideoFrame>({ track: screenTrack }).readable.getReader();
    cleanup.push(() => void pictures.cancel().catch(() => undefined));
    void (async () => {
      for (;;) {
        const { value: frame, done } = await pictures.read();
        if (done || !frame) return;
        try {
          // A display that changed resolution mid-recording gives frames the region no longer fits in.
          const fits = crop.x + crop.width <= frame.codedWidth && crop.y + crop.height <= frame.codedHeight;
          const cut = fits ? new VideoFrame(frame, { visibleRect: crop }) : new VideoFrame(frame);
          latest?.close();
          latest = cut;
          if (runningSince === null) continue;
          const stamp = elapsedMs() * 1000;
          // Faster than asked for: leave the extra pictures out.
          if (stamp - lastStamp >= gap * 0.75) encode(stamp);
        } finally {
          frame.close();
        }
      }
    })().catch(fail);
    const still = window.setInterval(() => {
      if (runningSince !== null && performance.now() - lastEncodedAt >= STILL_FRAME_MS) encode(elapsedMs() * 1000);
    }, 250);
    cleanup.push(() => window.clearInterval(still));

    return {
      ...shared,
      format: "mp4",
      size: { width: crop.width, height: crop.height },
      start: () => {
        if (runningSince !== null || stopped) return;
        runningSince = performance.now();
        encode(0, true);
      },
      stop: async () => {
        const end = elapsedMs();
        banked = end;
        runningSince = null;
        stopped = true;
        window.clearInterval(still);
        reading?.stop();
        // The picture on screen at the end lasts until the end.
        if (end * 1000 - lastStamp > gap) encode(end * 1000, true);
        if (video.state === "configured") await video.flush();
        if (sound?.state === "configured") await sound.flush();
        muxer.finalize();
      }
    };
  } catch (error) {
    close();
    throw error instanceof Error && error.name === "NotAllowedError" ? new Error("Screen capture was refused") : error;
  }
}

/** Encoder settings this computer accepts: its video chip when it has one for H.264, else the processor. */
async function videoConfig(width: number, height: number, fps: number, bitrate: number): Promise<VideoEncoderConfig> {
  const base: VideoEncoderConfig = { codec: avcCodec(width, height), width, height, bitrate, framerate: fps, avc: { format: "avc" }, bitrateMode: "variable", latencyMode: "quality" };
  const tries: VideoEncoderConfig[] = [
    { ...base, hardwareAcceleration: "prefer-hardware" },
    base,
    { ...base, codec: "avc1.640033" },
    { ...base, codec: "avc1.4D4033" },
    { ...base, codec: "avc1.42E033" }
  ];
  for (const config of tries) {
    const answer = await VideoEncoder.isConfigSupported(config).catch(() => null);
    if (answer?.supported) return config;
  }
  throw new Error("This computer can't record video of this size");
}

/** Hands over the mixed sound piece by piece, as left and right samples. */
function readSound(track: MediaStreamTrack, cleanup: (() => void)[], use: (left: Float32Array, right: Float32Array) => void, fail: (error: unknown) => void) {
  const reader = new MediaStreamTrackProcessor<AudioData>({ track }).readable.getReader();
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    void reader.cancel().catch(() => undefined);
  };
  cleanup.push(stop);
  void (async () => {
    while (!stopped) {
      const { value: data, done } = await reader.read();
      if (done || !data) return;
      try {
        if (stopped) return;
        const left = new Float32Array(data.numberOfFrames);
        data.copyTo(left, { planeIndex: 0, format: "f32-planar" });
        let right = left;
        if (data.numberOfChannels > 1) {
          right = new Float32Array(data.numberOfFrames);
          data.copyTo(right, { planeIndex: 1, format: "f32-planar" });
        }
        use(left, right);
      } finally {
        data.close();
      }
    }
  })().catch((error) => { if (!stopped) fail(error); });
  return { stop };
}

function toInt16(samples: Float32Array) {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    out[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  return out;
}

type Rect = { x: number; y: number; width: number; height: number };

// Chromium's frame-by-frame access to a track; not in TypeScript's own DOM types yet.
declare const MediaStreamTrackProcessor: new <T>(init: { track: MediaStreamTrack }) => { readable: ReadableStream<T> };

/** Keeps a region inside the picture, with the even sizes video encoders need. */
export function fitCrop(crop: Rect, full: { width: number; height: number }): Rect {
  const even = (value: number) => Math.max(2, Math.floor(value / 2) * 2);
  const x = Math.min(Math.max(0, Math.round(crop.x)), Math.max(0, full.width - 2));
  const y = Math.min(Math.max(0, Math.round(crop.y)), Math.max(0, full.height - 2));
  return { x, y, width: even(Math.min(crop.width, full.width - x)), height: even(Math.min(crop.height, full.height - y)) };
}

/** A moving picture for trying the recorder without capturing a real screen. */
function testPicture(fps: number, cleanup: (() => void)[]) {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const context = canvas.getContext("2d")!;
  let frame = 0;
  const draw = () => {
    frame++;
    context.fillStyle = "#11131e";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#ff9a1f";
    context.fillRect((frame * 8) % canvas.width, 300, 120, 120);
    context.fillStyle = "#ffffff";
    context.font = "48px sans-serif";
    context.fillText(`frame ${frame}`, 40, 80);
  };
  draw();
  const timer = window.setInterval(draw, 1000 / fps);
  cleanup.push(() => window.clearInterval(timer));
  return canvas.captureStream(fps);
}
