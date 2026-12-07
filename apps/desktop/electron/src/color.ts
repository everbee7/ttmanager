export type Rgb = { r: number; g: number; b: number };
export type ColorFormat = "hex" | "rgb" | "hsl";

export function toHex({ r, g, b }: Rgb) {
  return `#${[r, g, b].map((value) => clampByte(value).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

export function parseHex(text: string): Rgb | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(text.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return { r: value >> 16, g: (value >> 8) & 255, b: value & 255 };
}

export function toHsl({ r, g, b }: Rgb) {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h: Math.round(h) % 360, s: Math.round(s * 100), l: Math.round(l * 100) };
}

/** The text put on the clipboard for a picked colour. */
export function formatColor(rgb: Rgb, format: ColorFormat) {
  if (format === "rgb") return `rgb(${clampByte(rgb.r)}, ${clampByte(rgb.g)}, ${clampByte(rgb.b)})`;
  if (format === "hsl") {
    const { h, s, l } = toHsl(rgb);
    return `hsl(${h}, ${s}%, ${l}%)`;
  }
  return toHex(rgb);
}

function clampByte(value: number) {
  return Math.min(255, Math.max(0, Math.round(Number(value) || 0)));
}
