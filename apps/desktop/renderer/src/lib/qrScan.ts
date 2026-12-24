import { readQr, sizeOf } from "./qrCode";

export type Pixels = { width: number; height: number; data: Uint8ClampedArray };
type Point = { x: number; y: number };
/** A code found in a picture. The corners go around it from its own top left, in picture pixels. */
export type FoundQr = { text: string; corners: [Point, Point, Point, Point] };
type Finder = Point & { module: number; hits: number };
/** One byte per pixel: 1 is dark. */
type Bitmap = { width: number; height: number; dark: Uint8Array };

const MAX_FINDERS = 48;
const MAX_TRIPLES = 400;

/** Finds and reads the QR codes in a picture. */
export function scanQr(picture: Pixels): FoundQr[] {
  const found: FoundQr[] = [];
  const add = (codes: FoundQr[]) => {
    for (const code of codes) if (!found.some((other) => near(middle(other), middle(code), 12))) found.push(code);
  };
  const { gray, width, height } = grayOf(picture);
  const bitmap = binarize(gray, width, height);
  add(scanBitmap(bitmap));
  // Light on dark.
  add(scanBitmap({ ...bitmap, dark: bitmap.dark.map((value) => value ^ 1) }));
  if (!found.length && width * height <= 4_000_000) {
    // Very small codes: once more at twice the size.
    if (Math.max(width, height) <= 1600) add(scanBitmap(binarize(enlarge(gray, width, height), width * 2, height * 2)).map((code) => ({ ...code, corners: code.corners.map((point) => ({ x: point.x / 2, y: point.y / 2 })) as FoundQr["corners"] })));
    // Large, blurred or noisy photos: once more at half the size.
    if (!found.length && Math.min(width, height) >= 200) {
      const half = shrink(gray, width, height);
      add(scanBitmap(binarize(half.gray, half.width, half.height)).map((code) => ({ ...code, corners: code.corners.map((point) => ({ x: point.x * 2, y: point.y * 2 })) as FoundQr["corners"] })));
    }
  }
  return found;
}

const middle = ({ corners }: FoundQr): Point => ({ x: (corners[0].x + corners[2].x) / 2, y: (corners[0].y + corners[2].y) / 2 });
const near = (a: Point, b: Point, within: number) => Math.abs(a.x - b.x) <= within && Math.abs(a.y - b.y) <= within;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function grayOf({ width, height, data }: Pixels) {
  const gray = new Uint8Array(width * height);
  for (let i = 0, at = 0; i < gray.length; i++, at += 4) {
    // See-through parts of a picture lie on white.
    const alpha = data[at + 3];
    const value = (data[at] * 77 + data[at + 1] * 150 + data[at + 2] * 29) >> 8;
    gray[i] = alpha === 255 ? value : 255 - (((255 - value) * alpha) / 255);
  }
  return { gray, width, height };
}

function enlarge(gray: Uint8Array, width: number, height: number) {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height * 2; y++) for (let x = 0; x < width * 2; x++) {
    const sx = Math.min(width - 1, Math.max(0, (x - 0.5) / 2)), sy = Math.min(height - 1, Math.max(0, (y - 0.5) / 2));
    const x0 = Math.floor(sx), y0 = Math.floor(sy), x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1);
    const fx = sx - x0, fy = sy - y0;
    out[y * width * 2 + x] = (gray[y0 * width + x0] * (1 - fx) + gray[y0 * width + x1] * fx) * (1 - fy) + (gray[y1 * width + x0] * (1 - fx) + gray[y1 * width + x1] * fx) * fy;
  }
  return out;
}

function shrink(gray: Uint8Array, width: number, height: number) {
  const w = width >> 1, h = height >> 1;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const at = y * 2 * width + x * 2;
    out[y * w + x] = (gray[at] + gray[at + 1] + gray[at + width] + gray[at + width + 1]) >> 2;
  }
  return { gray: out, width: w, height: h };
}

