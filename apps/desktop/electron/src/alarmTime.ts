/** When alarms ring. Pure date arithmetic, shared by the main process and the pages. */

export const ALARM_SOUNDS = ["chime", "bells", "marimba", "digital", "beacon"] as const;
export type AlarmSound = (typeof ALARM_SOUNDS)[number];

export type Alarm = {
  id: string;
  /** HH:mm on the clock of `zone`. */
  time: string;
  label: string;
  /** 0 (Sunday) to 6. None: it rings once. */
  days: number[];
  /** The day an alarm that rings once is for (yyyy-MM-dd). Empty: the next time the clock shows its time. */
  date: string;
  /** Empty: the time zone of this computer. */
  zone: string;
  enabled: boolean;
  sound: AlarmSound;
  /** 5 to 100. */
  volume: number;
  /** Starts quietly and gets louder. */
  gradual: boolean;
  /** 0: no snooze. */
  snoozeMinutes: number;
  /** The one day a repeating alarm stays quiet. */
  skipDate: string;
  /** The next ring is the first one after this moment. */
  fromMs: number;
  /** A snoozed alarm rings again at this moment; 0 when it is not snoozed. */
  snoozeUntilMs: number;
};

/** An alarm as the pages see it: `nextMs` is when it rings next, or null. */
export type AlarmView = Alarm & { nextMs: number | null };
/** What the ringing window shows. `at` is when the alarm was due. */
export type RingingAlarm = { alarm: Alarm; at: number; missed: boolean };

const MINUTE = 60_000;
const DAY = 86_400_000;

const formats = new Map<string, Intl.DateTimeFormat>();
function formatFor(zone: string) {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { ...(zone ? { timeZone: zone } : {}), hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    // The zone of the computer can change while the app runs, so its format is made anew each time.
    if (zone) formats.set(zone, format);
  }
  return format;
}

export function isZone(zone: string) {
  try {
    formatFor(zone);
    return true;
  } catch {
    return false;
  }
}

/** What the clock of a zone shows at a moment, as if it were UTC. */
function wallAsUtc(ms: number, zone: string) {
  const part: Record<string, number> = {};
  for (const { type, value } of formatFor(zone).formatToParts(ms)) if (type !== "literal") part[type] = Number(value);
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
}

/** Minutes a zone is ahead of UTC at a moment. */
export function zoneOffset(ms: number, zone: string) {
  return Math.round((wallAsUtc(ms, zone) - Math.floor(ms / 1000) * 1000) / MINUTE);
}

/** The day (yyyy-MM-dd), time (HH:mm) and weekday the clock of a zone shows at a moment. */
export function wallClock(ms: number, zone: string) {
  const date = new Date(wallAsUtc(ms, zone));
  const iso = date.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16), weekday: date.getUTCDay() };
}

/** The moment the clock of a zone shows this day and time. A time skipped by summer time counts as the one after the gap. */
export function momentOf(date: string, time: string, zone: string) {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const first = wall - zoneOffset(wall, zone) * MINUTE;
  const second = wall - zoneOffset(first, zone) * MINUTE;
  if (wallAsUtc(second, zone) === wall) return second;
  if (wallAsUtc(first, zone) === wall) return first;
  return Math.max(first, second);
}

export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

type Timing = Pick<Alarm, "time" | "days" | "date" | "zone" | "skipDate">;

/** The first ring after a moment, or null when there is none: a day that is over, or a zone that does not exist. */
export function nextRing(alarm: Timing, afterMs: number): number | null {
  if (!isZone(alarm.zone)) return null;
  if (!alarm.days.length && alarm.date) {
    const at = momentOf(alarm.date, alarm.time, alarm.zone);
    return at > afterMs ? at : null;
  }
  const today = wallClock(afterMs, alarm.zone).date;
  // Eight days ahead, and one week more when the only day of the week is skipped.
  for (let ahead = 0; ahead <= 15; ahead += 1) {
    const date = addDays(today, ahead);
    if (alarm.days.length && (!alarm.days.includes(new Date(`${date}T00:00:00Z`).getUTCDay()) || date === alarm.skipDate)) continue;
    const at = momentOf(date, alarm.time, alarm.zone);
    if (at > afterMs) return at;
  }
  return null;
}

/** When an alarm rings next, counting a snooze; null when it is off or has nothing left to ring for. */
export function dueAt(alarm: Alarm): number | null {
  if (alarm.snoozeUntilMs) return alarm.snoozeUntilMs;
  return alarm.enabled ? nextRing(alarm, alarm.fromMs) : null;
}

/** "in 7 h 12 min", rounded up so that an alarm set for the next minute is not "in 0 min". */
export function untilText(ms: number) {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days) return `in ${days} day${days === 1 ? "" : "s"}${hours ? ` ${hours} h` : ""}`;
  if (hours) return `in ${hours} h${rest ? ` ${rest} min` : ""}`;
  return `in ${rest} min`;
}
