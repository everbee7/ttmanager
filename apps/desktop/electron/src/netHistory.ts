/** What happened to the connection: every check of the last hour, each time it dropped, and a line for each day. */
export type NetSample = { at: number; /** Milliseconds, or null when there was no answer. */ ms: number | null };
export type NetOutage = { from: number; /** Null while it lasts. */ to: number | null };
export type NetDay = { day: string; upMs: number; downMs: number; drops: number; sum: number; count: number; max: number };
export type NetSaved = { days: NetDay[]; outages: NetOutage[]; lastAt: number };

const KEEP_SAMPLES_MS = 60 * 60_000;
const KEEP_DAYS = 90;
const KEEP_OUTAGES = 500;

export function dayOf(at: number) {
  const date = new Date(at);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}
function nextMidnight(at: number) {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
}

export class NetHistory {
  samples: NetSample[] = [];
  days: NetDay[] = [];
  outages: NetOutage[] = [];
  private last: NetSample | null = null;

  constructor(saved?: Partial<NetSaved> | null) {
    const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);
    for (const day of Array.isArray(saved?.days) ? saved.days : []) {
      if (typeof day?.day === "string" && /^\d{4}-\d\d-\d\d$/.test(day.day)) this.days.push({ day: day.day, upMs: number(day.upMs), downMs: number(day.downMs), drops: number(day.drops), sum: number(day.sum), count: number(day.count), max: number(day.max) });
    }
    for (const outage of Array.isArray(saved?.outages) ? saved.outages : []) {
      // One that was going on when the app closed ends where the app stopped looking.
      if (number(outage?.from)) this.outages.push({ from: outage.from, to: number(outage.to) || Math.max(outage.from, number(saved?.lastAt)) });
    }
  }

  saved(): NetSaved {
    return { days: this.days, outages: this.outages, lastAt: this.last?.at ?? 0 };
  }

  /** Adds a check. After a gap longer than `gapMs` (sleep, switched off) the time in between counts for nothing. */
  add(at: number, ms: number | null, gapMs: number) {
    if (this.last && (at - this.last.at > gapMs || at < this.last.at)) this.pause();
    if (this.last) this.spend(this.last.at, at, this.last.ms !== null);
    const open = this.outages.at(-1);
    if (ms === null && (!open || open.to !== null)) {
      this.outages.push({ from: at, to: null });
      this.outages.splice(0, this.outages.length - KEEP_OUTAGES);
      this.day(at).drops++;
    }
    if (ms !== null) {
      if (open && open.to === null) open.to = at;
      const day = this.day(at);
      day.sum += ms;
      day.count++;
      day.max = Math.max(day.max, ms);
    }
    this.last = { at, ms };
    this.samples.push(this.last);
    const old = this.samples.findIndex((sample) => sample.at >= at - KEEP_SAMPLES_MS);
    if (old > 0) this.samples.splice(0, old);
  }

  /** From where on an answer is slow: clearly slower than what is usual on this connection. */
  slow() {
    const answers = this.samples.flatMap((sample) => (sample.ms === null ? [] : [sample.ms])).sort((a, b) => a - b);
    return Math.max(300, 2 * (answers[Math.floor(answers.length / 2)] ?? 0));
  }

  /** Nobody looks from here on. */
  pause() {
    const open = this.outages.at(-1);
    if (open && open.to === null) open.to = Math.max(open.from, this.last?.at ?? open.from);
    this.last = null;
  }

  today(at: number): NetDay {
    return this.days.find((day) => day.day === dayOf(at)) ?? { day: dayOf(at), upMs: 0, downMs: 0, drops: 0, sum: 0, count: 0, max: 0 };
  }

  clear() {
    this.samples = [];
    this.days = [];
    this.outages = [];
    this.last = null;
  }

  private spend(from: number, to: number, up: boolean) {
    while (from < to) {
      const end = Math.min(to, nextMidnight(from));
      this.day(from)[up ? "upMs" : "downMs"] += end - from;
      from = end;
    }
  }

  private day(at: number) {
    const name = dayOf(at);
    let day = this.days.find((item) => item.day === name);
    if (!day) {
      day = { ...this.today(at) };
      this.days.push(day);
      this.days.sort((a, b) => a.day.localeCompare(b.day));
      this.days.splice(0, this.days.length - KEEP_DAYS);
    }
    return day;
  }
}
