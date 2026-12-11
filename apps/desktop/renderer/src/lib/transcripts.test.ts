import { describe, expect, it } from "vitest";
import { cleanCaption, FRAME, resampleTo16k, SpeechSegmenter, type SegmenterOptions } from "../../../electron/src/speechSegmenter";
import { mixDown } from "./listenEngine";
import { avcCodec, fitCrop, formatBytes, formatElapsed, videoBitrate } from "./recorderEngine";
import { findHits, languageName, transcriptHtml, transcriptParagraphs, transcriptText, transcriptTitle, wordCount } from "./transcripts";

const OPTIONS: SegmenterOptions = { startThreshold: 0.5, endThreshold: 0.35, minSpeechFrames: 3, endSilenceFrames: 4, maxFrames: 20, prerollFrames: 5, tailFrames: 1 };
const frame = (value: number) => new Float32Array(FRAME).fill(value);

function run(segmenter: SpeechSegmenter, scores: number[]) {
  return scores.flatMap((score, index) => segmenter.push(frame(index), score));
}

describe("speech segmenter", () => {
  it("starts after a few speech frames and ends after silence", () => {
    const segmenter = new SpeechSegmenter(OPTIONS);
    const events = run(segmenter, [0, 0, 0.9, 0.9, 0.9, 0.9, 0.9, 0.1, 0.1, 0.1, 0.1, 0]);
    expect(events.map((event) => event.type)).toEqual(["start", "end"]);
    const end = events[1];
    if (end.type !== "end") throw new Error("no end");
    // Speech was noticed at frame 4; the two quiet frames before it are kept, and one silent frame after.
    expect(end.startSample).toBe(0);
    expect(end.samples.length).toBe(8 * FRAME);
    expect(end.samples[0]).toBe(0);
    expect(end.samples[end.samples.length - 1]).toBe(7);
    expect(end.cut).toBe(false);
    expect(segmenter.isSpeaking).toBe(false);
  });

  it("ignores a short noise", () => {
    const segmenter = new SpeechSegmenter(OPTIONS);
    expect(run(segmenter, [0, 0.9, 0.9, 0, 0.9, 0, 0, 0])).toEqual([]);
  });

  it("does not end on a short pause", () => {
    const segmenter = new SpeechSegmenter(OPTIONS);
    const events = run(segmenter, [0.9, 0.9, 0.9, 0.1, 0.1, 0.9, 0.9, 0.1, 0.1, 0.1]);
    expect(events.map((event) => event.type)).toEqual(["start"]);
    expect(segmenter.current()?.length).toBe(10 * FRAME);
    expect(segmenter.currentMs).toBe(320);
  });

  it("cuts a sentence that runs too long and carries on", () => {
    const segmenter = new SpeechSegmenter(OPTIONS);
    const events = run(segmenter, new Array(42).fill(0.9));
    expect(events.map((event) => event.type)).toEqual(["start", "end", "start", "end"]);
    const [, first, , second] = events;
    if (first.type !== "end" || second.type !== "end") throw new Error("no end");
    expect(first.cut).toBe(true);
    expect(first.samples.length).toBe(20 * FRAME);
    // Nothing is lost between the two pieces.
    expect(second.startSample).toBe(20 * FRAME);
  });

  it("flush ends what is being said", () => {
    const segmenter = new SpeechSegmenter(OPTIONS);
    run(segmenter, [0.9, 0.9, 0.9, 0.9]);
    const events = segmenter.flush();
    expect(events).toHaveLength(1);
    expect(segmenter.flush()).toEqual([]);
  });
});

describe("cleanCaption", () => {
  it("drops sound notes and empty text", () => {
    expect(cleanCaption(" [BLANK_AUDIO] ", 3000)).toBe("");
    expect(cleanCaption("(music) Hello there. [laughs]", 3000)).toBe("Hello there.");
    expect(cleanCaption("...", 3000)).toBe("");
  });

  it("drops made-up phrases only when the sound was short", () => {
    expect(cleanCaption("Thank you.", 800)).toBe("");
    expect(cleanCaption("Thank you.", 2500)).toBe("Thank you.");
  });

  it("drops text that loops", () => {
    expect(cleanCaption(new Array(14).fill("the same").join(" "), 9000)).toBe("");
    expect(cleanCaption("We meet on Monday and then again on Friday to go over the numbers together.", 9000)).not.toBe("");
  });
});

describe("sound helpers", () => {
  it("resamples to 16 kHz", () => {
    const input = new Float32Array(48000).map((_value, index) => index / 48000);
    const out = resampleTo16k(input, 48000);
    expect(out.length).toBe(16000);
    expect(out[8000]).toBeCloseTo(0.5, 4);
    expect(resampleTo16k(input, 16000)).toBe(input);
  });

  it("mixes channels down to one", () => {
    expect(Array.from(mixDown([new Float32Array([1, 0]), new Float32Array([0, 0.5])]))).toEqual([0.5, 0.25]);
    const one = new Float32Array([0.2]);
    expect(mixDown([one])).toBe(one);
    expect(mixDown([]).length).toBe(0);
  });
});

