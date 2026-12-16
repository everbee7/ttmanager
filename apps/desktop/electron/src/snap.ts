export type Box = { x: number; y: number; width: number; height: number };

/** How close an edge has to come to another before it jumps onto it. */
export const SNAP_DISTANCE = 12;

/**
 * Where a dragged box lands: an edge that comes close to an edge of the screen or of a
 * box next to it jumps onto it, so boxes line up and sit side by side without
 * pixel-exact dragging. Each direction snaps on its own, to the nearest line.
 */
export function snapBox(moving: Box, others: Box[], area: Box | null, distance = SNAP_DISTANCE): { x: number; y: number } {
  const near = others.filter((other) =>
    moving.x < other.x + other.width + distance && other.x < moving.x + moving.width + distance &&
    moving.y < other.y + other.height + distance && other.y < moving.y + moving.height + distance
  );
  const across: number[] = [];
  const down: number[] = [];
  if (area) {
    across.push(area.x, area.x + area.width);
    down.push(area.y, area.y + area.height);
  }
  for (const other of near) {
    across.push(other.x, other.x + other.width);
    down.push(other.y, other.y + other.height);
  }
  return {
    x: moving.x + nearestShift(moving.x, moving.width, across, distance),
    y: moving.y + nearestShift(moving.y, moving.height, down, distance)
  };
}

/** The smallest move that puts the start or the end of a span on one of the lines, or none. */
function nearestShift(start: number, length: number, lines: number[], distance: number) {
  let best = 0;
  let gap = distance + 1;
  for (const line of lines) {
    for (const shift of [line - start, line - (start + length)]) {
      if (Math.abs(shift) < gap) {
        gap = Math.abs(shift);
        best = shift;
      }
    }
  }
  return gap <= distance ? best : 0;
}
