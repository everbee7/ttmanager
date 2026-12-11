/**
 * Speech to text, in its own process so the app stays quick while it works.
 * Sound comes in as 16 kHz mono; a small model marks where someone speaks and Whisper turns each sentence into text.
 * Both models are read from disk: nothing is sent anywhere.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanCaption, FILE_OPTIONS, FRAME, SAMPLE_RATE, SpeechSegmenter } from "./speechSegmenter";

export type EngineRequest =
  | { type: "init"; models: string; language: string }
  | { type: "language"; language: string }
  | { type: "audio"; samples: Float32Array }
  /** End the sentence being spoken now, then answer `flushed`. */
  | { type: "flush" }
  | { type: "file"; job: number; samples: Float32Array }
  | { type: "cancelFile" };

export type EngineEvent =
  | { type: "ready" }
  | { type: "error"; message: string }
  | { type: "speech" }
  | { type: "partial"; text: string }
  /** A finished sentence. `text` is empty when nothing was understood. */
  | { type: "final"; text: string; durationMs: number; language: string }
  | { type: "flushed" }
  | { type: "level"; value: number }
  | { type: "fileSegment"; job: number; text: string; offsetMs: number; language: string }
  | { type: "fileProgress"; job: number; value: number }
  | { type: "fileDone"; job: number; error?: string };

const WHISPER = "onnx-community/whisper-base";
const VAD = "onnx-community/silero-vad";

type Port = { postMessage: (message: EngineEvent) => void; on: (event: "message", handler: (event: { data: EngineRequest }) => void) => void };
const port = (process as unknown as { parentPort: Port }).parentPort;
const post = (event: EngineEvent) => port.postMessage(event);

/* eslint-disable @typescript-eslint/no-explicit-any */
let tf: any;
let asr: any;
let vad: any;
let language = "auto";
/** The language heard in this run of speech, when it is not set. */
let heard = "";
let heardAt = 0;

/** One model call at a time. */
let chain: Promise<unknown> = Promise.resolve();
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const next = chain.then(work, work);
  chain = next.catch(() => undefined);
  return next;
}

async function init(models: string) {
  for (const file of [`${WHISPER}/onnx/encoder_model_quantized.onnx`, `${WHISPER}/onnx/decoder_model_merged_quantized.onnx`, `${VAD}/onnx/model.onnx`]) {
    if (!fs.existsSync(path.join(models, file))) throw new Error("The speech model is missing");
  }
  tf = require("@huggingface/transformers");
  tf.env.allowRemoteModels = false;
  tf.env.allowLocalModels = true;
  tf.env.localModelPath = models;
  tf.env.useFSCache = false;
  // Leave room for the rest of the computer.
  const threads = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));
  const session_options = { intraOpNumThreads: threads, interOpNumThreads: 1 };
  asr = await tf.pipeline("automatic-speech-recognition", WHISPER, { dtype: { encoder_model: "q8", decoder_model_merged: "q8" }, device: "cpu", session_options });
  vad = await tf.AutoModel.from_pretrained(VAD, { config: { model_type: "custom" }, dtype: "fp32", device: "cpu", session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 } });
}

/** The voice detector keeps a little memory between frames. */
class Detector {
  private state = new tf.Tensor("float32", new Float32Array(2 * 1 * 128), [2, 1, 128]);
  private rate = new tf.Tensor("int64", BigInt64Array.from([BigInt(SAMPLE_RATE)]), []);

  async score(frame: Float32Array): Promise<number> {
    const result = await vad({ input: new tf.Tensor("float32", frame, [1, frame.length]), sr: this.rate, state: this.state });
    this.state = result.stateN;
    return Number(result.output.data[0]);
  }
}

/** Which language is being spoken: the model's own first guess. */
async function detectLanguage(samples: Float32Array): Promise<string> {
  try {
    const config = asr.model.generation_config;
    const ids: Record<string, number> = config.lang_to_id ?? {};
    const { input_features } = await asr.processor(samples);
    const start = new tf.Tensor("int64", BigInt64Array.from([BigInt(config.decoder_start_token_id)]), [1, 1]);
    const { logits } = await asr.model({ input_features, decoder_input_ids: start });
    const scores = logits.data as Float32Array;
    const vocab = logits.dims[logits.dims.length - 1];
    const base = scores.length - vocab;
    let best = "en";
    let bestScore = -Infinity;
    for (const [token, id] of Object.entries(ids)) {
      const score = scores[base + id];
      if (score > bestScore) {
        bestScore = score;
        best = token.replace(/[<|>]/g, "");
      }
    }
    return best;
  } catch {
    return "en";
  }
}

async function recognise(samples: Float32Array, partial: boolean): Promise<{ text: string; language: string }> {
  let spoken = language;
  if (spoken === "auto") {
    // A guess from a short piece is replaced as soon as a longer one comes, and any guess after a minute.
    const longEnough = samples.length >= SAMPLE_RATE * 2;
    if (!heard || (!partial && longEnough && Date.now() - heardAt > 60_000)) {
      heard = await detectLanguage(samples);
      heardAt = longEnough ? Date.now() : 0;
    }
    spoken = heard;
  }
  const output = await asr(samples, { language: spoken, task: "transcribe" });
  const text = cleanCaption(String(Array.isArray(output) ? output[0]?.text ?? "" : output?.text ?? ""), (samples.length * 1000) / SAMPLE_RATE);
  return { text, language: spoken };
}

// ---------------------------------------------------------------- live sound

let live: { detector: Detector; segmenter: SpeechSegmenter } | null = null;
let pending = new Float32Array(0);
let feeding: Promise<void> = Promise.resolve();
let busy = 0;
let lastPartialAt = 0;
let lastLevelAt = 0;
let peak = 0;

