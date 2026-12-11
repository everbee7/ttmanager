import fs from "node:fs";
import path from "node:path";

export type RecorderSettings = { folder: string; mic: boolean; micDeviceId: string; systemAudio: boolean; countdown: boolean; quality: "standard" | "high"; fps: 30 | 60; lastArea: { x: number; y: number; width: number; height: number } | null };
export type TranscriptionSettings = { auto: boolean; source: "mic" | "system" | "both"; language: string; overlay: boolean };
export type MediaSettings = { recorder: RecorderSettings; transcription: TranscriptionSettings };

const DEFAULTS: MediaSettings = {
  recorder: { folder: "", mic: true, micDeviceId: "", systemAudio: true, countdown: true, quality: "standard", fps: 30, lastArea: null },
  transcription: { auto: false, source: "mic", language: "auto", overlay: true }
};

/**
 * Recording and transcription choices. They describe this computer (a folder,
 * a microphone), so they live in a small file next to the app's other local
 * data instead of in the database that backups carry between machines.
 */
export class MediaSettingsStore {
  private value: MediaSettings | null = null;

  constructor(private dir: () => string, private onChange: (settings: MediaSettings) => void) {}

  get(): MediaSettings {
    if (!this.value) this.value = this.read();
    return structuredClone(this.value);
  }

  update(patch: { recorder?: Partial<RecorderSettings>; transcription?: Partial<TranscriptionSettings> }) {
    const current = this.get();
    const next = normalize({ recorder: { ...current.recorder, ...(patch?.recorder ?? {}) }, transcription: { ...current.transcription, ...(patch?.transcription ?? {}) } });
    this.value = next;
    try {
      fs.mkdirSync(this.dir(), { recursive: true });
      fs.writeFileSync(this.file(), JSON.stringify(next, null, 1));
    } catch {
      // The choices still hold for this session.
    }
    this.onChange(structuredClone(next));
    return structuredClone(next);
  }

  private file() {
    return path.join(this.dir(), "media.json");
  }

  private read() {
    try {
      return normalize(JSON.parse(fs.readFileSync(this.file(), "utf8")));
    } catch {
      return structuredClone(DEFAULTS);
    }
  }
}

function normalize(input: unknown): MediaSettings {
  const raw = (input && typeof input === "object" ? input : {}) as { recorder?: Record<string, unknown>; transcription?: Record<string, unknown> };
  const recorder = raw.recorder ?? {};
  const transcription = raw.transcription ?? {};
  const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
  const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
  return {
    recorder: {
      folder: text(recorder.folder, 1024),
      mic: bool(recorder.mic, DEFAULTS.recorder.mic),
      micDeviceId: text(recorder.micDeviceId, 256),
      systemAudio: bool(recorder.systemAudio, DEFAULTS.recorder.systemAudio),
      countdown: bool(recorder.countdown, DEFAULTS.recorder.countdown),
      quality: recorder.quality === "high" ? "high" : "standard",
      fps: recorder.fps === 60 ? 60 : 30,
      lastArea: area(recorder.lastArea)
    },
    transcription: {
      auto: bool(transcription.auto, DEFAULTS.transcription.auto),
      source: transcription.source === "system" || transcription.source === "both" ? transcription.source : "mic",
      language: /^[a-z]{2,3}$/.test(text(transcription.language, 8)) ? text(transcription.language, 8) : "auto",
      overlay: bool(transcription.overlay, DEFAULTS.transcription.overlay)
    }
  };
}

/** A rectangle on the desktop, or null when the saved value is not one. */
function area(value: unknown) {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const [x, y, width, height] = [raw.x, raw.y, raw.width, raw.height].map((part) => (typeof part === "number" && Number.isFinite(part) ? Math.round(part) : NaN));
  return Number.isNaN(x + y + width + height) || width < 8 || height < 8 ? null : { x, y, width, height };
}
