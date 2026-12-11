/**
 * Reads the layout of an MP4 (or MOV) file: which pictures and pieces of sound
 * it holds, where each lies in the file, and when it is shown. Enough to hand
 * them to the browser's decoders one by one, so a long video never has to be
 * in memory at once.
 */
export type ReadAt = (offset: number, length: number) => Promise<Uint8Array>;

export type Mp4Samples = {
  count: number;
  /** Where each sample lies in the file. */
  offset: Float64Array;
  size: Uint32Array;
  /** Seconds: when it is decoded, when it is shown and for how long. */
  dts: Float64Array;
  pts: Float64Array;
  duration: Float64Array;
  /** 1 for a picture that can be decoded on its own. */
  key: Uint8Array;
};
export type Mp4Track = {
  kind: "video" | "audio";
  /** The codec as the browser's decoders name it, or "" when it is one this reader does not know. */
  codec: string;
  /** Set-up bytes the decoder needs before the first sample. */
  description: Uint8Array | null;
  duration: number;
  width: number;
  height: number;
  sampleRate: number;
  channels: number;
  /** Bits per second, averaged over the track. */
  bitrate: number;
  samples: Mp4Samples;
};
export type Mp4File = { duration: number; video: Mp4Track | null; audio: Mp4Track | null };

type Box = { type: string; start: number; end: number };
const MAX_INDEX = 512 * 1024 * 1024;

const typeOf = (view: DataView, at: number) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const u64 = (view: DataView, at: number) => view.getUint32(at) * 4294967296 + view.getUint32(at + 4);

/** The boxes directly inside a part of the file; `start` is where each one's content begins. */
function boxes(view: DataView, start: number, end: number): Box[] {
  const found: Box[] = [];
  let at = start;
  while (at + 8 <= end) {
    let size = view.getUint32(at);
    let header = 8;
    if (size === 1 && at + 16 <= end) {
      size = u64(view, at + 8);
      header = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < header || at + size > end) break;
    found.push({ type: typeOf(view, at + 4), start: at + header, end: at + size });
    at += size;
  }
  return found;
}

const child = (view: DataView, parent: Box, type: string) => boxes(view, parent.start, parent.end).find((box) => box.type === type) ?? null;

/** Finds the index of the file (the `moov` box) and reads all of it. */
async function readIndex(read: ReadAt, fileSize: number) {
  let at = 0;
  while (at + 8 <= fileSize) {
    const head = viewOf(await read(at, Math.min(16, fileSize - at)));
    if (head.byteLength < 8) break;
    let size = head.getUint32(0);
    let header = 8;
    if (size === 1 && head.byteLength >= 16) {
      size = u64(head, 8);
      header = 16;
    } else if (size === 0) {
      size = fileSize - at;
    }
    if (size < header) break;
    if (typeOf(head, 4) === "moov") {
      if (size > MAX_INDEX) throw new Error("This video is too large to edit");
      return read(at + header, Math.min(size, fileSize - at) - header);
    }
    at += size;
  }
  throw new Error("This kind of video can't be edited");
}

export async function openMp4(read: ReadAt, fileSize: number): Promise<Mp4File> {
  const moov = await readIndex(read, fileSize);
  const view = viewOf(moov);
  const top = boxes(view, 0, view.byteLength);
  const mvhd = top.find((box) => box.type === "mvhd");
  const movieScale = mvhd ? view.getUint32(mvhd.start + (view.getUint8(mvhd.start) === 1 ? 20 : 12)) || 1000 : 1000;
  let video: Mp4Track | null = null;
  let audio: Mp4Track | null = null;
  for (const trak of top.filter((box) => box.type === "trak")) {
    const track = readTrack(view, trak, movieScale);
    if (!track || !track.samples.count) continue;
    if (track.kind === "video" && !video) video = track;
    if (track.kind === "audio" && !audio) audio = track;
  }
  if (!video) throw new Error("This kind of video can't be edited");
  return { duration: Math.max(video.duration, 0), video, audio };
}

