import { describe, expect, it } from "vitest";
import { hourIn, moonAge, moonPath, skyAt } from "./sky";

describe("sky", () => {
  it("has the sun by day and the moon by night", () => {
    expect(skyAt(12).body).toBe("sun");
    expect(skyAt(6).body).toBe("sun");
    expect(skyAt(20).body).toBe("moon");
    expect(skyAt(2).body).toBe("moon");
  });
  it("rises, stands highest halfway and sets", () => {
    expect(skyAt(6).height).toBe(0);
    expect(skyAt(13).height).toBe(1);
    expect(skyAt(1).height).toBeCloseTo(1);
    expect(skyAt(19.9).way).toBeGreaterThan(0.98);
  });
  it("stays dark at every hour, and never jumps", () => {
    const light = (hour: number) => Number(/ ([\d.]+)%\)$/.exec(skyAt(hour).css["--sky-base"])![1]);
    for (let hour = 0; hour < 24; hour += 0.25) {
      expect(light(hour)).toBeLessThanOrEqual(12);
      expect(Math.abs(light(hour) - light(hour + 0.25))).toBeLessThan(1);
    }
  });
  it("shows stars only when it is dark", () => {
    expect(skyAt(0).stars).toBe(1);
    expect(skyAt(12).stars).toBe(0);
  });
  it("reads the hour in a time zone", () => {
    const at = Date.UTC(2026, 11, 23, 19, 30);
    expect(hourIn(at, "America/Denver")).toBe(12.5);
    expect(hourIn(at, "Asia/Tokyo")).toBe(4.5);
  });
  it("knows the age of the moon", () => {
    // Full moon on 24 December 2026, 01:28 UTC; new moon on 9 December 2026, 00:52 UTC.
    expect(Math.abs(moonAge(Date.UTC(2026, 11, 24, 1, 28)) - 0.5)).toBeLessThan(0.03);
    const fresh = moonAge(Date.UTC(2026, 11, 9, 0, 52));
    expect(Math.min(fresh, 1 - fresh)).toBeLessThan(0.03);
  });
  it("draws the lit side: right while it grows, left while it shrinks", () => {
    expect(moonPath(0.25)).toMatch(/^M0 -10A10 10 0 0 1 0 10/);
    expect(moonPath(0.75)).toMatch(/^M0 -10A10 10 0 0 0 0 10/);
    // Crescent: the inner edge comes back on the lit side. Nearly full: around the other side.
    expect(moonPath(0.1)).toContain("0 0 0 0 -10Z");
    expect(moonPath(0.4)).toContain("0 0 1 0 -10Z");
  });
});
