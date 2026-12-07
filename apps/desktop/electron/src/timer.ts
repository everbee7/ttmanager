export type TimerStatus = "idle" | "running" | "paused" | "finished";
export type TimerState = {
  status: TimerStatus;
  label: string;
  durationMs: number;
  /** Remaining time at `updatedAtMs`; while running, subtract the time since then. */
  remainingMs: number;
  endsAtMs: number | null;
  updatedAtMs: number;
};

const MAX_DURATION_MS = 24 * 60 * 60_000;

/** A single countdown timer that keeps running while the window is hidden. */
export class CountdownTimer {
  private state: TimerState = { status: "idle", label: "", durationMs: 0, remainingMs: 0, endsAtMs: null, updatedAtMs: Date.now() };
  private handle: NodeJS.Timeout | null = null;

  constructor(private onFinish: (state: TimerState) => void, private onChange: (state: TimerState) => void) {}

  get() {
    return this.snapshot();
  }

  start(durationMs: number, label: string) {
    const duration = Math.round(durationMs);
    if (!Number.isFinite(duration) || duration < 1000 || duration > MAX_DURATION_MS) throw new Error("Timer must be between 1 second and 24 hours.");
    this.run(duration, duration, label.trim().slice(0, 80));
    return this.snapshot();
  }

  pause() {
    if (this.state.status !== "running" || this.state.endsAtMs === null) return this.snapshot();
    this.clear();
    const now = Date.now();
    this.state = { ...this.state, status: "paused", remainingMs: Math.max(0, this.state.endsAtMs - now), endsAtMs: null, updatedAtMs: now };
    this.onChange(this.snapshot());
    return this.snapshot();
  }

  resume() {
    if (this.state.status !== "paused") return this.snapshot();
    this.run(this.state.durationMs, this.state.remainingMs, this.state.label);
    return this.snapshot();
  }

  /** Add (or with a negative value, remove) time. Restarts a finished timer. */
  add(ms: number) {
    if (this.state.status === "finished" || this.state.status === "idle") {
      if (ms > 0) this.run(ms, ms, this.state.label);
      return this.snapshot();
    }
    const now = Date.now();
    const remaining = Math.max(1000, this.remaining(now) + ms);
    const duration = Math.min(MAX_DURATION_MS, Math.max(remaining, this.state.durationMs + ms));
    if (this.state.status === "running") this.run(duration, remaining, this.state.label);
    else {
      this.state = { ...this.state, durationMs: duration, remainingMs: remaining, updatedAtMs: now };
      this.onChange(this.snapshot());
    }
    return this.snapshot();
  }

  reset() {
    this.clear();
    this.state = { status: "idle", label: this.state.label, durationMs: this.state.durationMs, remainingMs: this.state.durationMs, endsAtMs: null, updatedAtMs: Date.now() };
    this.onChange(this.snapshot());
    return this.snapshot();
  }

  private run(durationMs: number, remainingMs: number, label: string) {
    this.clear();
    const now = Date.now();
    this.state = { status: "running", label, durationMs, remainingMs, endsAtMs: now + remainingMs, updatedAtMs: now };
    this.schedule();
    this.onChange(this.snapshot());
  }

  // setTimeout can drift or be delayed by sleep, so re-check against the clock.
  private schedule() {
    if (this.state.endsAtMs === null) return;
    const wait = Math.min(Math.max(0, this.state.endsAtMs - Date.now()), 60_000);
    this.handle = setTimeout(() => {
      if (this.state.status !== "running" || this.state.endsAtMs === null) return;
      if (Date.now() >= this.state.endsAtMs) this.finish();
      else this.schedule();
    }, wait);
  }

  private finish() {
    this.clear();
    this.state = { ...this.state, status: "finished", remainingMs: 0, endsAtMs: null, updatedAtMs: Date.now() };
    const snapshot = this.snapshot();
    this.onChange(snapshot);
    this.onFinish(snapshot);
  }

  private remaining(now: number) {
    if (this.state.status === "running" && this.state.endsAtMs !== null) return Math.max(0, this.state.endsAtMs - now);
    return this.state.remainingMs;
  }

  private snapshot(): TimerState {
    const now = Date.now();
    return { ...this.state, remainingMs: this.remaining(now), updatedAtMs: now };
  }

  private clear() {
    if (this.handle) clearTimeout(this.handle);
    this.handle = null;
  }
}