function feed(samples: Float32Array) {
  feeding = feeding.then(() => consume(samples)).catch((error) => post({ type: "error", message: String(error?.message ?? error) }));
}

async function consume(samples: Float32Array) {
  if (!live) live = { detector: new Detector(), segmenter: new SpeechSegmenter() };
  const joined = new Float32Array(pending.length + samples.length);
  joined.set(pending);
  joined.set(samples, pending.length);
  let at = 0;
  for (; at + FRAME <= joined.length; at += FRAME) {
    const frame = joined.slice(at, at + FRAME);
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    peak = Math.max(peak, Math.sqrt(sum / frame.length));
    const score = await live.detector.score(frame);
    for (const event of live.segmenter.push(frame, score)) {
      if (event.type === "start") {
        lastPartialAt = Date.now();
        post({ type: "speech" });
      } else finishSentence(event.samples);
    }
  }
  pending = joined.slice(at);
  const now = Date.now();
  if (now - lastLevelAt >= 100) {
    post({ type: "level", value: Math.min(1, peak * 6) });
    lastLevelAt = now;
    peak = 0;
  }
  // Show words while the sentence is still being spoken, when the recogniser is free.
  if (live.segmenter.isSpeaking && busy === 0 && now - lastPartialAt >= 1200 && live.segmenter.currentMs >= 900) {
    const soFar = live.segmenter.current();
    if (soFar) {
      lastPartialAt = now;
      busy += 1;
      void exclusive(() => recognise(soFar, true))
        .then((result) => { if (result.text && live?.segmenter.isSpeaking) post({ type: "partial", text: result.text }); })
        .catch(() => undefined)
        .finally(() => { busy -= 1; lastPartialAt = Date.now(); });
    }
  }
}

function finishSentence(samples: Float32Array) {
  busy += 1;
  const durationMs = (samples.length * 1000) / SAMPLE_RATE;
  return exclusive(() => recognise(samples, false))
    .then((result) => post({ type: "final", text: result.text, durationMs, language: result.language }))
    .catch((error) => {
      // Every sentence that started is answered, so the app can keep count.
      post({ type: "final", text: "", durationMs, language });
      post({ type: "error", message: String(error?.message ?? error) });
    })
    .finally(() => { busy -= 1; });
}

async function flush() {
  await feeding;
  const waits: Promise<unknown>[] = [];
  if (live) for (const event of live.segmenter.flush()) if (event.type === "end") waits.push(finishSentence(event.samples));
  await Promise.all(waits);
  await chain;
  live = null;
  pending = new Float32Array(0);
  heard = "";
  post({ type: "flushed" });
}

// ---------------------------------------------------------------- a recording

let canceledJob = -1;
let fileJob = -1;

async function readFile(job: number, samples: Float32Array) {
  fileJob = job;
  try {
    const detector = new Detector();
    const segmenter = new SpeechSegmenter(FILE_OPTIONS);
    const pieces: { samples: Float32Array; startSample: number }[] = [];
    const frames = Math.floor(samples.length / FRAME);
    for (let index = 0; index < frames; index++) {
      if (canceledJob === job) return post({ type: "fileDone", job, error: "canceled" });
      const frame = samples.subarray(index * FRAME, (index + 1) * FRAME);
      for (const event of segmenter.push(frame, await detector.score(frame))) if (event.type === "end") pieces.push(event);
      // Finding the speech is the quick first tenth of the work.
      if (index % 600 === 0) post({ type: "fileProgress", job, value: (index / frames) * 0.1 });
    }
    for (const event of segmenter.flush()) if (event.type === "end") pieces.push(event);
    const total = pieces.reduce((sum, piece) => sum + piece.samples.length, 0) || 1;
    let done = 0;
    let spoken = "";
    for (const piece of pieces) {
      if (canceledJob === job) return post({ type: "fileDone", job, error: "canceled" });
      const result = await exclusive(async () => {
        if (language === "auto" && !spoken && piece.samples.length >= SAMPLE_RATE * 2) spoken = await detectLanguage(piece.samples);
        const use = language === "auto" ? spoken || (await detectLanguage(piece.samples)) : language;
        const output = await asr(piece.samples, { language: use, task: "transcribe" });
        return { text: cleanCaption(String(output?.text ?? ""), (piece.samples.length * 1000) / SAMPLE_RATE), language: use };
      });
      done += piece.samples.length;
      if (result.text) post({ type: "fileSegment", job, text: result.text, offsetMs: Math.round((piece.startSample * 1000) / SAMPLE_RATE), language: result.language });
      post({ type: "fileProgress", job, value: 0.1 + (done / total) * 0.9 });
    }
    post({ type: "fileDone", job });
  } catch (error) {
    post({ type: "fileDone", job, error: String((error as Error)?.message ?? error) });
  } finally {
    fileJob = -1;
  }
}

// ---------------------------------------------------------------- messages

let ready: Promise<void> | null = null;

port.on("message", ({ data }) => {
  if (data.type === "init") {
    language = data.language || "auto";
    ready = init(data.models).then(
      () => post({ type: "ready" }),
      (error) => { post({ type: "error", message: String(error?.message ?? error) }); throw error; }
    );
    ready.catch(() => undefined);
    return;
  }
  if (!ready) return;
  void ready.then(() => {
    if (data.type === "audio") feed(data.samples);
    else if (data.type === "flush") void flush();
    else if (data.type === "language") { language = data.language || "auto"; heard = ""; }
    else if (data.type === "file") void readFile(data.job, data.samples);
    else if (data.type === "cancelFile") canceledJob = fileJob;
  }).catch(() => undefined);
});
