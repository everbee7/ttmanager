import { describe, expect, it } from "vitest";
import { dayOf, NetHistory } from "../../../electron/src/netHistory";

const noon = new Date(2026, 4, 10, 12).getTime();
const GAP = 60_000;

describe("the history of the connection", () => {
  it("adds up time online and offline, and counts drops", () => {
    const history = new NetHistory();
    history.add(noon, 20, GAP);
    history.add(noon + 5000, 40, GAP);
    history.add(noon + 10_000, null, GAP);
    history.add(noon + 13_000, null, GAP);
    history.add(noon + 20_000, 30, GAP);
    expect(history.today(noon)).toEqual({ day: "2026-05-10", upMs: 10_000, downMs: 10_000, drops: 1, sum: 90, count: 3, max: 40 });
    expect(history.outages).toEqual([{ from: noon + 10_000, to: noon + 20_000 }]);
  });

  it("does not count the time nobody looked", () => {
    const history = new NetHistory();
    history.add(noon, null, GAP);
    history.add(noon + 3000, null, GAP);
    history.add(noon + 3_600_000, 25, GAP);
    expect(history.today(noon)).toMatchObject({ upMs: 0, downMs: 3000, drops: 1 });
    expect(history.outages).toEqual([{ from: noon, to: noon + 3000 }]);
  });

  it("splits a night between its two days", () => {
    const history = new NetHistory();
    const midnight = new Date(2026, 4, 11).getTime();
    history.add(midnight - 4000, 10, GAP);
    history.add(midnight + 1000, 10, GAP);
    expect(history.days.map((day) => [day.day, day.upMs])).toEqual([["2026-05-10", 4000], ["2026-05-11", 1000]]);
    expect(dayOf(midnight)).toBe("2026-05-11");
  });

  it("goes on after a restart, and closes what was open", () => {
    const history = new NetHistory();
    history.add(noon, 10, GAP);
    history.add(noon + 5000, null, GAP);
    history.add(noon + 9000, null, GAP);
    const next = new NetHistory(JSON.parse(JSON.stringify(history.saved())));
    expect(next.outages).toEqual([{ from: noon + 5000, to: noon + 9000 }]);
    expect(next.today(noon)).toMatchObject({ upMs: 5000, downMs: 4000, drops: 1 });
    expect(new NetHistory({ days: [{ day: "x" }] as never, outages: "?" as never }).days).toEqual([]);
  });

  it("calls slow what is slow for this connection", () => {
    const history = new NetHistory();
    expect(history.slow()).toBe(300);
    for (let i = 0; i < 9; i++) history.add(noon + i * 5000, i === 4 ? 2000 : 320, GAP);
    expect(history.slow()).toBe(640);
  });

  it("keeps an hour of checks", () => {
    const history = new NetHistory();
    for (let i = 0; i <= 800; i++) history.add(noon + i * 5000, 10, GAP);
    expect(history.samples).toHaveLength(721);
  });
});
