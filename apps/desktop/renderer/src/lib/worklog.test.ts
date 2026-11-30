import { describe, expect, it } from "vitest";
import { buildDays, clip, dailyTotals, hourScale, mergeIntervals, totalMs } from "./worklog";

const H = 3_600_000;

describe("work log aggregation", () => {
  it("builds consecutive day buckets in the app timezone", () => {
    const days = buildDays(new Date(2026, 10, 30, 12), 3, "UTC");
    expect(days.map((day) => day.key)).toEqual(["2026-11-28", "2026-11-29", "2026-11-30"]);
    expect(days[2].startMs).toBe(Date.parse("2026-11-30T00:00:00Z"));
    expect(days[2].endMs - days[2].startMs).toBe(24 * H);
  });

  it("merges overlapping sessions so the live one isn't double counted", () => {
    const merged = mergeIntervals([{ startMs: 0, endMs: 2 * H }, { startMs: H, endMs: 3 * H }, { startMs: 5 * H, endMs: 6 * H }]);
    expect(merged).toEqual([{ startMs: 0, endMs: 3 * H }, { startMs: 5 * H, endMs: 6 * H }]);
    expect(totalMs(merged)).toBe(4 * H);
  });

  it("splits sessions that cross midnight between days", () => {
    const days = buildDays(new Date(2026, 10, 30, 12), 2, "UTC");
    const lateNight = { startMs: Date.parse("2026-11-29T23:00:00Z"), endMs: Date.parse("2026-11-30T01:30:00Z") };
    const totals = dailyTotals([lateNight], days);
    expect(totals.map((day) => day.totalMs)).toEqual([H, 1.5 * H]);
    expect(clip([lateNight], days[1].startMs, days[1].endMs)[0].startMs).toBe(days[1].startMs);
  });

  it("picks readable hour ticks", () => {
    expect(hourScale(0)).toEqual({ topHours: 1, ticks: [0, 1] });
    expect(hourScale(7.2 * H)).toEqual({ topHours: 8, ticks: [0, 2, 4, 6, 8] });
    expect(hourScale(10 * H).ticks.at(-1)).toBe(12);
  });
});
