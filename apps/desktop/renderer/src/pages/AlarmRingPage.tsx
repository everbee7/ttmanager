import { AlarmClock, BellOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { RingingAlarm } from "../../../electron/src/alarmTime";
import { Kbd } from "@/components/ui";
import { playAlarm } from "@/lib/alarmSound";

/** An alarm nobody answers goes quiet after this long and stays on screen as missed. */
const RING_MS = 10 * 60_000;
const SNOOZES = [5, 10, 15, 30];

/** The small window of a ringing alarm. */
export function AlarmRingPage() {
  const [ringing, setRinging] = useState<RingingAlarm[]>([]);
  const [silent, setSilent] = useState(false);
  const bridge = window.tt?.alarms;

  useEffect(() => {
    document.documentElement.classList.add("dark");
    if (!bridge) return;
    void bridge.ringing().then(setRinging);
    return bridge.onRing((next) => setRinging(next));
  }, [bridge]);

  // One that rings now goes before one that was missed.
  const current = ringing.find((item) => !item.missed) ?? ringing[0];
  const quiet = silent || !current || current.missed;
  const key = current ? `${current.alarm.id}:${current.at}` : "";
  useEffect(() => {
    if (!current || current.missed) return;
    setSilent(false);
    const stop = playAlarm(current.alarm.sound, current.alarm.volume, { gradual: current.alarm.gradual });
    const timer = window.setTimeout(() => { stop(); setSilent(true); }, RING_MS);
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [key, current?.missed]);

  const id = current?.alarm.id;
  const stop = useCallback(() => { if (id) void bridge?.stop(id); }, [bridge, id]);
  const usual = current?.alarm.snoozeMinutes ?? 0;
  const snooze = useCallback((minutes: number) => { if (id && minutes) void bridge?.snooze(id, minutes); }, [bridge, id]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (event.key === "Enter" || event.key === "Escape") { event.preventDefault(); stop(); }
      if (event.key === " " || event.key.toLowerCase() === "s") { event.preventDefault(); snooze(usual); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stop, snooze, usual]);

  if (!current) return <div className="h-screen bg-panel" />;
  const [clock, half] = new Date(current.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).split(" ");
  const others = ringing.length - 1;
  return (
    <div className="flex h-screen select-none flex-col items-center overflow-hidden rounded-none border border-line bg-panel px-6 pb-5 text-center">
      <div className="alarm-handle flex h-9 w-full shrink-0 items-center justify-center text-[12px] text-muted">{others > 0 ? `${others} more` : ""}</div>
      <div className={`grid h-[72px] w-[72px] shrink-0 place-items-center rounded-full ${quiet ? "bg-surface text-muted" : "alarm-pulse bg-accent text-surface"}`}>
        {quiet ? <BellOff size={30} /> : <AlarmClock size={34} className="alarm-shake" />}
      </div>
      <div className="mt-4 text-[52px] font-semibold leading-none tabular-nums">{clock}<span className="ml-1.5 text-[20px] font-medium text-muted">{half}</span></div>
      <div className="mt-2 line-clamp-2 max-w-full break-words text-[16px] font-medium">{current.alarm.label || "Alarm"}</div>
      <div className="mt-0.5 h-5 text-[13px] text-muted">{quiet ? `Missed · ${new Date(current.at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}` : ""}</div>
      <span className="flex-1" />
      {usual > 0 && !quiet && (
        <div className="mb-3 flex w-full items-center justify-center gap-1.5" role="group" aria-label="Snooze for">
          {[...new Set([...SNOOZES, usual])].sort((a, b) => a - b).map((minutes) => (
            <button key={minutes} type="button" className={`focus-ring rounded-full border px-3 py-1 text-[12px] tabular-nums transition ${minutes === usual ? "border-accent/60 text-accent" : "border-line text-muted hover:border-accent/50 hover:text-ink"}`} onClick={() => snooze(minutes)}>{minutes} min</button>
          ))}
        </div>
      )}
      <div className="flex w-full gap-2.5">
        {usual > 0 && !quiet && (
          <button type="button" className="focus-ring flex h-12 flex-1 items-center justify-center gap-2 rounded-[12px] border border-line bg-surface text-[14px] font-semibold transition hover:border-accent/50" onClick={() => snooze(usual)}>Snooze <Kbd>Space</Kbd></button>
        )}
        <button type="button" className="focus-ring flex h-12 flex-1 items-center justify-center gap-2 rounded-[12px] bg-accent text-[14px] font-semibold text-surface transition hover:brightness-110" onClick={stop}>{quiet ? "OK" : "Stop"} <Kbd dark>Enter</Kbd></button>
      </div>
    </div>
  );
}
