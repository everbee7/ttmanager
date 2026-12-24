/** QR codes as a grid of modules: making one from text, and reading one back. The picture side is in qrScan.ts. */
export type QrLevel = "L" | "M" | "Q" | "H";
export type QrGrid = { size: number; dark: Uint8Array };

const LEVELS: QrLevel[] = ["L", "M", "Q", "H"];
/** The two bits that name a level in the code. */
const LEVEL_BITS: Record<QrLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };
/** By version, from 1: error correction codewords in a block, and how many blocks. */
const ECC_PER_BLOCK: Record<QrLevel, number[]> = {
  L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
};
const BLOCKS: Record<QrLevel, number[]> = {
  L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
};
const ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

export const sizeOf = (version: number) => version * 4 + 17;

/** Where the small alignment squares are centred, along each side. */
export function alignmentAt(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const places = [6];
  for (let at = sizeOf(version) - 7; places.length < count; at -= step) places.splice(1, 0, at);
  return places;
}

/** Modules that hold data and its error correction, in bits. */
function rawBits(version: number) {
  let bits = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const count = Math.floor(version / 7) + 2;
    bits -= (25 * count - 10) * count - 55;
    if (version >= 7) bits -= 36;
  }
  return bits;
}
const dataCodewords = (version: number, level: QrLevel) => Math.floor(rawBits(version) / 8) - ECC_PER_BLOCK[level][version - 1] * BLOCKS[level][version - 1];

// Arithmetic in GF(256), for the error correction.
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, value = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = value;
  LOG[value] = i;
  value = value & 128 ? (value << 1) ^ 0x11d : value << 1;
}
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const inverse = (a: number) => EXP[255 - LOG[a]];

function correctionOf(data: Uint8Array, count: number) {
  const generator = new Uint8Array(count);
  generator[count - 1] = 1;
  for (let i = 0, root = 1; i < count; i++, root = mul(root, 2)) {
    for (let j = 0; j < count; j++) generator[j] = mul(generator[j], root) ^ (generator[j + 1] ?? 0);
  }
  const rest = new Uint8Array(count);
  for (const byte of data) {
    const factor = byte ^ rest[0];
    rest.copyWithin(0, 1);
    rest[count - 1] = 0;
    for (let j = 0; j < count; j++) rest[j] ^= mul(generator[j], factor);
  }
  return rest;
}

/** Repairs a block in place. False when it is damaged beyond repair. */
export function repair(block: Uint8Array, count: number) {
  const syndromes = new Uint8Array(count);
  let clean = true;
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (const byte of block) sum = mul(sum, EXP[i]) ^ byte;
    syndromes[i] = sum;
    if (sum) clean = false;
  }
  if (clean) return true;
  // Berlekamp-Massey: the polynomial whose roots say where the errors are. Lowest power first.
  let locator = [1];
  let previous = [1];
  let errors = 0;
  let gap = 1;
  let last = 1;
  for (let n = 0; n < count; n++) {
    let delta = syndromes[n];
    for (let i = 1; i <= errors; i++) delta ^= mul(locator[i] ?? 0, syndromes[n - i]);
    if (!delta) { gap++; continue; }
    const before = locator.slice();
    const factor = mul(delta, inverse(last));
    for (let i = 0; i < previous.length; i++) locator[i + gap] = (locator[i + gap] ?? 0) ^ mul(factor, previous[i]);
    for (let i = 0; i < locator.length; i++) locator[i] ??= 0;
    if (2 * errors <= n) { errors = n + 1 - errors; previous = before; last = delta; gap = 1; } else gap++;
  }
  if (errors * 2 > count) return false;
  const evaluator = new Uint8Array(count);
  for (let i = 0; i < count; i++) for (let j = 0; j <= i && j < locator.length; j++) evaluator[i] ^= mul(locator[j], syndromes[i - j]);
  let found = 0;
  for (let i = 0; i < block.length; i++) {
    const power = block.length - 1 - i;
    const root = EXP[(255 - power) % 255];
    let value = 0;
    for (let j = locator.length - 1; j >= 0; j--) value = mul(value, root) ^ locator[j];
    if (value) continue;
    found++;
    let above = 0;
    for (let j = count - 1; j >= 0; j--) above = mul(above, root) ^ evaluator[j];
    let below = 0;
    for (let j = 1; j < locator.length; j += 2) below ^= mul(locator[j], j === 1 ? 1 : EXP[(LOG[root] * (j - 1)) % 255]);
    if (!below) return false;
    block[i] ^= mul(mul(above, inverse(below)), EXP[power % 255]);
  }
  return found === errors;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
];

