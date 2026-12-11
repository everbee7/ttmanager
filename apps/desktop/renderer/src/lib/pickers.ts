import { addDays, format, startOfMonth, startOfWeek } from "date-fns";

/** "09:30" from what someone types: 9, 9am, 930, 9:30 pm, 21:15, 2115. Null when it is not a time. */
export function parseTimeText(text: string): string | null {
  const match = /^(\d{1,2})[:.]?(\d{2})?([ap])?m?$/i.exec(text.trim().replace(/\s+/g, ""));
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  const half = match[3]?.toLowerCase();
  if (minutes > 59) return null;
  if (half) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (half === "p" ? 12 : 0);
  } else if (hours > 23) {
    return null;
  }
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** Minutes after midnight for "HH:mm"; null if it is not one. */
export function minutesOf(time: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const total = Number(match[1]) * 60 + Number(match[2]);
  return Number(match[1]) < 24 && Number(match[2]) < 60 ? total : null;
}

export function timeOfMinutes(total: number) {
  const wrapped = ((Math.round(total) % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
}

/** "9:30 AM" for "09:30". Empty for anything else. */
export function timeLabel(time: string) {
  const total = minutesOf(time);
  if (total === null) return "";
  const hours = Math.floor(total / 60);
  return `${hours % 12 || 12}:${String(total % 60).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
}

/** The times offered in the list: the whole day in steps, or the rest of the day after `after`. */
export function timeOptions(step: number, after?: string | null) {
  const start = after ? minutesOf(after) : null;
  const options: string[] = [];
  if (start === null) {
    for (let minute = 0; minute < 1440; minute += step) options.push(timeOfMinutes(minute));
    return options;
  }
  for (let minute = start + step; minute < 1440; minute += step) options.push(timeOfMinutes(minute));
  return options;
}

/** The six weeks shown for a month, as yyyy-MM-dd keys, starting on Sunday. */
export function monthGrid(month: Date) {
  const first = startOfWeek(startOfMonth(month));
  return Array.from({ length: 42 }, (_, index) => format(addDays(first, index), "yyyy-MM-dd"));
}

/** A local date at noon for a yyyy-MM-dd key, or null. Noon keeps it clear of daylight-saving edges. */
export function dateOfKey(key: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const date = new Date(`${key}T12:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}