function readTrack(view: DataView, trak: Box, movieScale: number): Mp4Track | null {
  const mdia = child(view, trak, "mdia");
  const mdhd = mdia && child(view, mdia, "mdhd");
  const hdlr = mdia && child(view, mdia, "hdlr");
  const minf = mdia && child(view, mdia, "minf");
  const stbl = minf && child(view, minf, "stbl");
  if (!mdia || !mdhd || !hdlr || !stbl) return null;
  const handler = typeOf(view, hdlr.start + 8);
  const kind = handler === "vide" ? "video" : handler === "soun" ? "audio" : null;
  if (!kind) return null;
  const timescale = view.getUint32(mdhd.start + (view.getUint8(mdhd.start) === 1 ? 20 : 12)) || 1;

  const table = (type: string) => child(view, stbl, type);
  const stsd = table("stsd");
  const stsz = table("stsz");
  const stsc = table("stsc");
  const stts = table("stts");
  const stco = table("stco");
  const co64 = table("co64");
  if (!stsd || !stsz || !stsc || !stts || (!stco && !co64)) return null;

  // Sizes.
  const fixedSize = view.getUint32(stsz.start + 4);
  const count = view.getUint32(stsz.start + 8);
  if (!count || count > 20_000_000) return null;
  const samples: Mp4Samples = { count, offset: new Float64Array(count), size: new Uint32Array(count), dts: new Float64Array(count), pts: new Float64Array(count), duration: new Float64Array(count), key: new Uint8Array(count) };
  for (let index = 0; index < count; index++) samples.size[index] = fixedSize || view.getUint32(stsz.start + 12 + index * 4);

  // Places: samples lie back to back in chunks; a table says how many each chunk holds.
  const chunks = stco ?? co64!;
  const chunkCount = view.getUint32(chunks.start + 4);
  const chunkAt = (index: number) => (stco ? view.getUint32(chunks.start + 8 + index * 4) : u64(view, chunks.start + 8 + index * 8));
  const runs = view.getUint32(stsc.start + 4);
  let sample = 0;
  for (let run = 0; run < runs && sample < count; run++) {
    const first = view.getUint32(stsc.start + 8 + run * 12) - 1;
    const perChunk = view.getUint32(stsc.start + 12 + run * 12);
    const next = run + 1 < runs ? view.getUint32(stsc.start + 8 + (run + 1) * 12) - 1 : chunkCount;
    for (let chunk = first; chunk < next && chunk < chunkCount && sample < count; chunk++) {
      let at = chunkAt(chunk);
      for (let n = 0; n < perChunk && sample < count; n++) {
        samples.offset[sample] = at;
        at += samples.size[sample];
        sample++;
      }
    }
  }
  if (sample < count) return null;

  // Times.
  const ticks = new Float64Array(count);
  let tick = 0;
  let index = 0;
  const timeRuns = view.getUint32(stts.start + 4);
  for (let run = 0; run < timeRuns && index < count; run++) {
    const length = view.getUint32(stts.start + 8 + run * 8);
    const delta = view.getUint32(stts.start + 12 + run * 8);
    for (let n = 0; n < length && index < count; n++) {
      ticks[index] = tick;
      samples.duration[index] = delta / timescale;
      tick += delta;
      index++;
    }
  }
  // The first moment of the track that is shown; times are counted from there.
  let origin = 0;
  let delay = 0;
  const edts = child(view, trak, "edts");
  const elst = edts && child(view, edts, "elst");
  if (elst) {
    const wide = view.getUint8(elst.start) === 1;
    const entries = view.getUint32(elst.start + 4);
    for (let entry = 0; entry < entries; entry++) {
      const at = elst.start + 8 + entry * (wide ? 20 : 12);
      const length = wide ? u64(view, at) : view.getUint32(at);
      const mediaTime = wide ? Number(view.getBigInt64(at + 8)) : view.getInt32(at + 4);
      if (mediaTime < 0) {
        delay += length / movieScale;
      } else {
        origin = mediaTime;
        break;
      }
    }
  }
  const ctts = table("ctts");
  const shift = new Float64Array(count);
  if (ctts) {
    const shiftRuns = view.getUint32(ctts.start + 4);
    let at = 0;
    for (let run = 0; run < shiftRuns && at < count; run++) {
      const length = view.getUint32(ctts.start + 8 + run * 8);
      const value = view.getInt32(ctts.start + 12 + run * 8);
      for (let n = 0; n < length && at < count; n++) shift[at++] = value;
    }
  }
  let bytes = 0;
  for (let n = 0; n < count; n++) {
    samples.dts[n] = (ticks[n] - origin) / timescale + delay;
    samples.pts[n] = (ticks[n] + shift[n] - origin) / timescale + delay;
    bytes += samples.size[n];
  }
  const stss = table("stss");
  if (stss) {
    const keys = view.getUint32(stss.start + 4);
    for (let n = 0; n < keys; n++) {
      const key = view.getUint32(stss.start + 8 + n * 4) - 1;
      if (key < count) samples.key[key] = 1;
    }
  } else {
    samples.key.fill(1);
  }
  let end = 0;
  for (let n = Math.max(0, count - 32); n < count; n++) end = Math.max(end, samples.pts[n] + samples.duration[n]);

  const entry = { start: stsd.start + 8, end: stsd.end };
  if (entry.start + 16 > entry.end) return null;
  const format = typeOf(view, entry.start + 4);
  const base = { kind, duration: end, bitrate: end > 0 ? (bytes * 8) / end : 0, samples } as const;
  if (kind === "video") {
    const width = view.getUint16(entry.start + 32);
    const height = view.getUint16(entry.start + 34);
    const extras = boxes(view, entry.start + 86, Math.min(entry.end, entry.start + view.getUint32(entry.start)));
    const { codec, description } = videoCodec(view, format, extras);
    return { ...base, codec, description, width, height, sampleRate: 0, channels: 0 };
  }
  // Sound: QuickTime files have two longer layouts of this entry.
  const version = view.getUint16(entry.start + 16);
  const extraStart = entry.start + 36 + (version === 1 ? 16 : version === 2 ? 36 : 0);
  const extras = boxes(view, extraStart, Math.min(entry.end, entry.start + view.getUint32(entry.start)));
  let channels = view.getUint16(entry.start + 24);
  let sampleRate = view.getUint32(entry.start + 32) >>> 16;
  let codec = "";
  let description: Uint8Array | null = null;
  const esds = extras.find((box) => box.type === "esds") ?? extras.filter((box) => box.type === "wave").map((wave) => child(view, wave, "esds")).find(Boolean) ?? null;
  if (format === "mp4a" && esds) {
    const config = audioConfig(view, esds);
    if (config) {
      description = config;
      const bits = (config[0] << 8) | (config[1] ?? 0);
      const objectType = bits >> 11;
      const rate = (bits >> 7) & 15;
      const layout = (bits >> 3) & 15;
      codec = `mp4a.40.${objectType || 2}`;
      const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
      if (rates[rate]) sampleRate = rates[rate];
      if (layout >= 1 && layout <= 6) channels = layout;
      if (layout === 7) channels = 8;
    }
  }
  return { ...base, codec, description, width: 0, height: 0, sampleRate, channels };
}

