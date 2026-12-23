import { Pause, Play, RotateCcw, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTimer } from "@/lib/useTimer";
import { PageHeader } from "@/components/PageHeader";
import { DesktopOnlyNotice, formatClock } from "@/components/ui";

const PRESETS = [5, 10, 15, 25, 45, 60];
const LAST_KEY = "ttmanager.timer.last";

type Draft = { hours: number; minutes: number; seconds: number; label: string };

function loadLast(): Draft {
  try {
    const parsed = JSON.parse(localStorage.getItem(LAST_KEY) ?? "");
    if (typeof parsed?.minutes === "number") return { hours: parsed.hours ?? 0, minutes: parsed.minutes, seconds: parsed.seconds ?? 0, label: parsed.label ?? "" };
  } catch {
    // No saved timer yet.
  }
  return { hours: 0, minutes: 25, seconds: 0, label: "" };
}

const toMs = (draft: Draft) => ((draft.hours * 60 + draft.minutes) * 60 + draft.seconds) * 1000;

export function TimerPage() {
  const { state, remainingMs, available } = useTimer();
  const [draft, setDraft] = useState<Draft>(loadLast);
  const [error, setError] = useState("");
  const status = state?.status ?? "idle";
  const active = status === "running" || status === "paused";
  const editable = !active;
  const draftMs = toMs(draft);
  const shownMs = active || status === "finished" ? remainingMs : draftMs;
  const totalMs = active ? state?.durationMs ?? draftMs : draftMs;
  const progress = status === "finished" ? 0 : totalMs ? Math.min(1, Math.max(0, shownMs / totalMs)) : 0;

  async function run(action: () => Promise<unknown> | undefined) {
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "Something went wrong.");
    }
  }

  function start() {
    if (draftMs < 1000) return;
    localStorage.setItem(LAST_KEY, JSON.stringify(draft));
    void run(() => window.tt?.timer.start(draftMs, draft.label));
  }

  const primary = () => {
    if (status === "running") void run(() => window.tt?.timer.pause());
    else if (status === "paused") void run(() => window.tt?.timer.resume());
    else start();
  };
  const stop = () => void run(() => window.tt?.timer.reset());

  // Space starts/pauses, Escape stops, unless typing in a field.
  const primaryRef = useRef(primary);
  const stopRef = useRef(stop);
  primaryRef.current = primary;
  stopRef.current = stop;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (event.code === "Space") {
        event.preventDefault();
        primaryRef.current();
      } else if (event.key === "Escape") {
        stopRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    document.title = status === "running" ? `${formatClock(remainingMs)} · TT Manager` : "TT Manager";
    return () => { document.title = "TT Manager"; };
  }, [status, remainingMs]);

  const setUnit = (field: "hours" | "minutes" | "seconds", value: string) => {
    const parsed = Math.max(0, Math.floor(Number(value) || 0));
    if (field === "minutes" && parsed > 59) {
      // Typing 90 minutes becomes 1:30:00.
      setDraft({ ...draft, hours: Math.min(23, draft.hours + Math.floor(parsed / 60)), minutes: parsed % 60 });
      return;
    }
    setDraft({ ...draft, [field]: Math.min(field === "hours" ? 23 : 59, parsed) });
  };

  return (
    <div className="h-full overflow-auto p-5">
      <PageHeader title="Timer" />
      {!available && <DesktopOnlyNotice />}

      <section className="mx-auto flex max-w-[560px] flex-col items-center rounded-[18px] border border-line bg-panel px-8 py-9 shadow-panel">
        <Ring progress={progress} finished={status === "finished"}>
          {editable && status !== "finished" ? (
            <div className="flex items-baseline text-[52px] font-semibold tabular-nums leading-none" aria-label="Duration">
              {draft.hours > 0 && <><UnitInput value={draft.hours} label="Hours" onChange={(value) => setUnit("hours", value)} onEnter={start} /><span className="px-0.5 text-muted">:</span></>}
              <UnitInput value={draft.minutes} label="Minutes" maxDigits={3} onChange={(value) => setUnit("minutes", value)} onEnter={start} />
              <span className="px-0.5 text-muted">:</span>
              <UnitInput value={draft.seconds} label="Seconds" onChange={(value) => setUnit("seconds", value)} onEnter={start} />
            </div>
          ) : (
            <div className={`text-[56px] font-semibold tabular-nums leading-none ${status === "finished" ? "text-current" : ""}`} aria-live="polite">{formatClock(shownMs)}</div>
          )}
          <div className="mt-3 h-5 max-w-[200px] truncate text-[14px] text-muted">
            {status === "finished" ? "Done" : status === "paused" ? "Paused" : active ? state?.label : ""}
          </div>
        </Ring>

        {editable && (
          <>
            <input
              className="mt-6 w-[260px] rounded-[10px] border border-line bg-surface px-3 py-2 text-center text-[14px] outline-none placeholder:text-muted/70 focus:border-accent"
              value={draft.label}
              maxLength={80}
              placeholder="Label"
              onChange={(event) => setDraft({ ...draft, label: event.target.value })}
              onKeyDown={(event) => { if (event.key === "Enter") start(); }}
              aria-label="Label"
            />
            <div className="mt-4 flex flex-wrap justify-center gap-1.5" role="group" aria-label="Presets">
              {PRESETS.map((minutes) => {
                const selected = draftMs === minutes * 60_000;
                return (
                  <button
                    key={minutes}
                    className={`focus-ring rounded-full border px-3 py-1 text-[13px] tabular-nums transition ${selected ? "border-accent bg-accent/15 text-accent" : "border-line text-muted hover:border-accent/50 hover:text-ink"}`}
                    aria-pressed={selected}
                    onClick={() => setDraft({ ...draft, hours: Math.floor(minutes / 60), minutes: minutes % 60, seconds: 0 })}
                  >
                    {minutes >= 60 ? `${minutes / 60}h` : `${minutes}m`}
                  </button>
                );
              })}
            </div>
          </>
        )}

        <div className="mt-7 flex items-center gap-3">
          <button
            className="focus-ring inline-flex h-12 min-w-[148px] items-center justify-center gap-2 rounded-full bg-accent px-6 text-[15px] font-semibold text-surface transition hover:opacity-90 disabled:opacity-40"
            disabled={!available || (editable && draftMs < 1000)}
            onClick={primary}
            title="Space"
          >
            {status === "running" ? <><Pause size={18} /> Pause</> : status === "paused" ? <><Play size={18} /> Resume</> : status === "finished" ? <><RotateCcw size={17} /> Again</> : <><Play size={18} /> Start</>}
          </button>
          {status !== "idle" && (
            <button className="focus-ring inline-flex h-12 w-12 items-center justify-center rounded-full border border-line text-muted transition hover:bg-surface hover:text-ink" onClick={stop} aria-label="Stop" title="Stop (Esc)">
              <Square size={16} />
            </button>
          )}
        </div>

        {active && (
          <div className="mt-4 flex gap-1.5">
            {[1, 5, 10].map((minutes) => (
              <button key={minutes} className="focus-ring rounded-full border border-line px-3 py-1 text-[12px] text-muted hover:bg-surface hover:text-ink" onClick={() => void run(() => window.tt?.timer.add(minutes * 60_000))}>
                +{minutes}m
              </button>
            ))}
          </div>
        )}
        {error && <p className="mt-3 text-[13px] text-urgent">{error}</p>}
      </section>
    </div>
  );
}

function UnitInput({ value, label, maxDigits = 2, onChange, onEnter }: { value: number; label: string; maxDigits?: number; onChange: (value: string) => void; onEnter: () => void }) {
  return (
    <input
      className="w-[1.25em] rounded-[8px] bg-transparent text-center outline-none transition hover:bg-surface focus:bg-surface focus:text-accent"
      inputMode="numeric"
      value={value.toString().padStart(2, "0")}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(-maxDigits))}
      onKeyDown={(event) => {
        if (event.key === "Enter") onEnter();
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          onChange(String(value + (event.key === "ArrowUp" ? 1 : -1)));
        }
      }}
      aria-label={label}
    />
  );
}

function Ring({ progress, finished, children }: { progress: number; finished: boolean; children: React.ReactNode }) {
  const size = 280;
  const stroke = 8;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="absolute inset-0 -rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="hsl(var(--line))" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={finished ? "hsl(var(--current))" : "hsl(var(--accent))"}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - progress)}
          style={{ transition: "stroke-dashoffset 250ms linear" }}
        />
      </svg>
      <div className="relative flex flex-col items-center">{children}</div>
    </div>
  );
}
