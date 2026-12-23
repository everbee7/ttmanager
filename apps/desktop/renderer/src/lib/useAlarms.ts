import { useEffect, useState } from "react";
import type { AlarmView } from "../../../electron/src/alarmTime";

/** The alarms, kept by the desktop app's main process so they ring while the window is hidden. */
export function useAlarms() {
  const [alarms, setAlarms] = useState<AlarmView[] | null>(null);
  useEffect(() => {
    const bridge = window.tt?.alarms;
    if (!bridge) return;
    let alive = true;
    let pushed = false;
    const unsubscribe = bridge.onChange((next) => { pushed = true; setAlarms(next); });
    void bridge.list().then((next) => { if (alive && !pushed) setAlarms(next); }).catch(() => undefined);
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);
  return alarms;
}

/** The one that rings next. */
export const nextAlarm = (alarms: AlarmView[] | null) => (alarms ?? []).reduce<AlarmView | null>((first, alarm) => (alarm.nextMs !== null && (first === null || alarm.nextMs < first.nextMs!) ? alarm : first), null);