/** Dark or light, judged against the surroundings, so shadows and coloured backgrounds do not matter. */
function binarize(gray: Uint8Array, width: number, height: number): Bitmap {
  const block = 8;
  const columns = Math.ceil(width / block), rows = Math.ceil(height / block);
  const levels = new Uint8Array(columns * rows);
  const plain = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    let sum = 0, least = 255, most = 0, count = 0;
    for (let y = row * block; y < Math.min(height, (row + 1) * block); y++) for (let x = column * block; x < Math.min(width, (column + 1) * block); x++) {
      const value = gray[y * width + x];
      sum += value; count++;
      if (value < least) least = value;
      if (value > most) most = value;
    }
    let level = sum / count;
    if (most - least <= 24) {
      // One colour all over: light, unless what lies before it says that it is inside something dark.
      level = least / 2;
      plain[row * columns + column] = 1;
      if (row && column) {
        const before = (levels[(row - 1) * columns + column] + 2 * levels[row * columns + column - 1] + levels[(row - 1) * columns + column - 1]) / 4;
        if (least < before) level = before;
      }
    } else level = (sum / count + (least + most) / 2) / 2;
    levels[row * columns + column] = level;
  }
  const dark = new Uint8Array(width * height);
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    let sum = 0, count = 0, telling = 0, sure = 0;
    for (let r = Math.max(0, row - 2); r <= Math.min(rows - 1, row + 2); r++) for (let c = Math.max(0, column - 2); c <= Math.min(columns - 1, column + 2); c++) {
      const one = levels[r * columns + c];
      sum += one; count++;
      if (!plain[r * columns + c]) { telling += one; sure++; }
    }
    // Blocks that hold both dark and light know best where the line between them is.
    const level = sure ? telling / sure : sum / count;
    for (let y = row * block; y < Math.min(height, (row + 1) * block); y++) for (let x = column * block; x < Math.min(width, (column + 1) * block); x++) dark[y * width + x] = gray[y * width + x] <= level ? 1 : 0;
  }
  return { width, height, dark };
}

/** Whether five runs are the 1:1:3:1:1 of a finder square. Returns the size of a module, or 0. */
function moduleOf(runs: number[], slack = 0.5) {
  const total = runs[0] + runs[1] + runs[2] + runs[3] + runs[4];
  if (total < 7 || runs.some((run) => !run)) return 0;
  const unit = total / 7;
  const off = Math.max(unit * slack, 0.75);
  return Math.abs(runs[0] - unit) < off && Math.abs(runs[1] - unit) < off && Math.abs(runs[2] - 3 * unit) < 3 * off && Math.abs(runs[3] - unit) < off && Math.abs(runs[4] - unit) < off ? unit : 0;
}

/** Follows a line both ways from inside a finder's middle. Returns its true middle and module size. */
function crossCheck({ width, height, dark }: Bitmap, x: number, y: number, dx: number, dy: number, limit: number) {
  const runs = [0, 0, 0, 0, 0];
  const go = (sign: number, slots: number[]) => {
    let px = x + (sign < 0 ? 0 : dx), py = y + (sign < 0 ? 0 : dy), slot = 0, steps = 0;
    while (px >= 0 && py >= 0 && px < width && py < height) {
      if (dark[py * width + px] !== (slot % 2 === 0 ? 1 : 0) && ++slot > 2) break;
      if (++runs[slots[slot]] > limit) return -1;
      if (slot === 0) steps++;
      px += sign * dx; py += sign * dy;
    }
    return steps;
  };
  const back = go(-1, [2, 1, 0]);
  const ahead = go(1, [2, 3, 4]);
  if (back < 0 || ahead < 0) return null;
  const module = moduleOf(runs, 0.65);
  return module ? { shift: (ahead - back + 1) / 2, module } : null;
}

function findFinders(bitmap: Bitmap): Finder[] {
  const { width, height, dark } = bitmap;
  const finders: Finder[] = [];
  const check = (runs: number[], end: number, y: number) => {
    const module = moduleOf(runs);
    if (!module) return;
    const x = Math.floor(end - runs[4] - runs[3] - runs[2] / 2);
    const limit = Math.ceil(module * 6);
    const down = crossCheck(bitmap, x, y, 0, 1, limit);
    if (!down || down.module > module * 1.8 || down.module < module / 1.8) return;
    const cy = Math.min(height - 1, Math.max(0, Math.round(y + down.shift)));
    const across = crossCheck(bitmap, x, cy, 1, 0, limit);
    if (!across) return;
    if (!crossCheck(bitmap, Math.min(width - 1, Math.max(0, Math.round(x + across.shift))), cy, 1, 1, limit)) return;
    // Pixels are counted from their middle, so half of one is added.
    const found = { x: x + across.shift + 0.5, y: y + down.shift + 0.5, module: (across.module + down.module) / 2 };
    const same = finders.find((other) => near(other, found, other.module * 1.5) && Math.abs(other.module - found.module) < Math.max(1, other.module * 0.5));
    if (!same) return void finders.push({ ...found, hits: 1 });
    const hits = same.hits + 1;
    same.x += (found.x - same.x) / hits;
    same.y += (found.y - same.y) / hits;
    same.module += (found.module - same.module) / hits;
    same.hits = hits;
  };
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const runs = [0, 0, 0, 0, 0];
    let state = 0;
    for (let x = 0; x < width; x++) {
      const on = dark[row + x];
      if (on === (state % 2 === 0 ? 1 : 0)) { runs[state]++; continue; }
      if (state === 0 && !runs[0]) continue;
      if (state === 4) {
        check(runs, x, y);
        runs[0] = runs[2]; runs[1] = runs[3]; runs[2] = runs[4]; runs[3] = 1; runs[4] = 0;
        state = 3;
      } else runs[++state]++;
    }
    if (state === 4) check(runs, width, y);
  }
  return finders.sort((a, b) => b.hits - a.hits).slice(0, MAX_FINDERS);
}

