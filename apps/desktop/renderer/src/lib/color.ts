/** Colour conversions for the colour picker. Channels are 0-255, hue 0-360, the rest 0-100. */

export type Rgb = { r: number; g: number; b: number };
export type Hsl = { h: number; s: number; l: number };
export type Hsv = { h: number; s: number; v: number };
export type ColorFormat = "hex" | "rgb" | "hsl";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const byte = (value: number) => clamp(Math.round(value), 0, 255);

export function rgbToHex({ r, g, b }: Rgb) {
  return `#${[r, g, b].map((value) => byte(value).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

export function rgbToHsv({ r, g, b }: Rgb): Hsv {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const d = max - Math.min(rn, gn, bn);
  return { h: hue(rn, gn, bn, max, d), s: max ? (d / max) * 100 : 0, v: max * 100 };
}

export function hsvToRgb({ h, s, v }: Hsv): Rgb {
  const sn = clamp(s, 0, 100) / 100;
  const vn = clamp(v, 0, 100) / 100;
  const c = vn * sn;
  return fromChroma(h, c, vn - c);
}

export function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  return { h: hue(rn, gn, bn, max, d), s: s * 100, l: l * 100 };
}

export function hslToRgb({ h, s, l }: Hsl): Rgb {
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  return fromChroma(h, c, ln - c / 2);
}

function hue(r: number, g: number, b: number, max: number, d: number) {
  if (!d) return 0;
  const raw = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (raw * 60 + 360) % 360;
}

function fromChroma(h: number, c: number, m: number): Rgb {
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  return { r: byte((r + m) * 255), g: byte((g + m) * 255), b: byte((b + m) * 255) };
}

export function formatColor(rgb: Rgb, format: ColorFormat) {
  if (format === "rgb") return `rgb(${byte(rgb.r)}, ${byte(rgb.g)}, ${byte(rgb.b)})`;
  if (format === "hsl") {
    const { h, s, l } = rgbToHsl(rgb);
    return `hsl(${Math.round(h) % 360}, ${Math.round(s)}%, ${Math.round(l)}%)`;
  }
  return rgbToHex(rgb);
}

/**
 * Reads a colour the way people type or paste it: "#f90", "FF9A1F",
 * "rgb(255, 154, 31)", "255 154 31", "hsl(33, 100%, 56%)".
 */
export function parseColor(input: string): Rgb | null {
  const text = input.trim().toLowerCase();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text);
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((digit) => digit + digit).join("") : hex[1];
    const value = parseInt(digits, 16);
    return { r: value >> 16, g: (value >> 8) & 255, b: value & 255 };
  }
  const numbers = text.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
  if (numbers.length !== 3 || /[a-z]/.test(text.replace(/^(rgb|hsl)a?/, "").replace(/deg/g, ""))) return null;
  const [a, b, c] = numbers;
  if (text.startsWith("hsl")) {
    if (b < 0 || b > 100 || c < 0 || c > 100) return null;
    return hslToRgb({ h: a, s: b, l: c });
  }
  if ([a, b, c].some((value) => value < 0 || value > 255)) return null;
  return { r: byte(a), g: byte(b), b: byte(c) };
}

/** Light to dark steps of one colour, keeping its hue and saturation. */
export function shades(rgb: Rgb, steps = 11): Rgb[] {
  const { h, s } = rgbToHsl(rgb);
  return Array.from({ length: steps }, (_, index) => hslToRgb({ h, s, l: 95 - (index * 90) / (steps - 1) }));
}

function luminance({ r, g, b }: Rgb) {
  const channel = (value: number) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Black or white, whichever is easier to read on the colour. */
export function readableOn(rgb: Rgb) {
  return luminance(rgb) > 0.179 ? "#000000" : "#FFFFFF";
}
