import { describe, expect, it } from "vitest";
import { dueAt, momentOf, nextRing, untilText, wallClock, type Alarm } from "../../../electron/src/alarmTime";

const at = (iso: string) => Date.parse(iso);
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString().slice(0, 16));
const alarm = (over: Partial<Alarm>): Alarm => ({ id: "a", time: "07:30", label: "", days: [], date: "", zone: "UTC", enabled: true, sound: "chime", volume: 70, gradual: true, snoozeMinutes: 10, skipDate: "", fromMs: at("2026-12-23T12:00:00Z"), snoozeUntilMs: 0, ...over });

describe("alarm times", () => {
  it("rings once at the next time the clock shows it", () => {
    expect(iso(dueAt(alarm({})))).toBe("2026-12-24T07:30");
    expect(iso(dueAt(alarm({ time: "12:01" })))).toBe("2026-12-23T12:01");
    // The very minute it is counted from does not count again.
    expect(iso(dueAt(alarm({ time: "12:00" })))).toBe("2026-12-24T12:00");
  });

  it("keeps to a chosen day, and is done after it", () => {
    expect(iso(dueAt(alarm({ date: "2026-12-31" })))).toBe("2026-12-31T07:30");
    expect(dueAt(alarm({ date: "2026-12-20" }))).toBeNull();
  });

  it("repeats on the days of the week", () => {
    // The 23rd of December 2026 is a Wednesday.
    expect(iso(dueAt(alarm({ days: [1, 2, 3, 4, 5] })))).toBe("2026-12-24T07:30");
    expect(iso(dueAt(alarm({ days: [6] })))).toBe("2026-12-26T07:30");
    expect(iso(dueAt(alarm({ days: [3] })))).toBe("2026-12-30T07:30");
  });

  it("leaves out a skipped day, also when it is the only one of the week", () => {
    expect(iso(dueAt(alarm({ days: [4, 5], skipDate: "2026-12-24" })))).toBe("2026-12-25T07:30");
    expect(iso(dueAt(alarm({ days: [4], skipDate: "2026-12-24" })))).toBe("2026-12-31T07:30");
  });

  it("follows the clock of its zone", () => {
    expect(iso(dueAt(alarm({ zone: "Asia/Tokyo", time: "09:00" })))).toBe("2026-12-24T00:00");
    // Thursday in Tokyo starts on Wednesday in UTC.
    expect(iso(dueAt(alarm({ zone: "Asia/Tokyo", time: "01:00", days: [4] })))).toBe("2026-12-23T16:00");
    expect(nextRing(alarm({ zone: "Nowhere/Land" }), 0)).toBeNull();
  });

  it("keeps its time on the clock through summer time", () => {
    const daily = alarm({ zone: "America/New_York", time: "07:00", days: [0, 1, 2, 3, 4, 5, 6] });
    expect(iso(nextRing(daily, at("2026-03-07T13:00:00Z")))).toBe("2026-03-08T11:00");
    // 02:30 does not exist that night: it rings right after the gap.
    expect(iso(momentOf("2026-03-08", "02:30", "America/New_York"))).toBe("2026-03-08T07:30");
    expect(wallClock(at("2026-03-08T07:30:00Z"), "America/New_York").time).toBe("03:30");
  });

  it("rings a snoozed alarm when the snooze ends, even one that rings once", () => {
    const until = at("2026-12-23T12:10:00Z");
    expect(dueAt(alarm({ enabled: false, snoozeUntilMs: until }))).toBe(until);
    expect(dueAt(alarm({ enabled: false }))).toBeNull();
  });

  it("says how long it takes", () => {
    expect(untilText(20_000)).toBe("in 1 min");
    expect(untilText(7 * 3_600_000 + 12 * 60_000)).toBe("in 7 h 12 min");
    expect(untilText(3_600_000)).toBe("in 1 h");
    expect(untilText(26 * 3_600_000)).toBe("in 1 day 2 h");
  });
});
