import type { Box } from "./snap";

/** The ways the notes on the desktop can be tidied in one go. */
export const NOTE_LAYOUTS = ["right", "left", "top", "grid", "cascade"] as const;
export type NoteLayout = (typeof NOTE_LAYOUTS)[number];

/** The room between notes in a layout, and to the sides of the screen. */
export const LAYOUT_GAP = 8;
const CASCADE_STEP = 32;
const SMALLEST = { width: 220, height: 150 };

/**
 * Where each box goes in a layout, in the order the boxes were given. Columns, the row and
 * the cascade keep every box its size; the grid gives all of them the same size.
 * Boxes are taken in reading order of where they are now, so a tidy-up does not shuffle them.
 */
export function arrangeBoxes(layout: NoteLayout, boxes: Box[], area: Box, gap = LAYOUT_GAP): Box[] {
  const out = boxes.map((box) => ({ ...box }));
  const byRows = layout === "top";
  const order = boxes.map((_, index) => index).sort((a, b) => (byRows ? boxes[a].x - boxes[b].x || boxes[a].y - boxes[b].y : boxes[a].y - boxes[b].y || boxes[a].x - boxes[b].x));
  const left = area.x + gap;
  const top = area.y + gap;
  const right = area.x + area.width - gap;
  const bottom = area.y + area.height - gap;

  if (layout === "right" || layout === "left") {
    let edge = layout === "right" ? right : left;
    let y = top;
    let widest = 0;
    for (const index of order) {
      const box = out[index];
      if (widest > 0 && y + box.height > bottom) {
        edge += layout === "right" ? -(widest + gap) : widest + gap;
        y = top;
        widest = 0;
      }
      box.x = layout === "right" ? edge - box.width : edge;
      box.y = y;
      y += box.height + gap;
      widest = Math.max(widest, box.width);
    }
  } else if (layout === "top") {
    let x = left;
    let y = top;
    let tallest = 0;
    for (const index of order) {
      const box = out[index];
      if (tallest > 0 && x + box.width > right) {
        y += tallest + gap;
        x = left;
        tallest = 0;
      }
      box.x = x;
      box.y = y;
      x += box.width + gap;
      tallest = Math.max(tallest, box.height);
    }
  } else if (layout === "grid") {
    const columns = Math.max(1, Math.ceil(Math.sqrt(boxes.length)));
    const rows = Math.max(1, Math.ceil(boxes.length / columns));
    const fit = (wanted: number, room: number, count: number, least: number) => Math.max(Math.min(least, room), Math.min(wanted, Math.floor((room - gap * (count - 1)) / count)));
    const width = fit(Math.max(...boxes.map((box) => box.width), SMALLEST.width), right - left, columns, SMALLEST.width);
    const height = fit(Math.max(...boxes.map((box) => box.height), SMALLEST.height), bottom - top, rows, SMALLEST.height);
    // The block of notes sits in the top right corner, where notes usually live.
    const start = Math.max(left, right - (columns * width + (columns - 1) * gap));
    order.forEach((index, place) => {
      out[index] = { x: start + (place % columns) * (width + gap), y: top + Math.floor(place / columns) * (height + gap), width, height };
    });
  } else {
    let x = left;
    let y = top;
    for (const index of order) {
      const box = out[index];
      if (x + box.width > right || y + box.height > bottom) {
        // No room to step further: the next pile starts a little to the right of the first.
        x = x === left && y === top ? left : left + CASCADE_STEP * 4;
        y = top;
      }
      box.x = x;
      box.y = y;
      x += CASCADE_STEP;
      y += CASCADE_STEP;
    }
  }
  // Whatever happens, nothing ends up off the screen.
  for (const box of out) {
    box.x = Math.round(Math.min(Math.max(box.x, area.x), Math.max(area.x, area.x + area.width - box.width)));
    box.y = Math.round(Math.min(Math.max(box.y, area.y), Math.max(area.y, area.y + area.height - box.height)));
  }
  return out;
}