function formatBits(level: QrLevel, mask: number) {
  const data = (LEVEL_BITS[level] << 3) | mask;
  let rest = data;
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
  return ((data << 10) | rest) ^ 0x5412;
}
function versionBits(version: number) {
  let rest = version;
  for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
  return (version << 12) | rest;
}

/** The places of the 15 format bits, lowest first: once around the top left square, once along the other two. */
function formatPlaces(size: number): [number, number][][] {
  const near: [number, number][] = [];
  for (let i = 0; i < 6; i++) near.push([8, i]);
  near.push([8, 7], [8, 8], [7, 8]);
  for (let i = 9; i < 15; i++) near.push([14 - i, 8]);
  const far: [number, number][] = [];
  for (let i = 0; i < 8; i++) far.push([size - 1 - i, 8]);
  for (let i = 8; i < 15; i++) far.push([8, size - 15 + i]);
  return [near, far];
}

/** The fixed patterns of a version, and which modules they take. */
function frame(version: number) {
  const size = sizeOf(version);
  const dark = new Uint8Array(size * size);
  const taken = new Uint8Array(size * size);
  const set = (x: number, y: number, on: boolean) => { dark[y * size + x] = on ? 1 : 0; taken[y * size + x] = 1; };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, ring = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, ring !== 2 && ring !== 4);
    }
  }
  const places = alignmentAt(version);
  const end = places.length - 1;
  places.forEach((cy, row) => places.forEach((cx, column) => {
    if ((row === 0 && column === 0) || (row === 0 && column === end) || (row === end && column === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  for (const side of formatPlaces(size)) for (const [x, y] of side) set(x, y, false);
  set(8, size - 8, true);
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const on = Boolean((bits >>> i) & 1);
      const a = size - 11 + (i % 3), b = Math.floor(i / 3);
      set(a, b, on);
      set(b, a, on);
    }
  }
  return { size, dark, taken };
}

/** Walks the data modules in reading order: two columns at a time, up and down, from the right. */
function walk(size: number, taken: Uint8Array, visit: (at: number, x: number, y: number) => void) {
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const up = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++) for (let j = 0; j < 2; j++) {
      const x = right - j;
      const y = up ? size - 1 - step : step;
      if (!taken[y * size + x]) visit(y * size + x, x, y);
    }
  }
}

const countBits = (mode: "number" | "alnum" | "byte", version: number) => ({ number: [10, 12, 14], alnum: [9, 11, 13], byte: [8, 16, 16] })[mode][version < 10 ? 0 : version < 27 ? 1 : 2];

/** The text as bits, in the tightest of the three ways that holds all of it. */
function pack(text: string) {
  const bits: number[] = [];
  const push = (value: number, length: number) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  if (/^\d+$/.test(text)) {
    for (let i = 0; i < text.length; i += 3) { const part = text.slice(i, i + 3); push(Number(part), part.length * 3 + 1); }
    return { mode: "number" as const, sign: 1, count: text.length, bits };
  }
  if (text && [...text].every((letter) => ALNUM.includes(letter))) {
    for (let i = 0; i < text.length; i += 2) {
      if (i + 1 < text.length) push(ALNUM.indexOf(text[i]) * 45 + ALNUM.indexOf(text[i + 1]), 11);
      else push(ALNUM.indexOf(text[i]), 6);
    }
    return { mode: "alnum" as const, sign: 2, count: text.length, bits };
  }
  const bytes = new TextEncoder().encode(text);
  for (const byte of bytes) push(byte, 8);
  return { mode: "byte" as const, sign: 4, count: bytes.length, bits };
}

