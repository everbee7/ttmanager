import { describe, expect, it } from "vitest";
import { dragSpan, durationLabel, focusPeriod, layoutLanes, plannedMinutes, shiftWallTime, wallMinutesBetween } from "./timeline";

const at = (time: string) => `2026-03-10T${time}:00Z`;
const span = (id: string, start: string, end: string) => ({ id, startAtUtc: at(start), endAtUtc: at(end) });
const ms = (time: string) => Date.parse(at(time));

describe("timeline", () => {
  it("labels durations", () => {
    expect(durationLabel(45)).toBe("45 min");
    expect(durationLabel(60)).toBe("1h");
    expect(durationLabel(95)).toBe("1h 35m");
  });

  it("moves a period without changing its length", () => {
    expect(dragSpan("move", ms("09:00"), ms("10:00"), 22)).toEqual({ startMs: ms("09:15"), endMs: ms("10:15") });
    expect(dragSpan("move", ms("09:00"), ms("10:00"), -40)).toEqual({ startMs: ms("08:15"), endMs: ms("09:15") });
  });

  it("never resizes a period below one step", () => {
    expect(dragSpan("start", ms("09:00"), ms("10:00"), 300)).toEqual({ startMs: ms("09:45"), endMs: ms("10:00") });
    expect(dragSpan("end", ms("09:00"), ms("10:00"), -300)).toEqual({ startMs: ms("09:00"), endMs: ms("09:15") });
    expect(dragSpan("end", ms("09:00"), ms("10:00"), 31)).toEqual({ startMs: ms("09:00"), endMs: ms("10:30") });
  });

  it("puts overlapping periods side by side", () => {
    const lanes = layoutLanes([span("a", "09:00", "10:00"), span("b", "09:30", "10:30"), span("c", "10:00", "11:00"), span("d", "12:00", "13:00")]);
    expect(lanes.a).toEqual({ lane: 0, lanes: 2 });
    expect(lanes.b).toEqual({ lane: 1, lanes: 2 });
    // c starts when a ends, so it reuses a's lane.
    expect(lanes.c).toEqual({ lane: 0, lanes: 2 });
    expect(lanes.d).toEqual({ lane: 0, lanes: 1 });
  });

  it("counts overlapping time once", () => {
    expect(plannedMinutes([span("a", "09:00", "10:00"), span("b", "09:30", "10:30"), span("c", "12:00", "12:15")])).toBe(105);
    // Only the part inside the day counts.
    expect(plannedMinutes([span("a", "09:00", "10:00")], ms("09:30"), ms("23:59"))).toBe(30);
  });

  it("focuses the current period, then the next, then the last", () => {
    const periods = [span("a", "09:00", "10:00"), span("b", "11:00", "12:00")];
    expect(focusPeriod(periods, ms("09:30"))?.id).toBe("a");
    expect(focusPeriod(periods, ms("10:30"))?.id).toBe("b");
    expect(focusPeriod(periods, ms("13:00"))?.id).toBe("b");
    expect(focusPeriod([], ms("13:00"))).toBeNull();
  });

  it("shifts wall-clock times across midnight", () => {
    expect(shiftWallTime("2026-03-10", "23:30", 60)).toEqual({ date: "2026-03-11", time: "00:30" });
    expect(shiftWallTime("2026-03-01", "00:15", -30)).toEqual({ date: "2026-02-28", time: "23:45" });
    expect(shiftWallTime("", "10:00", 30)).toBeNull();
    expect(wallMinutesBetween("2026-03-10", "23:30", "2026-03-11", "00:30")).toBe(60);
    expect(wallMinutesBetween("2026-03-10", "10:00", "2026-03-10", "")).toBeNull();
  });
});
