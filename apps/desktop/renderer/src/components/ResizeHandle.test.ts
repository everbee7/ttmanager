import { describe, expect, it } from "vitest";
import { clampWidth } from "./ResizeHandle";

describe("pane width", () => {
  it("stays between its limits", () => {
    expect(clampWidth(100, 180, 360)).toBe(180);
    expect(clampWidth(250.4, 180, 360)).toBe(250);
    expect(clampWidth(900, 180, 360)).toBe(360);
  });

  it("keeps the smallest width when the window leaves no room", () => {
    expect(clampWidth(300, 240, 120)).toBe(240);
  });
});