/** Makes a QR code, in the smallest version that holds the text. Null when it is too long. */
export function makeQr(text: string, level: QrLevel = "M"): QrGrid | null {
  const packed = pack(text);
  let version = 1;
  const needed = (at: number) => 4 + countBits(packed.mode, at) + packed.bits.length;
  while (version <= 40 && needed(version) > dataCodewords(version, level) * 8) version++;
  if (version > 40) return null;
  // Whatever room is left goes to better error correction.
  for (const better of LEVELS.slice(LEVELS.indexOf(level) + 1)) if (needed(version) <= dataCodewords(version, better) * 8) level = better;

  const room = dataCodewords(version, level);
  const bits: number[] = [];
  const push = (value: number, length: number) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  push(packed.sign, 4);
  push(packed.count, countBits(packed.mode, version));
  for (const bit of packed.bits) bits.push(bit);
  push(0, Math.min(4, room * 8 - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  const data = new Uint8Array(room);
  bits.forEach((bit, index) => { data[index >> 3] |= bit << (7 - (index & 7)); });
  for (let i = bits.length / 8, pad = 0xec; i < room; i++, pad ^= 0xec ^ 0x11) data[i] = pad;

  const codewords = interleave(data, version, level);
  const { size, dark, taken } = frame(version);
  let index = 0;
  walk(size, taken, (at) => {
    if (index < codewords.length * 8) dark[at] = (codewords[index >> 3] >>> (7 - (index & 7))) & 1;
    index++;
  });

  let best: Uint8Array | null = null;
  let least = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const masked = dark.slice();
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!taken[y * size + x] && MASKS[mask](x, y)) masked[y * size + x] ^= 1;
    const format = formatBits(level, mask);
    for (const side of formatPlaces(size)) side.forEach(([x, y], bit) => { masked[y * size + x] = (format >>> bit) & 1; });
    const score = penalty(masked, size);
    if (score < least) { least = score; best = masked; }
  }
  return { size, dark: best! };
}

/** The lengths of the blocks: the last ones hold one byte of data more. */
function blockPlan(version: number, level: QrLevel) {
  const blocks = BLOCKS[level][version - 1];
  const ecc = ECC_PER_BLOCK[level][version - 1];
  const total = Math.floor(rawBits(version) / 8);
  const short = Math.floor(total / blocks) - ecc;
  const shorts = blocks - (total % blocks);
  return { ecc, total, lengths: Array.from({ length: blocks }, (_, index) => (index < shorts ? short : short + 1)) };
}

function interleave(data: Uint8Array, version: number, level: QrLevel) {
  const { ecc, total, lengths } = blockPlan(version, level);
  let from = 0;
  const parts = lengths.map((length) => {
    const part = data.subarray(from, from += length);
    return { part, fix: correctionOf(part, ecc) };
  });
  const out = new Uint8Array(total);
  let at = 0;
  for (let i = 0; i < Math.max(...lengths); i++) for (const { part } of parts) if (i < part.length) out[at++] = part[i];
  for (let i = 0; i < ecc; i++) for (const { fix } of parts) out[at++] = fix[i];
  return out;
}

/** How hard a pattern is to read, by the rules of the standard. */
function penalty(dark: Uint8Array, size: number) {
  let score = 0;
  let total = 0;
  const line = (get: (i: number) => number) => {
    let run = 0;
    let last = -1;
    let window = 0;
    for (let i = 0; i < size; i++) {
      const value = get(i);
      run = value === last ? run + 1 : 1;
      last = value;
      if (run === 5) score += 3;
      else if (run > 5) score++;
      window = ((window << 1) | value) & 0x7ff;
      if (i >= 10 && (window === 0x05d || window === 0x5d0)) score += 40;
    }
  };
  for (let y = 0; y < size; y++) {
    line((x) => dark[y * size + x]);
    line((x) => dark[x * size + y]);
    for (let x = 0; x < size; x++) {
      const value = dark[y * size + x];
      total += value;
      if (x + 1 < size && y + 1 < size && value === dark[y * size + x + 1] && value === dark[(y + 1) * size + x] && value === dark[(y + 1) * size + x + 1]) score += 3;
    }
  }
  return score + Math.floor(Math.abs(total / (size * size) - 0.5) * 20) * 10;
}

const bitsApart = (a: number, b: number) => { let rest = a ^ b, count = 0; while (rest) { rest &= rest - 1; count++; } return count; };

