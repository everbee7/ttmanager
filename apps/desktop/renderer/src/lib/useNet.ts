import { useEffect, useState } from "react";
import type { NetDay, NetState } from "@shared/contracts";

/** The state of the internet connection, kept current by the main process. */
export function useNet() {
  const [state, setState] = useState<NetState | null>(null);
  useEffect(() => {
    const bridge = window.tt?.net;
    if (!bridge) return;
    let pushed = false;
    const off = bridge.onChange((next) => { pushed = true; setState(next); });
    void bridge.state().then((next) => { if (!pushed) setState(next); }).catch(() => undefined);
    return off;
  }, []);
  return state;
}

/** The share of the watched time that the connection was there. Null when nobody looked. */
export const availability = (day: Pick<NetDay, "upMs" | "downMs">) => (day.upMs + day.downMs > 0 ? day.upMs / (day.upMs + day.downMs) : null);

/** "99.98%", and never a rounded 100% on a day with a gap. */
export function percentText(share: number | null) {
  if (share === null) return "–";
  if (share === 1) return "100%";
  return `${(Math.floor(share * 10_000) / 100).toFixed(share > 0.99 ? 2 : 1)}%`;
}

/** "42 s", "3 min 20 s", "1 h 5 min" */
export function spanText(ms: number) {
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total} s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return total % 60 ? `${minutes} min ${total % 60} s` : `${minutes} min`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
}
