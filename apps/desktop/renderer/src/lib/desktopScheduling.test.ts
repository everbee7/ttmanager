import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntervalReminderScheduler, isWithinSchedule, type IntervalReminder } from "../../../electron/src/intervalReminders";
import { CountdownTimer } from "../../../electron/src/timer";

const MIN = 60_000;
const reminder = (patch: Partial<IntervalReminder> = {}): IntervalReminder => ({
  id: "break", title: "Break", message: "", intervalMinutes: 20, enabled: true, onlyWhenActive: true, activeStart: "", activeEnd: "", days: [], ...patch
});
const present = { onBreak: false, muted: false };
const away = { onBreak: true, muted: false };

function run(scheduler: IntervalReminderScheduler, start: number, minutes: number, presence = present) {
  let now = start;
  for (let i = 0; i < minutes * 4; i++) {
    now += 15_000;
    scheduler.tick(presence, now);
  }
  return now;
}

describe("interval reminders", () => {
  it("fires after 20 minutes of active time, then waits for acknowledgement", () => {
    const fired: string[] = [];
    const scheduler = new IntervalReminderScheduler((item) => fired.push(item.id));
    scheduler.setReminders([reminder()]);
    let now = Date.UTC(2026, 10, 30, 10);
    scheduler.tick(present, now);
    now = run(scheduler, now, 19);
    expect(fired).toHaveLength(0);
    now = run(scheduler, now, 1);
    expect(fired).toEqual(["break"]);
    now = run(scheduler, now, 30);
    expect(fired).toHaveLength(1);
    scheduler.acknowledge("break");
    expect(scheduler.status(present, now)[0].state).toBe("counting");
  });

  it("restarts after a real break when counting active time only", () => {
    const fired: string[] = [];
    const scheduler = new IntervalReminderScheduler((item) => fired.push(item.id));
    scheduler.setReminders([reminder()]);
    let now = Date.UTC(2026, 10, 30, 10);
    scheduler.tick(present, now);
    now = run(scheduler, now, 15);
    now = run(scheduler, now, 6, away);
    expect(scheduler.status(away, now)[0].state).toBe("paused");
    now = run(scheduler, now, 15);
    expect(fired).toHaveLength(0);
    run(scheduler, now, 5);
    expect(fired).toHaveLength(1);
  });

  it("keeps counting while away when it's a plain clock interval, and supports snooze", () => {
    const fired: string[] = [];
    const scheduler = new IntervalReminderScheduler((item) => fired.push(item.id));
    scheduler.setReminders([reminder({ onlyWhenActive: false, intervalMinutes: 10 })]);
    let now = Date.UTC(2026, 10, 30, 10);
    scheduler.tick(away, now);
    now = run(scheduler, now, 10, away);
    expect(fired).toHaveLength(1);
    scheduler.snooze("break", 5, now);
    now = run(scheduler, now, 4, away);
    expect(fired).toHaveLength(1);
    run(scheduler, now, 1, away);
    expect(fired).toHaveLength(2);
  });

  it("waits a new random time between the two limits on every round", () => {
    const fired: number[] = [];
    const rolls = [0, 1, 0.5];
    let now = Date.UTC(2026, 10, 30, 10);
    let started = now;
    const scheduler = new IntervalReminderScheduler(() => fired.push((now - started) / MIN), () => rolls.shift() ?? 0);
    scheduler.setReminders([reminder({ onlyWhenActive: false, intervalMinutes: 10, maxIntervalMinutes: 20 })]);
    scheduler.tick(present, now);
    for (let round = 0; round < 3; round++) {
      started = now;
      for (let i = 0; i < 25 * 4 && fired.length === round; i++) {
        now += 15_000;
        scheduler.tick(present, now);
      }
      scheduler.acknowledge("break");
    }
    expect(fired).toEqual([10, 20, 15]);
  });

  it("stays quiet when muted or disabled", () => {
    const fired: string[] = [];
    const scheduler = new IntervalReminderScheduler((item) => fired.push(item.id));
    scheduler.setReminders([reminder({ intervalMinutes: 1 }), reminder({ id: "off", enabled: false, intervalMinutes: 1 })]);
    const now = Date.UTC(2026, 10, 30, 10);
    scheduler.tick(present, now);
    run(scheduler, now, 5, { onBreak: false, muted: true });
    expect(fired).toHaveLength(0);
  });

  it("respects days and active hours, including overnight windows", () => {
    const monday10 = new Date(2026, 10, 30, 10, 0);
    expect(isWithinSchedule({ days: [], activeStart: "", activeEnd: "" }, monday10)).toBe(true);
    expect(isWithinSchedule({ days: [1], activeStart: "09:00", activeEnd: "18:00" }, monday10)).toBe(true);
    expect(isWithinSchedule({ days: [2], activeStart: "", activeEnd: "" }, monday10)).toBe(false);
    expect(isWithinSchedule({ days: [], activeStart: "11:00", activeEnd: "18:00" }, monday10)).toBe(false);
    expect(isWithinSchedule({ days: [], activeStart: "22:00", activeEnd: "06:00" }, new Date(2026, 10, 30, 23, 30))).toBe(true);
    expect(isWithinSchedule({ days: [], activeStart: "22:00", activeEnd: "06:00" }, monday10)).toBe(false);
  });
});

describe("countdown timer", () => {
  beforeEach(() => vi.useFakeTimers({ now: Date.UTC(2026, 10, 30, 10) }));
  afterEach(() => vi.useRealTimers());

  it("counts down, pauses, resumes and finishes once", () => {
    const finished: number[] = [];
    const timer = new CountdownTimer((state) => finished.push(state.durationMs), () => undefined);
    timer.start(5 * MIN, "Tea");
    vi.advanceTimersByTime(2 * MIN);
    expect(timer.get().remainingMs).toBe(3 * MIN);
    timer.pause();
    vi.advanceTimersByTime(10 * MIN);
    expect(timer.get()).toMatchObject({ status: "paused", remainingMs: 3 * MIN });
    timer.resume();
    vi.advanceTimersByTime(3 * MIN);
    expect(timer.get().status).toBe("finished");
    expect(finished).toEqual([5 * MIN]);
  });

  it("adds time and rejects invalid durations", () => {
    const timer = new CountdownTimer(() => undefined, () => undefined);
    timer.start(MIN, "");
    timer.add(5 * MIN);
    expect(timer.get().remainingMs).toBe(6 * MIN);
    expect(() => timer.start(0, "")).toThrow();
    expect(() => timer.start(25 * 60 * MIN, "")).toThrow();
  });
});
