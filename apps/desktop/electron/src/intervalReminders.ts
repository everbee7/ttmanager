export type IntervalReminder = {
  id: string;
  title: string;
  message: string;
  intervalMinutes: number;
  /** Above `intervalMinutes`: each round waits a random time between the two. 0 or missing: fixed interval. */
  maxIntervalMinutes?: number;
  enabled: boolean;
  onlyWhenActive: boolean;
  activeStart: string;
  activeEnd: string;
  days: number[];
};

export type ReminderState = "counting" | "paused" | "snoozed" | "alert" | "off-hours" | "disabled" | "muted";
export type ReminderStatus = { id: string; state: ReminderState; remainingMs: number; intervalMs: number; /** Paused by hand, until resumed. */ held?: boolean };
export type PresenceSnapshot = {
  /** Locked, asleep, or no input for the break threshold: counts as a break. */
  onBreak: boolean;
  /** Alerts are globally muted (tray toggle, notifications off, quiet hours). */
  muted: boolean;
};

type Tracked = { elapsedMs: number; snoozeUntil: number; alertOpen: boolean; targetMs: number; held: boolean };

export const BREAK_RESET_MS = 5 * 60_000;
const MAX_TICK_DELTA_MS = 60_000;

/**
 * Recurring reminders such as "take a break every 20 minutes".
 * With `onlyWhenActive`, the countdown only runs while you are at the computer
 * and restarts after a real break (locked, asleep, or idle for 5+ minutes).
 * Otherwise it is a plain wall-clock interval.
 */
export class IntervalReminderScheduler {
  private reminders: IntervalReminder[] = [];
  private tracked = new Map<string, Tracked>();
  private lastTickMs = Date.now();

  constructor(private fire: (reminder: IntervalReminder) => void, private random: () => number = Math.random) {}

  setReminders(next: IntervalReminder[]) {
    this.reminders = next;
    const ids = new Set(next.map((reminder) => reminder.id));
    for (const id of [...this.tracked.keys()]) if (!ids.has(id)) this.tracked.delete(id);
  }

  tick(presence: PresenceSnapshot, now = Date.now()) {
    const delta = Math.min(Math.max(0, now - this.lastTickMs), MAX_TICK_DELTA_MS);
    this.lastTickMs = now;
    for (const reminder of this.reminders) {
      const state = this.state(reminder.id);
      if (!reminder.enabled || state.alertOpen) continue;
      // Paused by hand: the countdown keeps its place until it is resumed.
      if (state.held) continue;
      if (!isWithinSchedule(reminder, new Date(now))) {
        state.elapsedMs = 0;
        state.snoozeUntil = 0;
        state.targetMs = 0;
        continue;
      }
      if (presence.muted) continue;
      if (state.snoozeUntil) {
        if (now >= state.snoozeUntil) this.trigger(reminder);
        continue;
      }
      if (reminder.onlyWhenActive) {
        if (presence.onBreak) {
          state.elapsedMs = 0;
          continue;
        }
      }
      state.elapsedMs += delta;
      if (state.elapsedMs >= this.target(reminder, state)) this.trigger(reminder);
    }
  }

  /** The alert for this reminder was dismissed: start a fresh interval. */
  acknowledge(id: string) {
    const state = this.state(id);
    state.alertOpen = false;
    state.elapsedMs = 0;
    state.snoozeUntil = 0;
    state.targetMs = 0;
  }

  snooze(id: string, minutes: number, now = Date.now()) {
    const state = this.state(id);
    state.alertOpen = false;
    state.elapsedMs = 0;
    state.targetMs = 0;
    state.snoozeUntil = now + minutes * 60_000;
  }

  /** Pause one reminder where it is, or let it run again. */
  hold(id: string, held: boolean, now = Date.now()) {
    const state = this.state(id);
    if (state.held === held) return;
    // A snooze is a time on the clock: it is put off by as long as the pause lasts.
    if (state.snoozeUntil) state.snoozeUntil += held ? -now : now;
    state.held = held;
  }

  /** Show a reminder right away, e.g. from the "Test" button. */
  test(id: string) {
    const reminder = this.reminders.find((item) => item.id === id);
    if (reminder) this.trigger(reminder);
  }

  status(presence: PresenceSnapshot, now = Date.now()): ReminderStatus[] {
    return this.reminders.map((reminder) => {
      const state = this.state(reminder.id);
      const intervalMs = this.target(reminder, state);
      const base = { id: reminder.id, intervalMs };
      if (!reminder.enabled) return { ...base, state: "disabled", remainingMs: intervalMs };
      if (state.alertOpen) return { ...base, state: "alert", remainingMs: 0 };
      if (state.held) return { ...base, state: "paused", held: true, remainingMs: Math.max(0, state.snoozeUntil ? state.snoozeUntil : intervalMs - state.elapsedMs) };
      if (!isWithinSchedule(reminder, new Date(now))) return { ...base, state: "off-hours", remainingMs: intervalMs };
      if (presence.muted) return { ...base, state: "muted", remainingMs: Math.max(0, intervalMs - state.elapsedMs) };
      if (state.snoozeUntil) return { ...base, state: "snoozed", remainingMs: Math.max(0, state.snoozeUntil - now) };
      const paused = reminder.onlyWhenActive && presence.onBreak;
      return { ...base, state: paused ? "paused" : "counting", remainingMs: Math.max(0, intervalMs - state.elapsedMs) };
    });
  }

  /** How long this round waits. A random reminder draws a new time for every round. */
  private target(reminder: IntervalReminder, state: Tracked) {
    const minMs = reminder.intervalMinutes * 60_000;
    const maxMs = Math.max(minMs, (reminder.maxIntervalMinutes ?? 0) * 60_000);
    if (state.targetMs < minMs || state.targetMs > maxMs) {
      state.targetMs = maxMs > minMs ? minMs + Math.round((this.random() * (maxMs - minMs)) / 1000) * 1000 : minMs;
    }
    return state.targetMs;
  }

  private trigger(reminder: IntervalReminder) {
    const state = this.state(reminder.id);
    state.alertOpen = true;
    state.snoozeUntil = 0;
    this.fire(reminder);
  }

  private state(id: string) {
    let state = this.tracked.get(id);
    if (!state) {
      state = { elapsedMs: 0, snoozeUntil: 0, alertOpen: false, targetMs: 0, held: false };
      this.tracked.set(id, state);
    }
    return state;
  }
}

/** Days are 0 (Sunday) to 6; an empty list means every day. Empty times mean all day. */
export function isWithinSchedule(reminder: Pick<IntervalReminder, "days" | "activeStart" | "activeEnd">, now: Date) {
  if (reminder.days.length && !reminder.days.includes(now.getDay())) return false;
  const start = parseClock(reminder.activeStart);
  const end = parseClock(reminder.activeEnd);
  if (start === null || end === null || start === end) return true;
  const minutes = now.getHours() * 60 + now.getMinutes();
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

function parseClock(value: string) {
  const match = /^(\d{2}):(\d{2})$/.exec(value ?? "");
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}
