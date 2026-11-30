import { useEffect, useState } from "react";
import type { TimerState } from "@shared/contracts";

/**
 * The countdown runs in the desktop app's main process so it keeps going when
 * the window is hidden. This hook mirrors its state and ticks locally for display.
 */
export function useTimer() {
  const [state, setState] = useState<TimerState | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const api = window.tt?.timer;
    if (!api) return;
    let alive = true;
    void api.get().then((next) => { if (alive) setState(next); }).catch(() => undefined);
    const unsubscribe = api.onChange((next) => setState(next));
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (state?.status !== "running") return;
    const handle = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(handle);
  }, [state?.status]);

  const remainingMs = !state ? 0 : state.status === "running" && state.endsAtMs ? Math.max(0, state.endsAtMs - now) : state.remainingMs;
  return { state, remainingMs, available: Boolean(window.tt?.timer) };
}
