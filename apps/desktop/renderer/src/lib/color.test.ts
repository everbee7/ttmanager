import { describe, expect, it } from "vitest";
import { formatColor, hslToRgb, hsvToRgb, parseColor, readableOn, rgbToHex, rgbToHsl, rgbToHsv, shades } from "./color";

describe("colour conversion", () => {
  it("formats one colour as hex, rgb and hsl", () => {
    const orange = { r: 255, g: 154, b: 31 };
    expect(formatColor(orange, "hex")).toBe("#FF9A1F");
    expect(formatColor(orange, "rgb")).toBe("rgb(255, 154, 31)");
    expect(formatColor(orange, "hsl")).toBe("hsl(33, 100%, 56%)");
  });

  it("round-trips every primary and grey through hsv and hsl", () => {
    const samples = [[0, 0, 0], [255, 255, 255], [128, 128, 128], [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [0, 255, 255], [255, 0, 255], [18, 52, 86], [201, 37, 144]];
    for (const [r, g, b] of samples) {
      const rgb = { r, g, b };
      expect(hsvToRgb(rgbToHsv(rgb))).toEqual(rgb);
      expect(hslToRgb(rgbToHsl(rgb))).toEqual(rgb);
    }
  });

  it("reads colours the way they are typed or pasted", () => {
    expect(parseColor("#f90")).toEqual({ r: 255, g: 153, b: 0 });
    expect(parseColor("ff9a1f")).toEqual({ r: 255, g: 154, b: 31 });
    expect(parseColor(" RGB(255, 154, 31) ")).toEqual({ r: 255, g: 154, b: 31 });
    expect(parseColor("255 154 31")).toEqual({ r: 255, g: 154, b: 31 });
    expect(parseColor("hsl(120, 100%, 50%)")).toEqual({ r: 0, g: 255, b: 0 });
    expect(parseColor("hsl(240deg 100% 50%)")).toEqual({ r: 0, g: 0, b: 255 });
  });

  it("rejects text that is not a colour", () => {
    for (const text of ["", "#12", "#gggggg", "rgb(300, 0, 0)", "rgb(1, 2)", "hsl(10, 120%, 50%)", "hello 1 2 3", "1 2 3 4"]) {
      expect(parseColor(text)).toBeNull();
    }
  });

  it("builds shades from light to dark and picks readable text", () => {
    const steps = shades({ r: 255, g: 154, b: 31 });
    expect(steps).toHaveLength(11);
    expect(rgbToHsl(steps[0]).l).toBeGreaterThan(rgbToHsl(steps[10]).l);
    expect(rgbToHex(steps[0])).not.toBe(rgbToHex(steps[1]));
    expect(readableOn({ r: 255, g: 255, b: 255 })).toBe("#000000");
    expect(readableOn({ r: 20, g: 20, b: 60 })).toBe("#FFFFFF");
  });
});
