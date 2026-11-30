import { format, subDays } from "date-fns";
import { zonedDayBoundsUtc } from "@/lib/datetime";

export type Interval = { startMs: number; endMs: number; id?: string };
export type DayBucket = { key: string; date: Date; startMs: number; endMs: number };

/** The last `count` days (oldest first), ending with the day containing `zonedToday`. */
export function buildDays(zonedToday: Date, count: number, timezone: string): DayBucket[] {
  const days: DayBucket[] = [];
  for (let offset = count - 1; offset >= 0; offset--) {
    const date = subDays(zonedToday, offset);
    const bounds = zonedDayBoundsUtc(date, timezone);
    days.push({ key: format(date, "yyyy-MM-dd"), date, startMs: Date.parse(bounds.startUtc), endMs: Date.parse(bounds.endUtc) + 1 });
  }
  return days;
}

/** Union of intervals, so a live session that overlaps its saved copy isn't counted twice. */
export function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = intervals.filter((item) => item.endMs > item.startMs).sort((a, b) => a.startMs - b.startMs);
  const out: Interval[] = [];
  for (const item of sorted) {
    const last = out[out.length - 1];
    if (last && item.startMs <= last.endMs) last.endMs = Math.max(last.endMs, item.endMs);
    else out.push({ ...item });
  }
  return out;
}

/** Portions of intervals inside [startMs, endMs). Sessions crossing midnight are split. */
export function clip(intervals: Interval[], startMs: number, endMs: number): Interval[] {
  return intervals
    .map((item) => ({ ...item, startMs: Math.max(item.startMs, startMs), endMs: Math.min(item.endMs, endMs) }))
    .filter((item) => item.endMs > item.startMs);
}

export function totalMs(intervals: Interval[]) {
  return intervals.reduce((sum, item) => sum + (item.endMs - item.startMs), 0);
}

export function dailyTotals(intervals: Interval[], days: DayBucket[]) {
  const merged = mergeIntervals(intervals);
  return days.map((day) => ({ ...day, totalMs: totalMs(clip(merged, day.startMs, day.endMs)) }));
}

/** Round chart maximum up to a whole number of hours, with tick step. */
export function hourScale(maxMs: number) {
  const maxHours = Math.max(1, Math.ceil(maxMs / 3_600_000));
  const step = maxHours <= 4 ? 1 : maxHours <= 8 ? 2 : maxHours <= 16 ? 4 : 6;
  const top = Math.ceil(maxHours / step) * step;
  const ticks: number[] = [];
  for (let value = 0; value <= top; value += step) ticks.push(value);
  return { topHours: top, ticks };
}
