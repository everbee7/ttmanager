import type { RecorderJob } from "@shared/contracts";

export type Capture = {
  stream: MediaStream;
  mime: string;
  hasMic: boolean;
  hasAudio: boolean;
  videoBitsPerSecond: number | undefined;
  setMicMuted: (muted: boolean) => void;
  /** Loudness of what is being recorded right now, 0..1. */
  level: () => number;
  /** Called when the captured screen goes away on its own (a display was unplugged). */
  onEnded: (handler: () => void) => void;
  close: () => void;
};

const VIDEO_TYPES = ["video/mp4;codecs=avc1,mp4a.40.2", "video/webm;codecs=vp9,opus", "video/webm"];
const SILENT_VIDEO_TYPES = ["video/mp4;codecs=avc1", "video/webm;codecs=vp9", "video/webm"];
const AUDIO_TYPES = ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/webm"];

/** The best container this build can write for a recording. MP4 plays everywhere, so it comes first. */
export function pickMime(kind: RecorderJob["kind"], hasAudio: boolean, supported: (type: string) => boolean = (type) => MediaRecorder.isTypeSupported(type)) {
  const types = kind === "audio" ? AUDIO_TYPES : hasAudio ? VIDEO_TYPES : SILENT_VIDEO_TYPES;
  return types.find(supported) ?? "";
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
 * Opens everything a recording needs and returns one stream to record:
 * the screen (cut down to the chosen region), and the microphone and the
 * computer's sound mixed into a single audio track.
 */
export async function openCapture(job: RecorderJob): Promise<Capture> {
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
    const context = new AudioContext({ sampleRate: 48_000 });
    cleanup.push(() => void context.close());
    const mix = context.createMediaStreamDestination();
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

    const tracks: MediaStreamTrack[] = [];
    let videoBitsPerSecond: number | undefined;
    let endedHandler = () => {};
    if (job.kind === "screen") {
      const screenTrack = display?.getVideoTracks()[0];
      if (!screenTrack) throw new Error("Couldn't capture the screen");
      screenTrack.addEventListener("ended", () => endedHandler());
      const settings = screenTrack.getSettings();
      const full = { width: settings.width ?? 1920, height: settings.height ?? 1080 };
      const crop = job.crop ? fitCrop(job.crop, full) : null;
      const video = crop ? cropTrack(screenTrack, crop, cleanup) : screenTrack;
      tracks.push(video);
      const size = crop ?? full;
      videoBitsPerSecond = videoBitrate(size.width, size.height, job.fps, job.quality);
    } else {
      if (!hasAudio) throw new Error(job.mic ? "No microphone was found" : "There is no sound to record");
      // Only the computer's sound was wanted from the screen capture.
      display?.getVideoTracks().forEach((track) => track.stop());
    }
    if (hasAudio) tracks.push(...mix.stream.getAudioTracks());

    const mime = pickMime(job.kind, hasAudio);
    if (!mime) throw new Error("This computer can't record in a supported format");
    const samples = new Float32Array(analyser.fftSize);
    return {
      stream: new MediaStream(tracks),
      mime,
      hasMic: Boolean(mic),
      hasAudio,
      videoBitsPerSecond,
      setMicMuted: (muted) => { micGain.gain.value = muted ? 0 : 1; },
      level: () => {
        if (!hasAudio) return 0;
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += sample * sample;
        // Speech sits around 0.05–0.2 RMS; stretch that over the meter.
        return Math.min(1, Math.sqrt(sum / samples.length) * 5);
      },
      onEnded: (handler) => { endedHandler = handler; },
      close
    };
  } catch (error) {
    close();
    throw error instanceof Error && error.name === "NotAllowedError" ? new Error("Screen capture was refused") : error;
  }
}

type Rect = { x: number; y: number; width: number; height: number };

// Chromium's frame-by-frame access to a video track; not in TypeScript's own DOM types yet.
declare const MediaStreamTrackProcessor: new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> };
declare const MediaStreamTrackGenerator: new (init: { kind: "video" }) => MediaStreamTrack & { writable: WritableStream<VideoFrame> };

/** Keeps a region inside the picture, with the even sizes video encoders need. */
export function fitCrop(crop: Rect, full: { width: number; height: number }): Rect {
  const even = (value: number) => Math.max(2, Math.floor(value / 2) * 2);
  const x = Math.min(Math.max(0, Math.round(crop.x)), Math.max(0, full.width - 2));
  const y = Math.min(Math.max(0, Math.round(crop.y)), Math.max(0, full.height - 2));
  return { x, y, width: even(Math.min(crop.width, full.width - x)), height: even(Math.min(crop.height, full.height - y)) };
}

/** A video track showing only one region of another, frame by frame, without drawing anything. */
function cropTrack(track: MediaStreamTrack, crop: Rect, cleanup: (() => void)[]): MediaStreamTrack {
  const processor = new MediaStreamTrackProcessor({ track });
  const generator = new MediaStreamTrackGenerator({ kind: "video" });
  const abort = new AbortController();
  cleanup.push(() => abort.abort());
  void processor.readable
    .pipeThrough(new TransformStream<VideoFrame, VideoFrame>({
      transform(frame, controller) {
        try {
          // A display that changed resolution mid-recording gives frames the region no longer fits in.
          const fits = crop.x + crop.width <= frame.codedWidth && crop.y + crop.height <= frame.codedHeight;
          controller.enqueue(fits ? new VideoFrame(frame, { visibleRect: crop }) : new VideoFrame(frame));
        } finally {
          frame.close();
        }
      }
    }), { signal: abort.signal })
    .pipeTo(generator.writable)
    .catch(() => undefined);
  return generator;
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
