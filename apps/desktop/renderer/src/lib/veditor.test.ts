import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import { describe, expect, it } from "vitest";
import { blockReader, keyBefore, openMp4, sampleAt } from "./mp4Reader";
import {
  EMPTY_EDIT, addSection, commit, cutSpans, editedDuration, formatTime, keptSpans, makeSticker, mergeSpans, parseEdit, redo, removeSection, resizeSection, rulerStep,
  startHistory, stickerChanges, stickersAt, toEdited, toOriginal, undo, updateSticker
} from "./veditor";
import { gainAt } from "./veditorExport";

describe("cutting parts out of a video", () => {
  it("keeps what lies between the cuts", () => {
    expect(keptSpans(10, [{ start: 2, end: 4 }, { start: 6, end: 7 }])).toEqual([{ start: 0, end: 2 }, { start: 4, end: 6 }, { start: 7, end: 10 }]);
    expect(keptSpans(10, [{ start: 0, end: 3 }, { start: 8, end: 10 }])).toEqual([{ start: 3, end: 8 }]);
    expect(keptSpans(10, [])).toEqual([{ start: 0, end: 10 }]);
    expect(keptSpans(10, [{ start: 0, end: 10 }])).toEqual([]);
  });

  it("joins cuts that touch or overlap", () => {
    expect(mergeSpans([{ start: 5, end: 7 }, { start: 1, end: 3 }, { start: 2, end: 4 }, { start: 7, end: 8 }])).toEqual([{ start: 1, end: 4 }, { start: 5, end: 8 }]);
  });

  it("knows how long the edited video is and where a moment lands in it", () => {
    const cuts = [{ start: 2, end: 4 }, { start: 6, end: 7 }];
    expect(editedDuration(10, cuts)).toBe(7);
    expect(toEdited(1, cuts)).toBe(1);
    expect(toEdited(3, cuts)).toBe(2);
    expect(toEdited(5, cuts)).toBe(3);
    expect(toEdited(10, cuts)).toBe(7);
    expect(toOriginal(1, 10, cuts)).toBe(1);
    expect(toOriginal(3, 10, cuts)).toBe(5);
    expect(toOriginal(4.5, 10, cuts)).toBe(7.5);
    expect(toOriginal(99, 10, cuts)).toBe(10);
  });

  it("adds a cut, swallowing the cuts it overlaps but not the silences", () => {
    let edit = addSection(EMPTY_EDIT, "cut", { start: 2, end: 4 }, 10);
    edit = addSection(edit, "mute", { start: 3, end: 6 }, 10);
    edit = addSection(edit, "cut", { start: 5, end: 3.5 }, 10);
    expect(cutSpans(edit)).toEqual([{ start: 2, end: 5 }]);
    expect(edit.sections.map((section) => section.kind)).toEqual(["cut", "mute"]);
    // Too short, or outside the video: nothing happens.
    expect(addSection(edit, "cut", { start: 8, end: 8.01 }, 10)).toBe(edit);
    expect(addSection(edit, "cut", { start: 12, end: 15 }, 10)).toBe(edit);
  });

  it("stretches a cut only as far as its neighbours", () => {
    let edit = addSection(EMPTY_EDIT, "cut", { start: 1, end: 2 }, 10);
    edit = addSection(edit, "cut", { start: 4, end: 5 }, 10);
    const second = edit.sections[1];
    const wider = resizeSection(edit, second.id, { start: 0, end: 20 }, 10);
    expect(wider.sections[1]).toMatchObject({ start: 2, end: 10 });
    expect(removeSection(wider, second.id).sections).toHaveLength(1);
  });
});

describe("stickers", () => {
  it("are on screen from their start up to their end", () => {
    const sticker = makeSticker("arrow", { start: 2, end: 5 });
    const edit = { sections: [], stickers: [sticker] };
    expect(stickersAt(edit, 1.99)).toHaveLength(0);
    expect(stickersAt(edit, 2)).toHaveLength(1);
    expect(stickersAt(edit, 5)).toHaveLength(0);
    expect(stickerChanges(edit, { start: 0, end: 4 })).toEqual([2]);
    expect(stickerChanges(edit, { start: 2, end: 10 })).toEqual([5]);
  });

  it("stay inside the picture and the video when changed", () => {
    const sticker = makeSticker("box", { start: 2, end: 5 });
    const edit = updateSticker({ sections: [], stickers: [sticker] }, sticker.id, { x: 3, y: -1, start: -4, end: 99 }, 10);
    expect(edit.stickers[0]).toMatchObject({ x: 1, y: 0, start: 0, end: 10 });
  });
});

describe("undo and redo", () => {
  it("step back and forth through the edits", () => {
    const first = addSection(EMPTY_EDIT, "cut", { start: 1, end: 2 }, 10);
    const second = addSection(first, "mute", { start: 3, end: 4 }, 10);
    let history = commit(commit(startHistory(), first), second);
    history = undo(history);
    expect(history.now).toBe(first);
    history = redo(history);
    expect(history.now).toBe(second);
    history = commit(undo(history), EMPTY_EDIT);
    expect(history.future).toHaveLength(0);
    expect(undo(undo(undo(history))).now).toBe(EMPTY_EDIT);
  });
});