/** Reads a grid of modules. Null when it is no readable QR code. */
export function readQr({ size, dark }: QrGrid): string | null {
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 40) return null;
  let level: QrLevel = "L";
  let mask = 0;
  let nearest = 4;
  for (const side of formatPlaces(size)) {
    let seen = 0;
    side.forEach(([x, y], bit) => { seen |= dark[y * size + x] << bit; });
    for (const one of LEVELS) for (let m = 0; m < 8; m++) {
      const apart = bitsApart(seen, formatBits(one, m));
      if (apart < nearest) { nearest = apart; level = one; mask = m; }
    }
  }
  if (nearest > 3) return null;

  const { ecc, total, lengths } = blockPlan(version, level);
  const { taken } = frame(version);
  const codewords = new Uint8Array(total);
  let index = 0;
  walk(size, taken, (at, x, y) => {
    if (index < total * 8 && (dark[at] ^ (MASKS[mask](x, y) ? 1 : 0))) codewords[index >> 3] |= 128 >> (index & 7);
    index++;
  });
  const blocks = lengths.map((length) => new Uint8Array(length + ecc));
  let at = 0;
  for (let i = 0; i < Math.max(...lengths); i++) blocks.forEach((block, one) => { if (i < lengths[one]) block[i] = codewords[at++]; });
  for (let i = 0; i < ecc; i++) blocks.forEach((block, one) => { block[lengths[one] + i] = codewords[at++]; });
  const data: number[] = [];
  for (let one = 0; one < blocks.length; one++) {
    if (!repair(blocks[one], ecc)) return null;
    for (let i = 0; i < lengths[one]; i++) data.push(blocks[one][i]);
  }
  return unpack(Uint8Array.from(data), version);
}

function unpack(data: Uint8Array, version: number): string | null {
  let place = 0;
  const left = () => data.length * 8 - place;
  const take = (length: number) => {
    let value = 0;
    for (let i = 0; i < length; i++, place++) value = value * 2 + ((data[place >> 3] >>> (7 - (place & 7))) & 1);
    return value;
  };
  let text = "";
  let charset = "";
  let bytes: number[] = [];
  // Bytes that follow each other are read together: a letter may be split between two parts.
  const flush = () => { if (bytes.length) text += textOf(Uint8Array.from(bytes), charset); bytes = []; };
  while (left() >= 4) {
    const mode = take(4);
    if (mode === 0) break;
    if (mode === 7) {
      flush();
      const first = take(8);
      const number = first < 128 ? first : first < 192 ? ((first & 63) << 8) | take(8) : ((first & 31) << 16) | take(16);
      charset = number === 26 ? "utf-8" : number === 20 ? "shift_jis" : number === 3 || number === 1 ? "windows-1252" : number === 28 ? "big5" : number === 29 ? "gb18030" : number === 30 ? "euc-kr" : "";
    } else if (mode === 3) take(16);
    else if (mode === 5) continue;
    else if (mode === 9) take(8);
    else if (mode === 1 || mode === 2) {
      flush();
      let count = take(countBits(mode === 1 ? "number" : "alnum", version));
      if (mode === 1) {
        for (; count > 0; count -= 3) {
          const digits = Math.min(3, count);
          if (left() < digits * 3 + 1) return null;
          text += String(take(digits * 3 + 1)).padStart(digits, "0");
        }
      } else {
        for (; count > 0; count -= 2) {
          if (left() < (count > 1 ? 11 : 6)) return null;
          const value = take(count > 1 ? 11 : 6);
          text += count > 1 ? ALNUM[Math.floor(value / 45)] + ALNUM[value % 45] : ALNUM[value];
        }
      }
    } else if (mode === 4) {
      const count = take(countBits("byte", version));
      if (left() < count * 8) return null;
      for (let i = 0; i < count; i++) bytes.push(take(8));
    } else if (mode === 8) {
      flush();
      const count = take(version < 10 ? 8 : version < 27 ? 10 : 12);
      if (left() < count * 13) return null;
      const pairs: number[] = [];
      for (let i = 0; i < count; i++) {
        const value = take(13);
        const joined = (Math.floor(value / 0xc0) << 8) | value % 0xc0;
        const code = joined + (joined < 0x1f00 ? 0x8140 : 0xc140);
        pairs.push(code >> 8, code & 255);
      }
      text += textOf(Uint8Array.from(pairs), "shift_jis");
    } else return null;
  }
  flush();
  return text;
}

function textOf(bytes: Uint8Array, charset: string) {
  // Nearly every maker writes UTF-8 without saying so.
  for (const name of charset ? [charset, "utf-8"] : ["utf-8", "shift_jis"]) {
    try { return new TextDecoder(name, { fatal: true }).decode(bytes); } catch { /* the next one */ }
  }
  return new TextDecoder("windows-1252").decode(bytes);
}

/** The code as the path of an SVG with one unit per module, plus the quiet edge around it. */
export function qrPath({ size, dark }: QrGrid, edge = 4) {
  let path = "";
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (!dark[y * size + x]) continue;
    let run = 1;
    while (x + run < size && dark[y * size + x + run]) run++;
    path += `M${x + edge} ${y + edge}h${run}v1h-${run}z`;
    x += run;
  }
  return path;
}
