import type { ReminderRuntimeStatus } from "@shared/contracts";

/** How far a reminder is through its wait, from 0 (just started) to 1 (due). */
export function ringFraction(status: Pick<ReminderRuntimeStatus, "state" | "remainingMs" | "intervalMs">) {
  if (status.state === "alert") return 1;
  if (status.state === "off-hours" || status.state === "disabled") return 0;
  if (!(status.intervalMs > 0)) return 0;
  return Math.min(1, Math.max(0, 1 - status.remainingMs / status.intervalMs));
}

/** The time left, short enough to sit inside the ring: "2h", "12m", "45s". */
export function shortLeft(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  if (seconds >= 3600) return `${Math.floor(seconds / 3600)}h`;
  if (seconds >= 60) return `${Math.floor(seconds / 60)}m`;
  return `${seconds}s`;
}
