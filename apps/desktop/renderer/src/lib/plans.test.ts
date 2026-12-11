import { describe, expect, it } from "vitest";
import type { PlanItem } from "@shared/contracts";
import { addDaysKey, currentItemId, dayItems, periodLabel, periodProblem, weekDayKeys, weekLabel, weekLog, weekStartKey } from "./plans";

let seq = 0;
const item = (patch: Partial<PlanItem>): PlanItem => ({
  id: `p${++seq}`, scope: "day", date: "2026-12-10", text: "x", done: false, startTime: "", endTime: "", position: seq, createdAtUtc: "", updatedAtUtc: "", doneAtUtc: null, ...patch
});

describe("plans", () => {
  it("runs weeks from Monday to Sunday", () => {
    expect(weekStartKey("2026-12-10")).toBe("2026-12-07");
    expect(weekStartKey("2026-12-07")).toBe("2026-12-07");
    expect(weekStartKey("2026-12-13")).toBe("2026-12-07");
    expect(weekStartKey("2027-01-01")).toBe("2026-12-28");
    expect(weekDayKeys("2026-12-28")).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(addDaysKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(weekLabel("2026-12-07")).toBe("Dec 7 – 13, 2026");
    expect(weekLabel("2026-12-28")).toBe("Dec 28 – Jan 3, 2027");
  });

  it("orders a day by start time, then untimed items as added", () => {
    const items = [
      item({ text: "later untimed", position: 9 }),
      item({ text: "afternoon", startTime: "14:00", endTime: "15:00" }),
      item({ text: "untimed", position: 2 }),
      item({ text: "morning", startTime: "09:00", endTime: "10:30" }),
      item({ text: "other day", date: "2026-12-11", startTime: "08:00" }),
      item({ text: "goal", scope: "week", date: "2026-12-07" })
    ];
    expect(dayItems(items, "2026-12-10").map((entry) => entry.text)).toEqual(["morning", "afternoon", "untimed", "later untimed"]);
  });

  it("labels and checks time periods", () => {
    expect(periodLabel({ startTime: "09:00", endTime: "10:30" })).toBe("9:00 AM – 10:30 AM");
    expect(periodLabel({ startTime: "13:15", endTime: "" })).toBe("1:15 PM");
    expect(periodLabel({ startTime: "", endTime: "" })).toBe("");
    expect(periodProblem("", "")).toBe("");
    expect(periodProblem("09:00", "")).toBe("");
    expect(periodProblem("09:00", "10:00")).toBe("");
    expect(periodProblem("", "10:00")).toBe("start");
    expect(periodProblem("10:00", "10:00")).toBe("end");
    expect(periodProblem("10:00", "09:00")).toBe("end");
  });

  it("finds the open item whose period holds the current time", () => {
    const items = [item({ id: "a", startTime: "09:00", endTime: "10:00", done: true }), item({ id: "b", startTime: "09:30", endTime: "11:00" }), item({ id: "c", startTime: "11:00" })];
    expect(currentItemId(items, "09:45")).toBe("b");
    expect(currentItemId(items, "11:00")).toBeNull();
    expect(currentItemId(items, "08:00")).toBeNull();
  });

  it("builds the log by week, newest first", () => {
    const log = weekLog([
      item({ scope: "week", date: "2026-11-30", done: true }),
      item({ date: "2026-12-02", done: true }),
      item({ date: "2026-12-02" }),
      item({ scope: "week", date: "2026-12-07" }),
      item({ date: "2026-12-13", done: true })
    ]);
    expect(log.map((week) => week.week)).toEqual(["2026-12-07", "2026-11-30"]);
    expect(log[0]).toMatchObject({ done: 1, total: 2 });
    expect(log[0].days[6]).toEqual({ date: "2026-12-13", done: 1, total: 1 });
    expect(log[1]).toMatchObject({ done: 2, total: 3 });
    expect(log[1].days[2]).toEqual({ date: "2026-12-02", done: 1, total: 2 });
  });
});
