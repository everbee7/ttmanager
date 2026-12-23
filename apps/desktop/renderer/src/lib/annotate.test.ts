import { describe, expect, it } from "vitest";
import { boxOf, constrain, contrastOn, isTrivial, placeToolbar, stepFont, textAt, textBox } from "./annotate";

describe("screenshot annotations", () => {
  it("normalizes a drag in any direction to a box", () => {
    expect(boxOf({ x: 50, y: 40 }, { x: 10, y: 100 })).toEqual({ x: 10, y: 40, width: 40, height: 60 });
  });

  it("constrains shapes while Shift is held", () => {
    // Squares and circles keep the longer side, in the direction dragged.
    expect(constrain("rect", { x: 0, y: 0 }, { x: 30, y: -10 })).toEqual({ x: 30, y: -30 });
    expect(constrain("ellipse", { x: 10, y: 10 }, { x: 4, y: 40 })).toEqual({ x: -20, y: 40 });
    // Lines snap to 45 degree steps and keep their length.
    const flat = constrain("line", { x: 0, y: 0 }, { x: 100, y: 8 });
    expect(Math.round(flat.y)).toBe(0);
    expect(Math.round(flat.x)).toBe(100);
    const diagonal = constrain("arrow", { x: 0, y: 0 }, { x: 60, y: 50 });
    expect(Math.round(diagonal.x)).toBe(Math.round(diagonal.y));
    // Freehand strokes are never changed.
    expect(constrain("pen", { x: 0, y: 0 }, { x: 7, y: 3 })).toEqual({ x: 7, y: 3 });
  });

  it("drops stray clicks but keeps real shapes", () => {
    const style = { color: "#EF4444", size: 1 };
    expect(isTrivial({ ...style, kind: "rect", from: { x: 5, y: 5 }, to: { x: 6, y: 6 } }, 1)).toBe(true);
    expect(isTrivial({ ...style, kind: "rect", from: { x: 5, y: 5 }, to: { x: 60, y: 40 } }, 1)).toBe(false);
    expect(isTrivial({ ...style, kind: "pen", points: [{ x: 1, y: 1 }] }, 1)).toBe(true);
    expect(isTrivial({ ...style, kind: "text", at: { x: 1, y: 1 }, font: 18, text: "  \n " }, 1)).toBe(true);
    expect(isTrivial({ ...style, kind: "dot", at: { x: 1, y: 1 } }, 1)).toBe(false);
  });

  it("finds the text under the pointer, the topmost first", () => {
    const measure = (line: string) => line.length * 10;
    const text = { kind: "text" as const, color: "#EF4444", size: 1, font: 20, at: { x: 100, y: 100 }, text: "Hello\nyou" };
    expect(textBox(text, 1, measure)).toEqual({ x: 100, y: 100, width: 50, height: 45 });
    const shapes = [text, { ...text, at: { x: 130, y: 110 } }, { kind: "dot" as const, color: "#EF4444", size: 1, at: { x: 140, y: 120 } }];
    expect(textAt(shapes, { x: 140, y: 120 }, 1, measure)).toBe(1);
    expect(textAt(shapes, { x: 105, y: 105 }, 1, measure)).toBe(0);
    expect(textAt(shapes, { x: 400, y: 105 }, 1, measure)).toBe(-1);
  });

  it("steps through the font sizes and stops at the ends", () => {
    expect(stepFont(18, 1)).toBe(24);
    expect(stepFont(18, -1)).toBe(14);
    expect(stepFont(72, 1)).toBe(72);
    expect(stepFont(12, -1)).toBe(12);
  });

  it("picks readable text for number badges", () => {
    expect(contrastOn("#FACC15")).toBe("#111827");
    expect(contrastOn("#3B82F6")).toBe("#FFFFFF");
  });

  it("keeps the toolbar on screen", () => {
    const screen = { width: 1920, height: 1080 };
    const bar = { width: 600, height: 44 };
    // Room below: right-aligned under the selection.
    expect(placeToolbar({ x: 400, y: 200, width: 800, height: 300 }, bar, screen)).toEqual({ left: 600, top: 508, side: "below" });
    // Selection touches the bottom: goes above.
    expect(placeToolbar({ x: 400, y: 700, width: 800, height: 380 }, bar, screen).side).toBe("above");
    // Full-screen selection: inside the bottom edge.
    const inside = placeToolbar({ x: 0, y: 0, width: 1920, height: 1080 }, bar, screen);
    expect(inside.side).toBe("inside");
    expect(inside.top + bar.height).toBeLessThanOrEqual(1080);
    // Narrow selection at the left edge: never off screen.
    expect(placeToolbar({ x: 0, y: 100, width: 50, height: 50 }, bar, screen).left).toBe(8);
  });
});
