import { Pause, Play, Plus, RotateCcw, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { useTimer } from "@/lib/useTimer";
import { DesktopOnlyNotice, Panel, formatClock } from "@/components/ui";

const PRESETS = [5, 10, 15, 25, 30, 45, 60, 90];
const LAST_KEY = "ttmanager.timer.last";

type Draft = { hours: number; minutes: number; seconds: number; label: string };

function loadLast(): Draft {
  try {
    const parsed = JSON.parse(localStorage.getItem(LAST_KEY) ?? "");
    if (typeof parsed?.minutes === "number") return { hours: parsed.hours ?? 0, minutes: parsed.minutes, seconds: parsed.seconds ?? 0, label: parsed.label ?? "" };
  } catch {
    // First run or unreadable value: use the default.
  }
  return { hours: 0, minutes: 25, seconds: 0, label: "" };
}

export function TimerPage() {
  const { state, remainingMs, available } = useTimer();
  const [draft, setDraft] = useState<Draft>(loadLast);
  const [error, setError] = useState("");
  const status = state?.status ?? "idle";
  const draftMs = ((draft.hours * 60 + draft.minutes) * 60 + draft.seconds) * 1000;
  const active = status === "running" || status === "paused";
  const shownMs = active || status === "finished" ? remainingMs : draftMs;
  const totalMs = active ? state?.durationMs ?? draftMs : draftMs;
  const progress = totalMs ? Math.min(1, Math.max(0, shownMs / totalMs)) : 0;

  useEffect(() => {
    document.title = status === "running" ? `${formatClock(remainingMs)} - TT Manager` : "TT Manager";
    return () => { document.title = "TT Manager"; };
  }, [status, remainingMs]);

  async function run(action: () => Promise<unknown> | undefined) {
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "Something went wrong.");
    }
  }

  function start(ms = draftMs, label = draft.label) {
    if (ms < 1000) {
      setError("Set a time first.");
      return;
    }
    localStorage.setItem(LAST_KEY, JSON.stringify(draft));
    void run(() => window.tt?.timer.start(ms, label));
  }

  function setField(field: keyof Draft, value: string) {
    if (field === "label") {
      setDraft({ ...draft, label: value });
      return;
    }
    const max = field === "hours" ? 23 : 59;
    const parsed = Math.max(0, Math.min(max, Math.floor(Number(value) || 0)));
    setDraft({ ...draft, [field]: parsed });
  }

  return (
    <div className="h-full overflow-auto p-5">
      <h1 className="text-[26px] font-semibold">Timer</h1>
      <p className="mt-1 text-[13px] text-muted">Count down and get an alert when time is up. It keeps running when the window is closed to the tray.</p>
      {!available && <div className="mt-4"><DesktopOnlyNotice feature="The timer" /></div>}

      <div className="mt-5 grid grid-cols-[minmax(0,1fr)_340px] gap-4">
        <section className="flex flex-col items-center rounded-[14px] border border-line bg-panel p-8 shadow-panel">
          <Ring progress={progress} finished={status === "finished"}>
            <div className={`text-[56px] font-semibold tabular-nums leading-none ${status === "finished" ? "text-current" : "text-ink"}`} aria-live="polite">{formatClock(shownMs)}</div>
            <div className="mt-3 max-w-[220px] truncate text-[14px] text-muted">
              {status === "finished" ? "Time is up" : status === "paused" ? "Paused" : status === "running" ? state?.label || "Running" : draft.label || "Ready"}
            </div>
          </Ring>

          <div className="mt-8 flex items-center gap-3">
            {status === "running" && <BigButton tone="secondary" onClick={() => void run(() => window.tt?.timer.pause())}><Pause size={18} /> Pause</BigButton>}
            {status === "paused" && <BigButton tone="primary" onClick={() => void run(() => window.tt?.timer.resume())}><Play size={18} /> Resume</BigButton>}
            {(status === "idle" || status === "finished") && <BigButton tone="primary" disabled={!available || draftMs < 1000} onClick={() => start()}><Play size={18} /> Start</BigButton>}
            {status !== "idle" && <BigButton tone="secondary" onClick={() => void run(() => window.tt?.timer.reset())}>{active ? <><Square size={16} /> Stop</> : <><RotateCcw size={16} /> Reset</>}</BigButton>}
          </div>
          {active && (
            <div className="mt-4 flex items-center gap-2">
              {[1, 5, 10].map((minutes) => (
                <button key={minutes} className="focus-ring inline-flex items-center gap-1 rounded-[8px] border border-line px-2.5 py-1 text-[12px] text-muted hover:bg-surface hover:text-ink" onClick={() => void run(() => window.tt?.timer.add(minutes * 60_000))}>
                  <Plus size={12} /> {minutes} min
                </button>
              ))}
            </div>
          )}
          {error && <p className="mt-3 text-[13px] text-urgent">{error}</p>}
        </section>

        <Panel title="Set timer" description={active ? "Stop the current timer to change it, or start a preset to replace it." : undefined}>
          <div className="grid grid-cols-3 gap-2">
            {(["hours", "minutes", "seconds"] as const).map((field) => (
              <label key={field} className="block text-[12px] text-muted">
                <span className="mb-1 block capitalize">{field}</span>
                <input className="input text-center text-[18px] font-semibold tabular-nums" type="number" min={0} max={field === "hours" ? 23 : 59} value={draft[field]} onChange={(event) => setField(field, event.target.value)} disabled={active} />
              </label>
            ))}
          </div>
          <label className="mt-3 block text-[12px] text-muted">
            <span className="mb-1 block">Label (optional)</span>
            <input className="input" value={draft.label} maxLength={80} placeholder="e.g. Focus session, Tea" onChange={(event) => setField("label", event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !active) start(); }} />
          </label>
          <div className="mt-4 text-[12px] font-medium text-muted">Quick start</div>
          <div className="mt-1.5 grid grid-cols-4 gap-1.5">
            {PRESETS.map((minutes) => (
              <button
                key={minutes}
                className="focus-ring rounded-[8px] border border-line py-1.5 text-[13px] hover:border-accent/60 hover:bg-accent/10 disabled:opacity-50"
                disabled={!available}
                onClick={() => {
                  const next = { ...draft, hours: Math.floor(minutes / 60), minutes: minutes % 60, seconds: 0 };
                  setDraft(next);
                  localStorage.setItem(LAST_KEY, JSON.stringify(next));
                  void run(() => window.tt?.timer.start(minutes * 60_000, draft.label));
                }}
              >
                {minutes >= 60 ? `${minutes / 60 === 1 ? "1 h" : `${minutes / 60} h`}` : `${minutes} m`}
              </button>
            ))}
          </div>
          <p className="mt-4 text-[12px] leading-5 text-muted">When it finishes you get an alert window with a sound. Like other alerts, it's hidden from screen sharing if that's turned on in Reminders.</p>
        </Panel>
      </div>
    </div>
  );
}

function Ring({ progress, finished, children }: { progress: number; finished: boolean; children: React.ReactNode }) {
  const size = 300;
  const stroke = 10;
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

function BigButton({ tone, disabled, onClick, children }: { tone: "primary" | "secondary"; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      className={`focus-ring inline-flex min-w-[130px] items-center justify-center gap-2 rounded-[12px] px-5 py-3 text-[15px] font-semibold transition disabled:opacity-50 ${tone === "primary" ? "bg-accent text-surface hover:opacity-90" : "border border-line hover:bg-surface"}`}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
