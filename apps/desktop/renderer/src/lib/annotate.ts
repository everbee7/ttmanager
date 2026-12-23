/** Shapes drawn on a screenshot. All coordinates are picture pixels. */

export type Point = { x: number; y: number };
export type Box = { x: number; y: number; width: number; height: number };

export const DRAG_TOOLS = ["pen", "marker", "line", "arrow", "rect", "ellipse", "fill", "blur"] as const;
export const CLICK_TOOLS = ["dot", "number", "text"] as const;
export type DragTool = (typeof DRAG_TOOLS)[number];
export type Tool = DragTool | (typeof CLICK_TOOLS)[number];

type Style = { color: string; size: number };
export type Shape =
  | (Style & { kind: "pen" | "marker"; points: Point[] })
  | (Style & { kind: "line" | "arrow" | "rect" | "ellipse" | "fill" | "blur"; from: Point; to: Point })
  | (Style & { kind: "dot"; at: Point })
  | (Style & { kind: "number"; at: Point; value: number })
  | TextShape;
/** `font` is the height of the letters in screen pixels. */
export type TextShape = Style & { kind: "text"; at: Point; text: string; font: number };

export const COLORS = ["#EF4444", "#F97316", "#FACC15", "#22C55E", "#06B6D4", "#3B82F6", "#A855F7", "#EC4899", "#FFFFFF", "#111827"];
export const SIZES = [0, 1, 2, 3];
const LINE_WIDTHS = [2, 4, 7, 12];
export const FONT_SIZES = [12, 14, 18, 24, 32, 48, 72];
const DOT_RADII = [4, 7, 11, 16];
const BADGE_RADII = [10, 13, 17, 22];

const pick = (list: number[], size: number) => list[Math.min(list.length - 1, Math.max(0, Math.round(size)))];
export const lineWidth = (size: number, scale: number) => pick(LINE_WIDTHS, size) * scale;
export const FONT_FAMILY = '"Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
export const LINE_HEIGHT = 1.25;
export const textFont = (size: number) => `600 ${size}px ${FONT_FAMILY}`;

/** The next font size up or down from this one. */
export function stepFont(font: number, step: 1 | -1) {
  const next = step > 0 ? FONT_SIZES.find((size) => size > font) : [...FONT_SIZES].reverse().find((size) => size < font);
  return next ?? font;
}

/** The room a text takes on the picture. `measure` gives the width of a line in a font. */
export function textBox(shape: TextShape, scale: number, measure: (line: string, font: string) => number): Box {
  const size = shape.font * scale;
  const lines = shape.text.split("\n");
  return { x: shape.at.x, y: shape.at.y, width: Math.max(...lines.map((line) => measure(line, textFont(size)))), height: size * (1 + (lines.length - 1) * LINE_HEIGHT) };
}

/** The topmost text at a point, as its place in the list, or -1. A little beside the letters counts too. */
export function textAt(shapes: Shape[], point: Point, scale: number, measure: (line: string, font: string) => number) {
  const slack = 6 * scale;
  for (let index = shapes.length - 1; index >= 0; index -= 1) {
    const shape = shapes[index];
    if (shape.kind !== "text") continue;
    const box = textBox(shape, scale, measure);
    if (point.x >= box.x - slack && point.x <= box.x + box.width + slack && point.y >= box.y - slack && point.y <= box.y + box.height + slack) return index;
  }
  return -1;
}

export function boxOf(a: Point, b: Point): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}

/** With Shift held: squares and circles, and lines snapped to 45° steps. */
export function constrain(kind: DragTool, from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (kind === "line" || kind === "arrow") {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const length = Math.hypot(dx, dy);
    return { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length };
  }
  if (kind === "pen" || kind === "marker") return to;
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: from.x + Math.sign(dx || 1) * side, y: from.y + Math.sign(dy || 1) * side };
}

/** Too small to be a deliberate shape (a stray click). */
export function isTrivial(shape: Shape, scale: number) {
  if (shape.kind === "pen" || shape.kind === "marker") return shape.points.length < 2;
  if ("from" in shape) return Math.hypot(shape.to.x - shape.from.x, shape.to.y - shape.from.y) < 3 * scale;
  if (shape.kind === "text") return !shape.text.trim();
  return false;
}

/** White or near-black, whichever reads better on the colour. */
export function contrastOn(hex: string) {
  const value = parseInt(hex.slice(1), 16);
  const [r, g, b] = [value >> 16, (value >> 8) & 255, value & 255];
  return r * 0.299 + g * 0.587 + b * 0.114 > 160 ? "#111827" : "#FFFFFF";
}

/**
 * Draws one shape. `scale` is picture pixels per screen pixel, so strokes look
 * the same on any display. `source` is the untouched screenshot, used to blur.
 */