function scanBitmap(bitmap: Bitmap): FoundQr[] {
  const finders = findFinders(bitmap);
  // Three finders of one size in a right angle with equal sides make a code. The best looking ones are tried first.
  const triples: { score: number; corner: Finder; right: Finder; below: Finder }[] = [];
  for (let i = 0; i < finders.length; i++) for (let j = 0; j < finders.length; j++) for (let k = j + 1; k < finders.length; k++) {
    if (i === j || i === k) continue;
    const corner = finders[i], a = finders[j], b = finders[k];
    const least = Math.min(corner.module, a.module, b.module), most = Math.max(corner.module, a.module, b.module);
    if (most > least * 1.6 + 0.6) continue;
    const da = distance(corner, a), db = distance(corner, b);
    const module = (corner.module + a.module + b.module) / 3;
    if (Math.min(da, db) < module * 9 || Math.max(da, db) > module * 210 || Math.max(da, db) > Math.min(da, db) * 1.5) continue;
    const cosine = ((a.x - corner.x) * (b.x - corner.x) + (a.y - corner.y) * (b.y - corner.y)) / (da * db);
    if (Math.abs(cosine) > 0.4) continue;
    const turn = (a.x - corner.x) * (b.y - corner.y) - (a.y - corner.y) * (b.x - corner.x);
    triples.push({ score: Math.abs(cosine) + Math.abs(da - db) / Math.max(da, db) + (most - least) / most, corner, right: turn > 0 ? a : b, below: turn > 0 ? b : a });
  }
  triples.sort((a, b) => a.score - b.score);
  const used = new Set<Finder>();
  const found: FoundQr[] = [];
  for (const { corner, right, below } of triples.slice(0, MAX_TRIPLES)) {
    if (used.has(corner) || used.has(right) || used.has(below)) continue;
    const code = readAt(bitmap, corner, right, below);
    if (!code) continue;
    found.push(code);
    used.add(corner).add(right).add(below);
  }
  return found;
}

function readAt(bitmap: Bitmap, corner: Finder, right: Finder, below: Finder): FoundQr | null {
  // The size of a module measured along the sides is truer than across the picture when the code is turned.
  const across = (distance(corner, right) + distance(corner, below)) / 2;
  const straight = (corner.module + right.module + below.module) / 3;
  const angle = Math.atan2(right.y - corner.y, right.x - corner.x);
  const tilt = Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle)));
  const guesses = [straight * tilt, straight].map((module) => Math.round((across / module + 7 - 17) / 4));
  const versions = [...new Set(guesses.flatMap((version) => [0, 1, -1, 2, -2, 3, -3].map((off) => version + off)))].filter((version) => version >= 1 && version <= 40);
  for (const version of versions) {
    const size = sizeOf(version);
    const module = across / (size - 7);
    const guess = { x: right.x + below.x - corner.x, y: right.y + below.y - corner.y };
    const pull = 1 - 3 / (size - 7);
    const expected = { x: corner.x + (guess.x - corner.x) * pull, y: corner.y + (guess.y - corner.y) * pull };
    const fourths: { at: Point; module: number }[] = [];
    if (version > 1) for (const at of findAlignment(bitmap, expected, module)) fourths.push({ at, module: size - 6.5 });
    fourths.push({ at: guess, module: size - 3.5 });
    for (const fourth of fourths) {
      const place = mapping([{ x: 3.5, y: 3.5 }, { x: size - 3.5, y: 3.5 }, { x: fourth.module, y: fourth.module }, { x: 3.5, y: size - 3.5 }], [corner, right, fourth.at, below]);
      if (!place || !timed(bitmap, place, size)) continue;
      const dark = sample(bitmap, place, size);
      if (!dark) continue;
      let text = readQr({ size, dark });
      if (text === null) {
        // Seen in a mirror, the rows and columns change places.
        const turned = new Uint8Array(dark.length);
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) turned[x * size + y] = dark[y * size + x];
        text = readQr({ size, dark: turned });
      }
      if (text) return { text, corners: [place(0, 0), place(size, 0), place(size, size), place(0, size)] };
    }
  }
  return null;
}

