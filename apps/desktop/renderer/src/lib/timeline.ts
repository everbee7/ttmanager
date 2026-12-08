/** Layout and drag maths for the day timeline. Times are UTC milliseconds unless said otherwise. */

export const SNAP_MINUTES = 15;
const MINUTE = 60_000;

export type Span = { id: string; startAtUtc: string; endAtUtc: string };
export type Lane = { lane: number; lanes: number };
export type DragMode = "move" | "start" | "end";

export function snapTo(value: number, interval: number) {
  return Math.round(value / interval) * interval;
}

/** "45 min", "1h", "1h 30m". */
export function durationLabel(minutes: number) {
  const total = Math.max(0, Math.round(minutes));
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/**
 * Where a period ends up after dragging it by `deltaMinutes`.
 * Moving keeps the length; resizing never makes it shorter than one snap step.
 */
export function dragSpan(mode: DragMode, startMs: number, endMs: number, deltaMinutes: number, snap = SNAP_MINUTES) {
  const delta = snapTo(deltaMinutes, snap) * MINUTE;
  const least = snap * MINUTE;
  if (mode === "move") return { startMs: startMs + delta, endMs: endMs + delta };
  if (mode === "start") return { startMs: Math.min(startMs + delta, endMs - least), endMs };
  return { startMs, endMs: Math.max(endMs + delta, startMs + least) };
}

/** Periods that overlap share the width: each gets a lane, and every period in a cluster knows how many lanes there are. */
export function layoutLanes(periods: Span[]): Record<string, Lane> {
  const sorted = [...periods].sort((a, b) => Date.parse(a.startAtUtc) - Date.parse(b.startAtUtc) || Date.parse(b.endAtUtc) - Date.parse(a.endAtUtc));
  const result: Record<string, Lane> = {};
  let group: Span[] = [];
  let groupEnd = 0;
  const flush = () => {
    const laneEnds: number[] = [];
    const assigned = new Map<string, number>();
    for (const period of group) {
      const start = Date.parse(period.startAtUtc);
      const free = laneEnds.findIndex((end) => end <= start);
      const lane = free === -1 ? laneEnds.length : free;
      laneEnds[lane] = Date.parse(period.endAtUtc);
      assigned.set(period.id, lane);
    }
    for (const period of group) result[period.id] = { lane: assigned.get(period.id) ?? 0, lanes: Math.max(1, laneEnds.length) };
    group = [];
    groupEnd = 0;
  };
  for (const period of sorted) {
    const start = Date.parse(period.startAtUtc);
    if (group.length && start >= groupEnd) flush();
    group.push(period);
    groupEnd = Math.max(groupEnd, Date.parse(period.endAtUtc));
  }
  if (group.length) flush();
  return result;
}

/** Minutes covered by the periods, counting overlapping time once. */
export function plannedMinutes(periods: Span[], fromMs = -Infinity, toMs = Infinity) {
  const spans = periods
    .map((period) => [Math.max(fromMs, Date.parse(period.startAtUtc)), Math.min(toMs, Date.parse(period.endAtUtc))] as const)
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let cursor = -Infinity;
  for (const [start, end] of spans) {
    if (end <= cursor) continue;
    total += end - Math.max(start, cursor);
    cursor = end;
  }
  return Math.round(total / MINUTE);
}

/** The period to show when nothing is selected: the one happening now, else the next one, else the last. */
export function focusPeriod<T extends Span>(periods: T[], nowMs: number): T | null {
  const sorted = [...periods].sort((a, b) => Date.parse(a.startAtUtc) - Date.parse(b.startAtUtc));
  return sorted.find((period) => Date.parse(period.startAtUtc) <= nowMs && nowMs < Date.parse(period.endAtUtc))
    ?? sorted.find((period) => Date.parse(period.startAtUtc) > nowMs)
    ?? sorted[sorted.length - 1]
    ?? null;
}

/** Adds minutes to a wall-clock date and time ("2026-03-01", "23:30") without involving time zones. */
export function shiftWallTime(date: string, time: string, minutes: number) {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  if ([year, month, day, hour, minute].some((part) => !Number.isFinite(part))) return null;
  const moved = new Date(Date.UTC(year, month - 1, day, hour, minute + minutes));
  const two = (value: number) => String(value).padStart(2, "0");
  return { date: `${moved.getUTCFullYear()}-${two(moved.getUTCMonth() + 1)}-${two(moved.getUTCDate())}`, time: `${two(moved.getUTCHours())}:${two(moved.getUTCMinutes())}` };
}

/** Minutes from one wall-clock date and time to another; null when either is not filled in. */
export function wallMinutesBetween(startDate: string, startTime: string, endDate: string, endTime: string) {
  const parse = (date: string, time: string) => {
    const [year, month, day] = date.split("-").map(Number);
    const [hour, minute] = time.split(":").map(Number);
    return [year, month, day, hour, minute].some((part) => !Number.isFinite(part)) ? null : Date.UTC(year, month - 1, day, hour, minute);
  };
  const start = parse(startDate, startTime);
  const end = parse(endDate, endTime);
  return start === null || end === null ? null : Math.round((end - start) / MINUTE);
}