describe("an edit that was kept", () => {
  it("is read back without what does not belong in it", () => {
    const edit = parseEdit({
      sections: [{ kind: "cut", start: 1, end: 3 }, { kind: "explode", start: 1, end: 2 }, { kind: "mute", start: 50, end: 60 }],
      stickers: [{ kind: "text", start: 0, end: 2, x: 9, y: 0.5, w: 0.2, h: 0.1, rotation: 1, color: "red", text: "Hi" }, { kind: "laser", start: 0, end: 2 }]
    }, 10);
    expect(edit.sections).toHaveLength(1);
    expect(edit.stickers).toHaveLength(1);
    expect(edit.stickers[0]).toMatchObject({ kind: "text", x: 1, color: "#ef4444", text: "Hi" });
    expect(parseEdit("nonsense", 10)).toBe(EMPTY_EDIT);
  });
});

describe("times on screen", () => {
  it("are written as minutes, seconds and tenths", () => {
    expect(formatTime(0)).toBe("0:00.0");
    expect(formatTime(7.36)).toBe("0:07.3");
    expect(formatTime(75.9)).toBe("1:15.9");
    expect(formatTime(3725, false)).toBe("1:02:05");
  });

  it("get ruler marks that do not crowd each other", () => {
    expect(rulerStep(100)).toBe(1);
    expect(rulerStep(10)).toBe(10);
    expect(rulerStep(1000)).toBe(0.1);
    expect(rulerStep(0.5)).toBe(300);
  });
});

describe("silencing", () => {
  it("fades instead of clicking", () => {
    const whole = { start: 0, end: 10 };
    const mutes = [{ start: 2, end: 3 }];
    expect(gainAt(1, mutes, whole, 10)).toBe(1);
    expect(gainAt(2.5, mutes, whole, 10)).toBe(0);
    expect(gainAt(1.996, mutes, whole, 10)).toBeCloseTo(0.5, 1);
    expect(gainAt(3.004, mutes, whole, 10)).toBeCloseTo(0.5, 1);
    // The start and the end of the video itself are left alone; the edges of a cut are not.
    expect(gainAt(0, mutes, whole, 10)).toBe(1);
    expect(gainAt(4, [], { start: 4, end: 6 }, 10)).toBe(0);
    expect(gainAt(5, [], { start: 4, end: 6 }, 10)).toBe(1);
  });
});

describe("reading an MP4 file", () => {
  /** A small file like the recorder writes: 30 pictures a second, a key picture every 10, and sound. */
  function sample() {
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({ target, video: { codec: "avc", width: 640, height: 360 }, audio: { codec: "aac", numberOfChannels: 2, sampleRate: 48000 }, fastStart: false });
    const avc = new Uint8Array([1, 0x64, 0, 0x2a, 0xff, 0xe0, 0]);
    for (let n = 0; n < 60; n++) {
      muxer.addVideoChunkRaw(new Uint8Array(100 + n).fill(n), n % 10 === 0 ? "key" : "delta", Math.round((n / 30) * 1e6), Math.round(1e6 / 30), n === 0 ? { decoderConfig: { codec: "avc1.64002A", description: avc } } : undefined);
    }
    for (let n = 0; n < 94; n++) {
      muxer.addAudioChunkRaw(new Uint8Array(50).fill(200), "key", Math.round(((n * 1024) / 48000) * 1e6), Math.round((1024 / 48000) * 1e6), n === 0 ? { decoderConfig: { codec: "mp4a.40.2", numberOfChannels: 2, sampleRate: 48000, description: new Uint8Array([0x11, 0x90]) } } : undefined);
    }
    muxer.finalize();
    return new Uint8Array(target.buffer);
  }

  it("finds the pictures and the sound, where they lie and when they are shown", async () => {
    const bytes = sample();
    let reads = 0;
    const read = blockReader(async (offset, length) => { reads++; return bytes.slice(offset, offset + length); }, bytes.byteLength, 4096);
    const file = await openMp4(read, bytes.byteLength);
    const video = file.video!;
    const audio = file.audio!;
    expect(video).toMatchObject({ codec: "avc1.64002A", width: 640, height: 360 });
    expect(Array.from(video.description!)).toEqual([1, 0x64, 0, 0x2a, 0xff, 0xe0, 0]);
    expect(video.samples.count).toBe(60);
    expect(file.duration).toBeCloseTo(2, 2);
    expect(video.samples.pts[30]).toBeCloseTo(1, 3);
    expect(Array.from(video.samples.key.subarray(0, 12))).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0]);
    expect(audio).toMatchObject({ codec: "mp4a.40.2", sampleRate: 48000, channels: 2 });
    expect(Array.from(audio.description!)).toEqual([0x11, 0x90]);
    expect(audio.samples.count).toBe(94);

    // Each sample is where the index says it is.
    const picture = await read(video.samples.offset[17], video.samples.size[17]);
    expect(picture.byteLength).toBe(117);
    expect(picture.every((byte) => byte === 17)).toBe(true);
    const sound = await read(audio.samples.offset[40], audio.samples.size[40]);
    expect(sound.every((byte) => byte === 200)).toBe(true);

    // The picture on screen at a moment, and the key picture decoding has to start from.
    const at = sampleAt(video.samples, 0.52);
    expect(at).toBe(15);
    expect(keyBefore(video.samples, at)).toBe(10);
    expect(sampleAt(video.samples, 99)).toBe(59);
    expect(reads).toBeGreaterThan(0);
  });

  it("refuses a file that is not a video it knows", async () => {
    const junk = new Uint8Array(64).fill(7);
    await expect(openMp4(async (offset, length) => junk.slice(offset, offset + length), junk.byteLength)).rejects.toThrow();
  });
});
