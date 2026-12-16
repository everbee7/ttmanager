import { describe, expect, it } from "vitest";
import { arrangeBoxes } from "../../../electron/src/noteLayouts";

const area = { x: 0, y: 0, width: 1920, height: 1040 };
const box = (x: number, y: number, width = 280, height = 260) => ({ x, y, width, height });
const overlap = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const noOverlaps = (boxes: ReturnType<typeof box>[]) => boxes.every((a, i) => boxes.every((b, j) => i === j || !overlap(a, b)));
const inside = (boxes: ReturnType<typeof box>[]) => boxes.every((b) => b.x >= 0 && b.y >= 0 && b.x + b.width <= 1920 && b.y + b.height <= 1040);

describe("arrangeBoxes", () => {
  it("stacks a column down the right side, in the order the notes were in", () => {
    const got = arrangeBoxes("right", [box(900, 500), box(300, 100, 240, 40), box(40, 800, 320, 200)], area);
    expect(got).toEqual([{ x: 1632, y: 56, width: 280, height: 260 }, { x: 1672, y: 8, width: 240, height: 40 }, { x: 1592, y: 324, width: 320, height: 200 }]);
  });

  it("starts a second column when the first is full", () => {
    const got = arrangeBoxes("right", Array.from({ length: 5 }, (_, i) => box(100, i * 10)), area);
    expect(got.map((b) => b.x)).toEqual([1632, 1632, 1632, 1344, 1344]);
    expect(noOverlaps(got) && inside(got)).toBe(true);
  });

  it("stacks a column down the left side", () => {
    const got = arrangeBoxes("left", [box(900, 500), box(300, 100)], area);
    expect(got.map((b) => [b.x, b.y])).toEqual([[8, 276], [8, 8]]);
  });

  it("lays a row along the top and wraps", () => {
    const got = arrangeBoxes("top", Array.from({ length: 8 }, (_, i) => box(i * 50, 600)), area);
    expect(got.slice(0, 7).map((b) => b.x)).toEqual([8, 296, 584, 872, 1160, 1448, 8]);
    expect(got[6].y).toBe(276);
    expect(noOverlaps(got) && inside(got)).toBe(true);
  });

  it("makes a grid of same-size notes in the top right corner", () => {
    const got = arrangeBoxes("grid", [box(0, 0), box(500, 0, 300, 200), box(0, 500), box(500, 500), box(900, 900)], area);
    expect(new Set(got.map((b) => `${b.width}x${b.height}`)).size).toBe(1);
    expect(got[0].width).toBe(300);
    expect(Math.max(...got.map((b) => b.x + b.width))).toBe(1912);
    expect(noOverlaps(got) && inside(got)).toBe(true);
  });

  it("shrinks grid cells to fit a small screen", () => {
    const small = { x: 0, y: 0, width: 800, height: 600 };
    const got = arrangeBoxes("grid", Array.from({ length: 9 }, (_, i) => box(i * 10, i * 10, 400, 400)), small);
    expect(got.every((b) => b.x >= 0 && b.x + b.width <= 800)).toBe(true);
    expect(got[0].width).toBe(256);
  });

  it("cascades from the top left", () => {
    const got = arrangeBoxes("cascade", [box(700, 700), box(100, 100), box(400, 400)], area);
    expect(got.map((b) => [b.x, b.y])).toEqual([[72, 72], [8, 8], [40, 40]]);
  });

  it("handles one note and none", () => {
    expect(arrangeBoxes("grid", [], area)).toEqual([]);
    expect(arrangeBoxes("right", [box(5, 5)], area)).toEqual([{ x: 1632, y: 8, width: 280, height: 260 }]);
  });
});
