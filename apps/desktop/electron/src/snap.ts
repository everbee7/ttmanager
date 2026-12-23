export type Box = { x: number; y: number; width: number; height: number };

/** How close an edge has to come to another before it jumps onto it. */
export const SNAP_DISTANCE = 12;

/**
 * Where a dragged box lands: an edge that comes close to an edge of the screen or of a
 * box next to it jumps onto it, so boxes line up and sit side by side without
 * pixel-exact dragging. Each direction snaps on its own, to the nearest line.
 * `gap` is the room left between a box and the one next to it, and the side of the screen.
 */
export function snapBox(moving: Box, others: Box[], area: Box | null, distance = SNAP_DISTANCE, gap = 0): { x: number; y: number } {
  const reach = distance + gap;
  const near = others.filter((other) =>
    moving.x < other.x + other.width + reach && other.x < moving.x + moving.width + reach &&
    moving.y < other.y + other.height + reach && other.y < moving.y + moving.height + reach
  );
  const across: Lines = { starts: [], ends: [] };
  const down: Lines = { starts: [], ends: [] };
  if (area) {
    across.starts.push(area.x + gap);
    across.ends.push(area.x + area.width - gap);
    down.starts.push(area.y + gap);
    down.ends.push(area.y + area.height - gap);
  }
  for (const other of near) {
    // Level with the other box, or next to it.
    across.starts.push(other.x, other.x + other.width + gap);
    across.ends.push(other.x + other.width, other.x - gap);
    down.starts.push(other.y, other.y + other.height + gap);
    down.ends.push(other.y + other.height, other.y - gap);
  }
  return {
    x: moving.x + nearestShift(moving.x, moving.width, across, distance),
    y: moving.y + nearestShift(moving.y, moving.height, down, distance)
  };
}

/** A place a dragged box is drawn to: `reach` is how close it has to come. */
export type Home = { x: number; y: number; reach: number };

/** How far a box has to be taken in a drag before the place it was lifted from draws it back. */
const LEAVE_DISTANCE = 60;
/** Another box this close to a place holds it. */
const HELD_DISTANCE = 24;

/**
 * The home a dragged box lands on, if it comes close to one that is free. The place it was
 * just lifted from counts only once the box was really taken away (`farthest` is how far it
 * got in this drag), so a small move is still possible.
 */
export function homeNear(moving: Box, homes: Home[], others: Box[], from: { x: number; y: number }, farthest: number): { x: number; y: number } | null {
  let best: Home | null = null;
  let closest = Infinity;
  for (const home of homes) {
    const away = Math.hypot(moving.x - home.x, moving.y - home.y);
    if (away > home.reach || away >= closest) continue;
    if (farthest < LEAVE_DISTANCE && Math.hypot(from.x - home.x, from.y - home.y) <= home.reach) continue;
    if (others.some((other) => Math.hypot(other.x - home.x, other.y - home.y) < HELD_DISTANCE)) continue;
    best = home;
    closest = away;
  }
  return best && { x: best.x, y: best.y };
}

/** Where the start and where the end of a span can go. */
type Lines = { starts: number[]; ends: number[] };

/** The smallest move that puts the start or the end of a span on one of the lines, or none. */
function nearestShift(start: number, length: number, lines: Lines, distance: number) {
  let best = 0;
  let nearest = distance + 1;
  for (const shift of [...lines.starts.map((line) => line - start), ...lines.ends.map((line) => line - (start + length))]) {
    if (Math.abs(shift) < nearest) {
      nearest = Math.abs(shift);
      best = shift;
    }
  }
  return nearest <= distance ? best : 0;
}
