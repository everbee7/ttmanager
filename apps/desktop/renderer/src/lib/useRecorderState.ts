import { useEffect, useState } from "react";
import type { RecorderState } from "@shared/contracts";

const IDLE: RecorderState = { status: "idle", kind: null, elapsedMs: 0, updatedAtMs: 0, micMuted: false, hasMic: false };

/** The recorder's state, kept current, with a clock that runs while it records. */
export function useRecorderState() {
  const [state, setState] = useState<RecorderState>(IDLE);
  const [, setTick] = useState(0);
  useEffect(() => {
    const bridge = window.tt?.recorder;
    if (!bridge) return;
    void bridge.state().then(setState).catch(() => undefined);
    return bridge.onState(setState);
  }, []);
  useEffect(() => {
    if (state.status !== "recording") return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 500);
    return () => window.clearInterval(timer);
  }, [state.status]);
  const elapsedMs = state.status === "recording" ? state.elapsedMs + (Date.now() - state.updatedAtMs) : state.elapsedMs;
  return { ...state, elapsedMs };
}
