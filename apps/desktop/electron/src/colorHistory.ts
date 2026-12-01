import fs from "node:fs";
import path from "node:path";
import { parseHex, toHex } from "./color";

const MAX_COLORS = 48;

/** Recently picked colours, newest first, kept in a small file next to the app's other data. */
export class ColorHistory {
  private colors: string[] | null = null;

  constructor(private dir: () => string, private onChange: (colors: string[]) => void) {}

  list() {
    if (!this.colors) this.colors = this.read();
    return [...this.colors];
  }

  add(color: string) {
    const hex = normalize(color);
    if (!hex) return;
    this.write([hex, ...this.list().filter((item) => item !== hex)].slice(0, MAX_COLORS));
  }

  remove(color: string) {
    const hex = normalize(color);
    this.write(this.list().filter((item) => item !== hex));
  }

  clear() {
    this.write([]);
  }

  private file() {
    return path.join(this.dir(), "colors.json");
  }

  private read(): string[] {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(this.file(), "utf8"));
      if (!Array.isArray(parsed)) return [];
      return parsed.map((item) => normalize(String(item))).filter((item): item is string => Boolean(item)).slice(0, MAX_COLORS);
    } catch {
      return [];
    }
  }

  private write(colors: string[]) {
    this.colors = colors;
    try {
      fs.mkdirSync(this.dir(), { recursive: true });
      fs.writeFileSync(this.file(), JSON.stringify(colors));
    } catch {
      // The list still works for this session.
    }
    this.onChange([...colors]);
  }
}

function normalize(color: string) {
  const rgb = parseHex(color);
  return rgb ? toHex(rgb) : null;
}
