import { addDays, format } from "date-fns";
import type { PlanItem } from "@shared/contracts";
import { dateOfKey, minutesOf, timeLabel } from "./pickers";

const key = (date: Date) => format(date, "yyyy-MM-dd");

/** The yyyy-MM-dd key `days` after (or before) another. */
export function addDaysKey(dateKey: string, days: number) {
  return key(addDays(dateOfKey(dateKey) ?? new Date(), days));
}

/** The Monday of the week a date is in. Plan weeks run Monday to Sunday. */
export function weekStartKey(dateKey: string) {
  const date = dateOfKey(dateKey) ?? new Date();
  return key(addDays(date, -((date.getDay() + 6) % 7)));
}

export function weekDayKeys(weekKey: string) {
  return Array.from({ length: 7 }, (_, index) => addDaysKey(weekKey, index));
}

/** "Dec 7 – 13, 2026", or "Dec 28 – Jan 3, 2027" across a month end. */
export function weekLabel(weekKey: string) {
  const start = dateOfKey(weekKey) ?? new Date();
  const end = addDays(start, 6);
  const sameMonth = start.getMonth() === end.getMonth();
  return `${format(start, "MMM d")} – ${format(end, sameMonth ? "d, yyyy" : "MMM d, yyyy")}`;
}

export function weekGoals(items: PlanItem[], weekKey: string) {
  return items.filter((item) => item.scope === "week" && item.date === weekKey).sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
}

/** A day's plan in the order it is worked: timed items by start, then the rest as they were added. */
export function dayItems(items: PlanItem[], dateKey: string) {
  return items
    .filter((item) => item.scope === "day" && item.date === dateKey)
    .sort((a, b) => {
      const startA = minutesOf(a.startTime);
      const startB = minutesOf(b.startTime);
      if (startA !== null && startB !== null) return startA - startB || (minutesOf(a.endTime) ?? 1440) - (minutesOf(b.endTime) ?? 1440) || a.position - b.position;
      if (startA !== null) return -1;
      if (startB !== null) return 1;
      return a.position - b.position || a.id.localeCompare(b.id);
    });
}

export function progressOf(items: PlanItem[]) {
  return { done: items.filter((item) => item.done).length, total: items.length };
}

/** "9:00 AM – 10:30 AM", "9:00 AM" for a start alone, "" for no time period. */
export function periodLabel(item: Pick<PlanItem, "startTime" | "endTime">) {
  const start = timeLabel(item.startTime);
  const end = timeLabel(item.endTime);
  return start && end ? `${start} – ${end}` : start;
}

/** Why a time period cannot be saved, or "" when it can. */
export function periodProblem(startTime: string, endTime: string) {
  if (!startTime && !endTime) return "";
  if (!startTime) return "start";
  const start = minutesOf(startTime);
  const end = endTime ? minutesOf(endTime) : null;
  if (start === null) return "start";
  if (endTime && (end === null || end <= start)) return "end";
  return "";
}

/** The open item whose time period holds `time` (HH:mm), if any. */
export function currentItemId(items: PlanItem[], time: string) {
  const now = minutesOf(time);
  if (now === null) return null;
  const match = items.find((item) => {
    const start = minutesOf(item.startTime);
    const end = minutesOf(item.endTime);
    return !item.done && start !== null && end !== null && start <= now && now < end;
  });
  return match?.id ?? null;
}

export type WeekLog = { week: string; goals: PlanItem[]; days: { date: string; done: number; total: number }[]; done: number; total: number };

/** Every week that has a plan, newest first, with what was planned and what got done. */
export function weekLog(items: PlanItem[]): WeekLog[] {
  const weeks = [...new Set(items.map((item) => weekStartKey(item.date)))].sort().reverse();
  return weeks.map((week) => {
    const goals = weekGoals(items, week);
    const days = weekDayKeys(week).map((date) => ({ date, ...progressOf(items.filter((item) => item.scope === "day" && item.date === date)) }));
    return {
      week,
      goals,
      days,
      done: goals.filter((goal) => goal.done).length + days.reduce((sum, day) => sum + day.done, 0),
      total: goals.length + days.reduce((sum, day) => sum + day.total, 0)
    };
  });
}
