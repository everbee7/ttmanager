import { describe, expect, it } from "vitest";
import { ringFraction, shortLeft } from "./reminderRing";

describe("reminder ring", () => {
  it("fills as the wait goes by", () => {
    expect(ringFraction({ state: "counting", remainingMs: 60_000, intervalMs: 60_000 })).toBe(0);
    expect(ringFraction({ state: "counting", remainingMs: 15_000, intervalMs: 60_000 })).toBe(0.75);
    expect(ringFraction({ state: "paused", remainingMs: 30_000, intervalMs: 60_000 })).toBe(0.5);
  });

  it("is full when due and empty when the reminder is not running", () => {
    expect(ringFraction({ state: "alert", remainingMs: 0, intervalMs: 60_000 })).toBe(1);
    expect(ringFraction({ state: "off-hours", remainingMs: 10_000, intervalMs: 60_000 })).toBe(0);
    expect(ringFraction({ state: "disabled", remainingMs: 10_000, intervalMs: 60_000 })).toBe(0);
  });

  it("never leaves the ring, whatever the numbers", () => {
    expect(ringFraction({ state: "snoozed", remainingMs: 600_000, intervalMs: 60_000 })).toBe(0);
    expect(ringFraction({ state: "counting", remainingMs: -5, intervalMs: 60_000 })).toBe(1);
    expect(ringFraction({ state: "counting", remainingMs: 5, intervalMs: 0 })).toBe(0);
  });

  it("writes the time left in a few characters", () => {
    expect(shortLeft(2 * 3600_000 + 5)).toBe("2h");
    expect(shortLeft(12 * 60_000 + 30_000)).toBe("12m");
    expect(shortLeft(44_200)).toBe("45s");
    expect(shortLeft(-1)).toBe("0s");
  });
});