describe("recorder helpers", () => {
  it("formats time and size", () => {
    expect(formatElapsed(0)).toBe("00:00");
    expect(formatElapsed(65_400)).toBe("01:05");
    expect(formatElapsed(3_725_000)).toBe("1:02:05");
    expect(formatBytes(900)).toBe("1 KB");
    expect(formatBytes(1_572_864)).toBe("1.5 MB");
  });

  it("keeps a crop inside the picture, with even sizes", () => {
    expect(fitCrop({ x: 10, y: 20, width: 301, height: 201 }, { width: 1920, height: 1080 })).toEqual({ x: 10, y: 20, width: 300, height: 200 });
    const clipped = fitCrop({ x: 1800, y: 1000, width: 400, height: 400 }, { width: 1920, height: 1080 });
    expect(clipped.x + clipped.width).toBeLessThanOrEqual(1920);
    expect(clipped.y + clipped.height).toBeLessThanOrEqual(1080);
    expect(clipped.width % 2).toBe(0);
    expect(clipped.height % 2).toBe(0);
  });

  it("starts a crop on an even pixel", () => {
    expect(fitCrop({ x: 301, y: 201, width: 640, height: 400 }, { width: 1920, height: 1080 })).toEqual({ x: 300, y: 200, width: 640, height: 400 });
    expect(fitCrop({ x: 1919, y: 1079, width: 50, height: 50 }, { width: 1920, height: 1080 })).toEqual({ x: 1918, y: 1078, width: 2, height: 2 });
  });

  it("picks a video level that fits the picture", () => {
    expect(avcCodec(1280, 720)).toBe("avc1.64002A");
    expect(avcCodec(1920, 1080)).toBe("avc1.64002A");
    expect(avcCodec(2560, 1440)).toBe("avc1.640033");
    expect(avcCodec(3840, 2160)).toBe("avc1.640033");
  });

  it("asks for more bits for a bigger or better picture", () => {
    expect(videoBitrate(1920, 1080, 30, "high")).toBeGreaterThan(videoBitrate(1920, 1080, 30, "standard"));
    expect(videoBitrate(1920, 1080, 30, "standard")).toBeGreaterThan(videoBitrate(640, 360, 30, "standard"));
  });
});

describe("transcript text", () => {
  const item = { title: "", preview: "Hello there", startedAtUtc: "2026-03-04T10:00:00Z", segments: [{ id: 1, atUtc: "", offsetMs: 0, text: "Hello there" }, { id: 2, atUtc: "", offsetMs: 65_000, text: "a < b & c" }] };

  it("names a transcript by title, then first words, then time", () => {
    expect(transcriptTitle({ ...item, title: " Standup " })).toBe("Standup");
    expect(transcriptTitle(item)).toBe("Hello there");
    expect(transcriptTitle({ ...item, preview: "" })).toMatch(/^Transcript · /);
  });

  it("writes timed paragraphs", () => {
    expect(transcriptText(item)).toBe("[00:00]\nHello there\n\n[01:05]\na < b & c");
  });

  it("escapes text in a note", () => {
    expect(transcriptHtml({ ...item, title: "Call" })).toMatch(/^<h2>Call<\/h2><p>Mar 4, 2026 · [0-9: APM]+<\/p><p>Hello there<\/p><p>a &lt; b &amp; c<\/p>$/);
    expect(transcriptHtml(item)).toMatch(/^<h2>Transcript · [^<]+<\/h2><p>Hello there<\/p>/);
  });

  it("joins phrases into paragraphs, and starts a new one after a pause", () => {
    const said = (id: number, offsetMs: number, text: string) => ({ id, atUtc: "", offsetMs, text });
    const paragraphs = transcriptParagraphs([said(1, 0, "Good morning everyone."), said(2, 1800, "Let's start."), said(3, 9000, "Next topic."), said(4, 9900, " "), said(5, 10_200, "The budget.")]);
    expect(paragraphs).toEqual([{ id: 1, offsetMs: 0, text: "Good morning everyone. Let's start." }, { id: 3, offsetMs: 9000, text: "Next topic. The budget." }]);
    // Someone who talks without a pause still gets paragraphs.
    const long = Array.from({ length: 40 }, (_value, index) => said(index, index * 4000, "This sentence is about fifty letters long, or so it is."));
    const split = transcriptParagraphs(long);
    expect(split.length).toBeGreaterThan(2);
    expect(Math.max(...split.map((paragraph) => paragraph.text.length))).toBeLessThan(1100);
  });

  it("counts words and finds text", () => {
    expect(wordCount(item)).toBe(7);
    expect(findHits("Hello hello HELLO", "hello")).toEqual([0, 6, 12]);
    expect(findHits("Hello", " ")).toEqual([]);
  });

  it("names languages", () => {
    expect(languageName("auto")).toBe("");
    expect(languageName("fr")).toBe("French");
    expect(languageName("xx")).toBe("XX");
  });
});
