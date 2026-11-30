import { powerMonitor } from "electron";

export type ActivityRecord = { id: string; startUtc: string; endUtc: string };
export type WorklogSettings = { enabled: boolean; idleMinutes: number };
export type WorklogStatus = {
  enabled: boolean;
  state: "active" | "idle" | "locked" | "off";
  idleSeconds: number;
  sessionStartUtc: string | null;
  lastInputUtc: string | null;
};

type Session = { id: string; startMs: number; endMs: number; flushedEndMs: number };

const FLUSH_EVERY_MS = 60_000;

/**
 * Logs only active working time, similar to ManicTime but simpler:
 * - time while Windows is locked or asleep is never logged;
 * - once there is no keyboard/mouse input for `idleMinutes`, the session ends
 *   at the last input, so the idle stretch itself is not logged either.
 * A session's end is always the moment of the most recent input.
 */
export class ActivityTracker {
  private session: Session | null = null;
  private locked = false;
  private suspended = false;
  private lastTickMs = Date.now();
  private flushing: Promise<void> = Promise.resolve();

  constructor(
    private settings: () => WorklogSettings,
    private record: (session: ActivityRecord) => Promise<boolean>,
    private tickMs: number
  ) {}

  onLock() {
    this.locked = true;
    this.endSession();
  }

  onUnlock() {
    this.locked = false;
    this.lastTickMs = Date.now();
  }

  onSuspend() {
    this.suspended = true;
    this.endSession();
  }

  onResume() {
    this.suspended = false;
    this.lastTickMs = Date.now();
  }

  tick() {
    const now = Date.now();
    const gap = now - this.lastTickMs;
    this.lastTickMs = now;
    const { enabled, idleMinutes } = this.settings();
    if (!enabled) {
      this.endSession();
      return;
    }
    const thresholdSeconds = Math.max(60, idleMinutes * 60);
    const idleSeconds = powerMonitor.getSystemIdleTime();
    const lockedNow = this.locked || this.suspended || powerMonitor.getSystemIdleState(thresholdSeconds) === "locked";
    const lastInputMs = now - idleSeconds * 1000;
    // A long gap between ticks means the machine slept without telling us.
    if (this.session && gap > thresholdSeconds * 1000 + this.tickMs * 2) this.endSession();
    if (lockedNow || idleSeconds >= thresholdSeconds) {
      this.endSession();
      return;
    }
    if (!this.session) {
      this.session = { id: newSessionID(), startMs: lastInputMs, endMs: lastInputMs, flushedEndMs: 0 };
    }
    this.session.endMs = Math.max(this.session.endMs, lastInputMs);
    if (this.session.endMs - this.session.flushedEndMs >= FLUSH_EVERY_MS) this.flush(this.session);
  }

  status(): WorklogStatus {
    const { enabled, idleMinutes } = this.settings();
    if (!enabled) return { enabled, state: "off", idleSeconds: 0, sessionStartUtc: null, lastInputUtc: null };
    const idleSeconds = powerMonitor.getSystemIdleTime();
    const locked = this.locked || this.suspended || powerMonitor.getSystemIdleState(Math.max(60, idleMinutes * 60)) === "locked";
    const state = locked ? "locked" : idleSeconds >= idleMinutes * 60 ? "idle" : "active";
    return {
      enabled,
      state,
      idleSeconds,
      sessionStartUtc: this.session ? new Date(this.session.startMs).toISOString() : null,
      lastInputUtc: this.session ? new Date(this.session.endMs).toISOString() : null
    };
  }

  /** Save the open session, e.g. before quitting. */
  async shutdown() {
    this.endSession();
    await this.flushing;
  }

  private endSession() {
    const session = this.session;
    this.session = null;
    if (session && session.endMs > session.startMs) this.flush(session);
  }

  private flush(session: Session) {
    const endMs = session.endMs;
    if (endMs <= session.startMs || endMs <= session.flushedEndMs) return;
    const payload = { id: session.id, startUtc: new Date(session.startMs).toISOString(), endUtc: new Date(endMs).toISOString() };
    this.flushing = this.flushing.then(async () => {
      if (await this.record(payload)) session.flushedEndMs = Math.max(session.flushedEndMs, endMs);
    });
  }
}

function newSessionID() {
  return `act-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