export function drawShape(ctx: CanvasRenderingContext2D, shape: Shape, scale: number, source?: CanvasImageSource) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = shape.color;
  ctx.fillStyle = shape.color;
  ctx.lineWidth = lineWidth(shape.size, scale);
  switch (shape.kind) {
    case "pen":
    case "marker": {
      if (shape.kind === "marker") {
        ctx.globalAlpha = 0.4;
        ctx.lineWidth = lineWidth(shape.size, scale) * 4;
        ctx.lineCap = "butt";
      }
      ctx.beginPath();
      shape.points.forEach((point, index) => (index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)));
      if (shape.points.length === 1) ctx.lineTo(shape.points[0].x + 0.01, shape.points[0].y);
      ctx.stroke();
      break;
    }
    case "line":
    case "arrow": {
      const { from, to } = shape;
      const angle = Math.atan2(to.y - from.y, to.x - from.x);
      const head = shape.kind === "arrow" ? Math.min(Math.hypot(to.x - from.x, to.y - from.y) * 0.6, ctx.lineWidth * 4 + 6 * scale) : 0;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      // Stop the shaft inside the head so the tip stays sharp.
      ctx.lineTo(to.x - Math.cos(angle) * head * 0.7, to.y - Math.sin(angle) * head * 0.7);
      ctx.stroke();
      if (head) {
        ctx.beginPath();
        ctx.moveTo(to.x, to.y);
        ctx.lineTo(to.x - Math.cos(angle - 0.45) * head, to.y - Math.sin(angle - 0.45) * head);
        ctx.lineTo(to.x - Math.cos(angle + 0.45) * head, to.y - Math.sin(angle + 0.45) * head);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case "rect": {
      const box = boxOf(shape.from, shape.to);
      ctx.lineJoin = "miter";
      ctx.strokeRect(box.x, box.y, box.width, box.height);
      break;
    }
    case "fill": {
      const box = boxOf(shape.from, shape.to);
      ctx.globalAlpha = 0.35;
      ctx.fillRect(box.x, box.y, box.width, box.height);
      break;
    }
    case "ellipse": {
      const box = boxOf(shape.from, shape.to);
      ctx.beginPath();
      ctx.ellipse(box.x + box.width / 2, box.y + box.height / 2, box.width / 2, box.height / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case "blur": {
      const box = boxOf(shape.from, shape.to);
      const x = Math.round(box.x);
      const y = Math.round(box.y);
      const width = Math.round(box.width);
      const height = Math.round(box.height);
      if (!source || width < 2 || height < 2) break;
      // Pixelate: shrink the area, then draw it back without smoothing.
      const block = Math.max(6, Math.round((8 + shape.size * 4) * scale));
      const small = document.createElement("canvas");
      small.width = Math.max(1, Math.ceil(width / block));
      small.height = Math.max(1, Math.ceil(height / block));
      const smallCtx = small.getContext("2d")!;
      smallCtx.imageSmoothingEnabled = true;
      smallCtx.drawImage(source, x, y, width, height, 0, 0, small.width, small.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(small, 0, 0, small.width, small.height, x, y, width, height);
      break;
    }
    case "dot": {
      ctx.beginPath();
      ctx.arc(shape.at.x, shape.at.y, pick(DOT_RADII, shape.size) * scale, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "number": {
      const radius = pick(BADGE_RADII, shape.size) * scale;
      ctx.beginPath();
      ctx.arc(shape.at.x, shape.at.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = contrastOn(shape.color);
      ctx.font = `700 ${Math.round(radius * 1.15)}px ${FONT_FAMILY}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(shape.value), shape.at.x, shape.at.y + radius * 0.06);
      break;
    }
    case "text": {
      const size = shape.font * scale;
      ctx.font = textFont(size);
      ctx.textBaseline = "top";
      shape.text.split("\n").forEach((line, index) => ctx.fillText(line, shape.at.x, shape.at.y + index * size * LINE_HEIGHT));
      break;
    }
  }
  ctx.restore();
}

/** Where a toolbar goes: under the selection, else above it, else inside its bottom edge. Always on screen. */
export function placeToolbar(selection: Box, bar: { width: number; height: number }, screen: { width: number; height: number }, gap = 8) {
  const left = Math.min(Math.max(selection.x + selection.width - bar.width, gap), Math.max(gap, screen.width - bar.width - gap));
  const below = selection.y + selection.height + gap;
  const above = selection.y - gap - bar.height;
  if (below + bar.height <= screen.height - gap) return { left, top: below, side: "below" as const };
  if (above >= gap) return { left, top: above, side: "above" as const };
  return { left, top: Math.max(gap, Math.min(selection.y + selection.height, screen.height) - bar.height - gap), side: "inside" as const };
}
