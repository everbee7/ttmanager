import { describe, expect, it } from "vitest";
import { bestTime, clockText, dayName, differenceText, findPlaces, firstClocks, hourKind, offsetText, parsePlaceQuery, shortZone } from "./worldClock";

const clock = (zone: string, label = zone) => ({ id: zone, zone, label });
const at = (iso: string) => Date.parse(iso);

describe("world clock", () => {
  it("finds places by city, short name, country and zone", () => {
    expect(findPlaces("tok")[0].name).toBe("Tokyo");
    expect(findPlaces("JST")[0].zone).toBe("Asia/Tokyo");
    expect(findPlaces("est")[0].name).toBe("Eastern Time");
    expect(findPlaces("são")[0].name).toBe("Sao Paulo");
    expect(findPlaces("ukraine").map((place) => place.name)).toContain("Kyiv");
    expect(findPlaces("europe/par")[0].name).toBe("Paris");
    expect(findPlaces("zzzz")).toEqual([]);
  });

  it("starts with this computer and has no zone twice", () => {
    const list = firstClocks("Asia/Tokyo");
    expect(list[0].zone).toBe("Asia/Tokyo");
    expect(new Set(list.map((item) => item.zone)).size).toBe(list.length);
    expect(firstClocks("Asia/Karachi")[0].label).toBe("Karachi");
    expect(firstClocks("Asia/Karachi")).toHaveLength(8);
  });

  it("names zones for winter and summer", () => {
    expect(shortZone("Europe/London", at("2026-01-10T12:00:00Z"))).toBe("GMT");
    expect(shortZone("Europe/London", at("2026-07-10T12:00:00Z"))).toBe("BST");
    expect(shortZone("Australia/Sydney", at("2026-01-10T12:00:00Z"))).toBe("AEDT");
    expect(shortZone("America/New_York", at("2026-07-10T12:00:00Z"))).toBe("EDT");
  });

  it("writes offsets and differences", () => {
    expect([offsetText(540), offsetText(-300), offsetText(330), offsetText(0)]).toEqual(["UTC+9", "UTC−5", "UTC+5:30", "UTC"]);
    expect([differenceText(-540), differenceText(30), differenceText(0), differenceText(345)]).toEqual(["9 h behind", "30 min ahead", "same time", "5 h 45 min ahead"]);
  });

  it("tells working hours from the rest, and weekends from weekdays", () => {
    expect(hourKind(at("2026-12-24T01:00:00Z"), "Asia/Tokyo")).toBe("work");
    expect(hourKind(at("2026-12-24T10:00:00Z"), "Asia/Tokyo")).toBe("day");
    expect(hourKind(at("2026-12-23T17:00:00Z"), "Asia/Tokyo")).toBe("night");
    expect(hourKind(at("2026-12-26T03:00:00Z"), "Asia/Tokyo")).toBe("day");
  });

  it("finds the hour that suits most places", () => {
    const list = ["Asia/Tokyo", "Asia/Singapore", "Europe/London", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles"].map((zone) => clock(zone));
    const best = bestTime(list, at("2026-12-23T18:14:00Z"))!;
    expect(best.works).toBe(4);
    expect(new Date(best.from).toISOString()).toBe("2026-12-23T18:30:00.000Z");
    const later = bestTime(list, at("2026-12-23T22:30:00Z"))!;
    expect(later.works).toBe(4);
    expect(later.outside).toContain("Asia/Tokyo");
    const two = bestTime([clock("Europe/Paris"), clock("Europe/London")], at("2026-12-26T00:00:00Z"))!;
    expect(new Date(two.from).toISOString()).toBe("2026-12-28T09:00:00.000Z");
    expect(bestTime([clock("UTC")], 0)).toBeNull();
  });

  it("writes the time in both styles", () => {
    expect(clockText(at("2026-12-23T18:14:00Z"), "Asia/Tokyo", false)).toEqual({ clock: "3:14", half: "AM" });
    expect(clockText(at("2026-12-23T18:14:00Z"), "Asia/Tokyo", true)).toEqual({ clock: "03:14", half: "" });
    expect(clockText(at("2026-12-23T00:05:00Z"), "UTC", false)).toEqual({ clock: "12:05", half: "AM" });
  });
});

describe("what is typed into the search", () => {
  it("tells a time from a place, and takes both at once", () => {
    expect(parsePlaceQuery("3pm")).toEqual({ time: "15:00", place: "" });
    expect(parsePlaceQuery("9:30 in Tokyo")).toEqual({ time: "09:30", place: "Tokyo" });
    expect(parsePlaceQuery("3 paris")).toEqual({ time: "03:00", place: "paris" });
    expect(parsePlaceQuery("3 pm tokyo")).toEqual({ time: "15:00", place: "tokyo" });
    expect(parsePlaceQuery("paris")).toBeNull();
    expect(parsePlaceQuery("99")).toBeNull();
  });

  it("names days near today", () => {
    expect(["2026-12-23", "2026-12-24", "2026-12-22", "2026-12-31"].map((day) => dayName(day, "2026-12-23"))).toEqual(["Today", "Tomorrow", "Yesterday", "Thu, Dec 31"]);
  });
});