/** The small square near the fourth corner, nearest to where it should be. */
function findAlignment({ width, height, dark }: Bitmap, expected: Point, module: number): Point[] {
  const reach = Math.max(4, module * 8);
  const left = Math.max(0, Math.floor(expected.x - reach)), right = Math.min(width - 1, Math.ceil(expected.x + reach));
  const top = Math.max(0, Math.floor(expected.y - reach)), bottom = Math.min(height - 1, Math.ceil(expected.y + reach));
  const spots: (Point & { hits: number })[] = [];
  const fits = (length: number) => length >= module * 0.4 && length <= module * 1.8;
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
    if (!dark[y * width + x] || (x > 0 && dark[y * width + x - 1])) continue;
    let end = x;
    while (end < width && dark[y * width + end]) end++;
    if (!fits(end - x)) continue;
    const cx = (x + end - 1) >> 1;
    const run = (at: number, step: number, on: number) => { let n = 0; for (let i = at; i >= 0 && i < width && dark[y * width + i] === on && n <= module * 3; i += step) n++; return n; };
    if (!fits(run(x - 1, -1, 0)) || !fits(run(end, 1, 0))) continue;
    let up = y, down = y;
    while (up > 0 && dark[(up - 1) * width + cx]) up--;
    while (down < height - 1 && dark[(down + 1) * width + cx]) down++;
    if (!fits(down - up + 1)) continue;
    const rise = (at: number, step: number) => { let n = 0; for (let i = at; i >= 0 && i < height && !dark[i * width + cx] && n <= module * 3; i += step) n++; return n; };
    if (!fits(rise(up - 1, -1)) || !fits(rise(down + 1, 1))) continue;
    const spot = { x: (x + end) / 2, y: (up + down + 1) / 2 };
    const same = spots.find((other) => near(other, spot, module));
    if (same) { same.hits++; same.x += (spot.x - same.x) / same.hits; same.y += (spot.y - same.y) / same.hits; } else spots.push({ ...spot, hits: 1 });
  }
  return spots.sort((a, b) => distance(a, expected) - distance(b, expected)).slice(0, 3);
}

/** The view that takes four points of the code's grid to four points of the picture. */
function mapping(from: Point[], to: Point[]) {
  const rows: number[][] = [];
  from.forEach((point, index) => {
    const { x, y } = to[index];
    rows.push([point.x, point.y, 1, 0, 0, 0, -point.x * x, -point.y * x, x], [0, 0, 0, point.x, point.y, 1, -point.x * y, -point.y * y, y]);
  });
  for (let column = 0; column < 8; column++) {
    let pivot = column;
    for (let row = column + 1; row < 8; row++) if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    if (Math.abs(rows[pivot][column]) < 1e-9) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    for (let row = 0; row < 8; row++) {
      if (row === column) continue;
      const factor = rows[row][column] / rows[column][column];
      if (factor) for (let i = column; i < 9; i++) rows[row][i] -= factor * rows[column][i];
    }
  }
  const [a, b, c, d, e, f, g, h] = rows.map((row, index) => row[8] / row[index]);
  return (x: number, y: number): Point => {
    const depth = g * x + h * y + 1;
    return { x: (a * x + b * y + c) / depth, y: (d * x + e * y + f) / depth };
  };
}

/** Whether the dotted lines between the finders are where they should be. A quick way to drop wrong guesses. */
function timed({ width, height, dark }: Bitmap, place: (x: number, y: number) => Point, size: number) {
  let right = 0;
  for (let i = 8; i < size - 8; i++) for (const point of [place(i + 0.5, 6.5), place(6.5, i + 0.5)]) {
    const px = Math.floor(point.x), py = Math.floor(point.y);
    if (px >= 0 && py >= 0 && px < width && py < height && dark[py * width + px] === (i % 2 === 0 ? 1 : 0)) right++;
  }
  return right >= (size - 16) * 2 * 0.72;
}

function sample({ width, height, dark }: Bitmap, place: (x: number, y: number) => Point, size: number) {
  const out = new Uint8Array(size * size);
  let outside = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const point = place(x + 0.5, y + 0.5);
    const px = Math.floor(point.x), py = Math.floor(point.y);
    if (px < 0 || py < 0 || px >= width || py >= height) { if (++outside > size) return null; continue; }
    out[y * size + x] = dark[py * width + px];
  }
  return out;
}
