import { describe, expect, it } from "vitest";
import { snapBox } from "../../../electron/src/snap";

const area = { x: 0, y: 0, width: 1920, height: 1040 };
const box = (x: number, y: number, width = 280, height = 260) => ({ x, y, width, height });

describe("snapBox", () => {
  it("leaves a box alone when nothing is near", () => {
    expect(snapBox(box(500, 400), [box(1200, 700)], area)).toEqual({ x: 500, y: 400 });
  });

  it("sits beside another box and lines up with its top", () => {
    expect(snapBox(box(387, 108), [box(100, 100)], area)).toEqual({ x: 380, y: 100 });
  });

  it("sits under another box and lines up with its left side", () => {
    expect(snapBox(box(94, 367), [box(100, 100)], area)).toEqual({ x: 100, y: 360 });
  });

  it("lines up right sides of boxes of different widths", () => {
    expect(snapBox(box(205, 365, 180, 100), [box(100, 100)], area)).toEqual({ x: 200, y: 360 });
  });

  it("sticks to the sides of the screen", () => {
    expect(snapBox(box(5, 8), [], area)).toEqual({ x: 0, y: 0 });
    expect(snapBox(box(1632, 775), [], area)).toEqual({ x: 1640, y: 780 });
  });

  it("takes the nearest line when two are in reach", () => {
    expect(snapBox(box(389, 100), [box(100, 100), box(391, 365)], area).x).toBe(391);
  });

  it("ignores a box that is far away in the other direction", () => {
    expect(snapBox(box(383, 700), [box(100, 100)], area)).toEqual({ x: 383, y: 700 });
  });

  it("works without a screen", () => {
    expect(snapBox(box(5, 8), [], null)).toEqual({ x: 5, y: 8 });
  });
});