const hex = (value: number, digits = 2) => value.toString(16).toUpperCase().padStart(digits, "0");
const slice = (view: DataView, box: Box) => new Uint8Array(view.buffer.slice(view.byteOffset + box.start, view.byteOffset + box.end));

/** The codec's name for the decoder, read from the set-up box that comes with the video. */
function videoCodec(view: DataView, format: string, extras: Box[]): { codec: string; description: Uint8Array | null } {
  const find = (type: string) => extras.find((box) => box.type === type);
  const avc = find("avcC");
  if (avc && avc.end - avc.start >= 4) return { codec: `avc1.${hex(view.getUint8(avc.start + 1))}${hex(view.getUint8(avc.start + 2))}${hex(view.getUint8(avc.start + 3))}`, description: slice(view, avc) };
  const hevc = find("hvcC");
  if (hevc && hevc.end - hevc.start >= 13) {
    const first = view.getUint8(hevc.start + 1);
    const space = ["", "A", "B", "C"][first >> 6];
    let compatibility = view.getUint32(hevc.start + 2);
    let reversed = 0;
    for (let bit = 0; bit < 32; bit++) {
      reversed = (reversed << 1) | (compatibility & 1);
      compatibility >>>= 1;
    }
    const constraints: string[] = [];
    for (let n = 0; n < 6; n++) constraints.push(hex(view.getUint8(hevc.start + 6 + n)));
    while (constraints.length && constraints[constraints.length - 1] === "00") constraints.pop();
    const codec = [`${format === "hev1" ? "hev1" : "hvc1"}.${space}${first & 31}`, (reversed >>> 0).toString(16).toUpperCase(), `${first & 32 ? "H" : "L"}${view.getUint8(hevc.start + 12)}`, ...constraints].join(".");
    return { codec, description: slice(view, hevc) };
  }
  const vp = find("vpcC");
  if (vp && vp.end - vp.start >= 7) {
    const two = (value: number) => String(value).padStart(2, "0");
    return { codec: `vp09.${two(view.getUint8(vp.start + 4))}.${two(view.getUint8(vp.start + 5))}.${two(view.getUint8(vp.start + 6) >> 4)}`, description: null };
  }
  const av1 = find("av1C");
  if (av1 && av1.end - av1.start >= 4) {
    const second = view.getUint8(av1.start + 1);
    const third = view.getUint8(av1.start + 2);
    const depth = third & 64 ? (third & 32 ? 12 : 10) : 8;
    return { codec: `av01.${second >> 5}.${String(second & 31).padStart(2, "0")}${third & 128 ? "H" : "M"}.${String(depth).padStart(2, "0")}`, description: null };
  }
  return { codec: "", description: null };
}

