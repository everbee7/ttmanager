/** Cuts a stream of 16 kHz sound into spoken sentences, from a "is this speech" score for each short frame. */

export const SAMPLE_RATE = 16000;
/** Samples in one frame: 32 ms. */
export const FRAME = 512;

export type SegmenterOptions = {
  /** A frame scoring at least this counts as speech. */
  startThreshold: number;
  /** A frame scoring under this counts as silence once someone is speaking. */
  endThreshold: number;
  /** Speech frames in a row before it counts as someone speaking. */
  minSpeechFrames: number;
  /** Silent frames in a row that end the sentence. */
  endSilenceFrames: number;
  /** A sentence is cut at this length even if the speaker has not stopped. */
  maxFrames: number;
  /** Frames kept from just before the speech was noticed. */
  prerollFrames: number;
  /** Silent frames left at the end of a sentence. */
  tailFrames: number;
};

export const LIVE_OPTIONS: SegmenterOptions = {
  startThreshold: 0.5,
  endThreshold: 0.35,
  minSpeechFrames: 6,
  endSilenceFrames: 22,
  maxFrames: 440,
  prerollFrames: 12,
  tailFrames: 6
};

/** Reading a file: longer pieces give the recogniser more context. */
export const FILE_OPTIONS: SegmenterOptions = { ...LIVE_OPTIONS, endSilenceFrames: 16, maxFrames: 780 };

export type SegmenterEvent =
  | { type: "start" }
  /** `startSample` counts from the first sample ever pushed. `cut` means the speaker was still talking. */
  | { type: "end"; samples: Float32Array; startSample: number; cut: boolean };

export class SpeechSegmenter {
  private preroll: Float32Array[] = [];
  private speech: Float32Array[] = [];
  private speaking = false;
  private run = 0;
  private silence = 0;
  private pushed = 0;
  private startFrame = 0;

  constructor(private options: SegmenterOptions = LIVE_OPTIONS) {}

  get isSpeaking() {
    return this.speaking;
  }

  /** Milliseconds of the sentence being spoken. */
  get currentMs() {
    return this.speaking ? (this.speech.length * FRAME * 1000) / SAMPLE_RATE : 0;
  }

  push(frame: Float32Array, score: number): SegmenterEvent[] {
    const options = this.options;
    const events: SegmenterEvent[] = [];
    this.pushed += 1;
    if (!this.speaking) {
      this.preroll.push(frame);
      if (this.preroll.length > options.prerollFrames) this.preroll.shift();
      this.run = score >= options.startThreshold ? this.run + 1 : 0;
      if (this.run >= options.minSpeechFrames) {
        this.speaking = true;
        this.speech = this.preroll;
        this.startFrame = this.pushed - this.speech.length;
        this.preroll = [];
        this.run = 0;
        this.silence = 0;
        events.push({ type: "start" });
      }
      return events;
    }
    this.speech.push(frame);
    this.silence = score < options.endThreshold ? this.silence + 1 : 0;
    if (this.silence >= options.endSilenceFrames) events.push(this.finish(false));
    else if (this.speech.length >= options.maxFrames) events.push(this.finish(true));
    return events;
  }

  /** The sentence so far, for showing words before it ends. */
  current(): Float32Array | null {
    return this.speaking ? join(this.speech) : null;
  }

  /** Ends the sentence being spoken, if any. */
  flush(): SegmenterEvent[] {
    return this.speaking ? [this.finish(false)] : [];
  }

  reset() {
    this.preroll = [];
    this.speech = [];
    this.speaking = false;
    this.run = 0;
    this.silence = 0;
  }

  private finish(cut: boolean): SegmenterEvent {
    const drop = Math.max(0, Math.min(this.silence, this.speech.length) - this.options.tailFrames);
    const frames = drop > 0 ? this.speech.slice(0, this.speech.length - drop) : this.speech;
    const event: SegmenterEvent = { type: "end", samples: join(frames), startSample: this.startFrame * FRAME, cut };
    this.reset();
    return event;
  }
}

function join(frames: Float32Array[]) {
  const out = new Float32Array(frames.reduce((sum, frame) => sum + frame.length, 0));
  let at = 0;
  for (const frame of frames) {
    out.set(frame, at);
    at += frame.length;
  }
  return out;
}

/** Things the recogniser writes when it hears no words. */
const NOISE = /^(?:[\s.!?,…♪*-]*|thank you\.?|thanks for watching[.!]?|thank you for watching[.!]?|you\.?|bye\.?|okay\.?|so\.?|\.+)$/i;

/**
 * Tidies recognised text: sound notes such as "[BLANK_AUDIO]" or "(music)" go, and so does a short
 * piece that is only one of the phrases the recogniser makes up for noise.
 */
export function cleanCaption(text: string, durationMs: number): string {
  const cleaned = text
    .replace(/\[[^\]]*\]|\([^)]*\)|<\|[^|]*\|>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!/[\p{L}\p{N}]/u.test(cleaned)) return "";
  if (durationMs < 1500 && NOISE.test(cleaned)) return "";
  if (repeats(cleaned)) return "";
  return cleaned;
}

/** The same few words over and over: the recogniser looping on noise. */
function repeats(text: string) {
  const words = text.toLowerCase().split(" ");
  if (words.length < 12) return false;
  for (let size = 1; size <= 4; size++) {
    let same = 0;
    for (let i = size; i < words.length; i++) if (words[i] === words[i - size]) same += 1;
    if (same >= (words.length - size) * 0.85) return true;
  }
  return false;
}

/** Linear resampling to 16 kHz mono, for sound that arrives at another rate. */
export function resampleTo16k(samples: Float32Array, rate: number): Float32Array {
  if (rate === SAMPLE_RATE) return samples;
  const length = Math.floor((samples.length * SAMPLE_RATE) / rate);
  const out = new Float32Array(length);
  const step = rate / SAMPLE_RATE;
  for (let i = 0; i < length; i++) {
    const at = i * step;
    const low = Math.floor(at);
    const high = Math.min(low + 1, samples.length - 1);
    out[i] = samples[low] + (samples[high] - samples[low]) * (at - low);
  }
  return out;
}
