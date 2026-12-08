import { describe, expect, it } from "vitest";
import { dateOfKey, minutesOf, monthGrid, parseTimeText, timeLabel, timeOfMinutes, timeOptions } from "./pickers";

describe("parseTimeText", () => {
  it("reads the ways people type a time", () => {
    expect(parseTimeText("9")).toBe("09:00");
    expect(parseTimeText("9am")).toBe("09:00");
    expect(parseTimeText("9 PM")).toBe("21:00");
    expect(parseTimeText("930")).toBe("09:30");
    expect(parseTimeText("9:30 pm")).toBe("21:30");
    expect(parseTimeText("21:15")).toBe("21:15");
    expect(parseTimeText("2115")).toBe("21:15");
    expect(parseTimeText("115p")).toBe("13:15");
    expect(parseTimeText("9.05")).toBe("09:05");
  });
  it("handles noon and midnight", () => {
    expect(parseTimeText("12am")).toBe("00:00");
    expect(parseTimeText("12pm")).toBe("12:00");
    expect(parseTimeText("12:30 a")).toBe("00:30");
    expect(parseTimeText("0")).toBe("00:00");
  });
  it("refuses what is not a time", () => {
    for (const text of ["", "abc", "25", "9:75", "13pm", "0am", "12345", "9::30"]) expect(parseTimeText(text)).toBeNull();
  });
});

describe("time helpers", () => {
  it("labels times in 12-hour form", () => {
    expect(timeLabel("00:00")).toBe("12:00 AM");
    expect(timeLabel("09:05")).toBe("9:05 AM");
    expect(timeLabel("12:00")).toBe("12:00 PM");
    expect(timeLabel("23:45")).toBe("11:45 PM");
    expect(timeLabel("")).toBe("");
  });
  it("converts minutes both ways and wraps past midnight", () => {
    expect(minutesOf("01:30")).toBe(90);
    expect(minutesOf("24:00")).toBeNull();
    expect(timeOfMinutes(90)).toBe("01:30");
    expect(timeOfMinutes(1440 + 15)).toBe("00:15");
    expect(timeOfMinutes(-15)).toBe("23:45");
  });
  it("offers the whole day, or the rest of it after a start", () => {
    expect(timeOptions(15)).toHaveLength(96);
    expect(timeOptions(30)[1]).toBe("00:30");
    expect(timeOptions(15, "23:00")).toEqual(["23:15", "23:30", "23:45"]);
    expect(timeOptions(15, "09:10")[0]).toBe("09:25");
  });
});

describe("dates", () => {
  it("lays a month out as six weeks from Sunday", () => {
    const grid = monthGrid(new Date("2026-12-08T12:00"));
    expect(grid).toHaveLength(42);
    expect(grid[0]).toBe("2026-11-29");
    expect(grid[2]).toBe("2026-12-01");
    expect(grid[41]).toBe("2027-01-09");
  });
  it("reads a date key, and only a date key", () => {
    expect(dateOfKey("2026-12-08")?.getDate()).toBe(8);
    expect(dateOfKey("")).toBeNull();
    expect(dateOfKey("2026-13-40")).toBeNull();
    expect(dateOfKey("12/08/2026")).toBeNull();
  });
});