/** The decoder set-up for AAC, found inside the nested descriptors of the `esds` box. */
function audioConfig(view: DataView, esds: Box): Uint8Array | null {
  let at = esds.start + 4;
  const end = esds.end;
  const length = () => {
    let value = 0;
    for (let n = 0; n < 4 && at < end; n++) {
      const byte = view.getUint8(at++);
      value = (value << 7) | (byte & 127);
      if (!(byte & 128)) break;
    }
    return value;
  };
  while (at + 2 <= end) {
    const tag = view.getUint8(at++);
    const size = length();
    if (tag === 3) {
      const flags = view.getUint8(at + 2);
      at += 3 + (flags & 128 ? 2 : 0) + (flags & 32 ? 2 : 0);
      if (flags & 64) at += 1 + view.getUint8(at);
    } else if (tag === 4) {
      at += 13;
    } else if (tag === 5) {
      return at + size <= end && size >= 2 ? new Uint8Array(view.buffer.slice(view.byteOffset + at, view.byteOffset + at + size)) : null;
    } else {
      at += size;
    }
  }
  return null;
}

/** The last sample decoded at or before a moment that can be decoded on its own. */
export function keyBefore(samples: Mp4Samples, index: number) {
  let at = Math.min(Math.max(0, index), samples.count - 1);
  while (at > 0 && !samples.key[at]) at--;
  return at;
}

/** The first sample (in decoding order) that is still on screen at a moment. */
export function sampleAt(samples: Mp4Samples, time: number) {
  let low = 0;
  let high = samples.count - 1;
  // Decoding times only grow, so the place can be found by halving.
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (samples.dts[middle] <= time) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Reads parts of a file through a small store of blocks, so that samples
 * lying next to each other cost one read instead of thousands.
 */
export function blockReader(read: ReadAt, fileSize: number, blockSize = 2 * 1024 * 1024, keep = 8): ReadAt {
  const blocks = new Map<number, Promise<Uint8Array>>();
  const block = (index: number) => {
    let found = blocks.get(index);
    if (found) {
      // Used again: it moves to the back of the line of blocks to forget.
      blocks.delete(index);
    } else {
      const start = index * blockSize;
      found = read(start, Math.min(blockSize, fileSize - start));
      found.catch(() => blocks.delete(index));
    }
    blocks.set(index, found);
    while (blocks.size > keep) blocks.delete(blocks.keys().next().value as number);
    return found;
  };
  return async (offset, length) => {
    const out = new Uint8Array(length);
    let done = 0;
    while (done < length) {
      const at = offset + done;
      const index = Math.floor(at / blockSize);
      const data = await block(index);
      const from = at - index * blockSize;
      const take = Math.min(length - done, data.byteLength - from);
      if (take <= 0) throw new Error("The video file ended early");
      out.set(data.subarray(from, from + take), done);
      done += take;
    }
    return out;
  };
}
