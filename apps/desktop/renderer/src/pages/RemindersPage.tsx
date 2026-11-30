import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, EyeOff, Play, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { IntervalReminder, ReminderRuntimeStatus } from "@shared/contracts";
import { getSnapshot, hasDesktopRuntime, updateSettings } from "@/lib/api";
import { DesktopOnlyNotice, Panel, Switch, ToggleRow, formatClock } from "@/components/ui";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const PRESETS = [20, 30, 45, 60, 90];

const STATE_LABEL: Record<ReminderRuntimeStatus["state"], string> = {
  counting: "Next in",
  paused: "Paused while you're away",
  snoozed: "Snoozed, back in",
  alert: "Showing now",
  "off-hours": "Outside active hours",
  disabled: "Off",
  muted: "Alerts muted"
};

export function RemindersPage() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const settings = data?.settings;
  const saved = settings?.intervalReminders;
  const [draft, setDraft] = useState<IntervalReminder[]>([]);
  const [statuses, setStatuses] = useState<ReminderRuntimeStatus[]>([]);
  const desktop = hasDesktopRuntime();
  const dirty = useMemo(() => Boolean(saved) && JSON.stringify(draft) !== JSON.stringify(saved), [draft, saved]);
  const save = useMutation({
    mutationFn: updateSettings,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["snapshot"] })
  });

  // Load the saved list on first render and whenever it changes on the server,
  // unless the user has edits that differ from what was last loaded.
  const syncedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!saved) return;
    const savedJson = JSON.stringify(saved);
    setDraft((current) => (syncedRef.current === null || JSON.stringify(current) === syncedRef.current ? saved : current));
    syncedRef.current = savedJson;
  }, [saved]);

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    const load = () => window.tt?.reminders.status().then((next) => { if (alive) setStatuses(next); }).catch(() => undefined);
    void load();
    const timer = window.setInterval(load, 1000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [desktop]);

  const update = (id: string, patch: Partial<IntervalReminder>) => setDraft((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  const invalid = draft.some((item) => !item.title.trim() || item.intervalMinutes < 1 || item.intervalMinutes > 1440);

  function addReminder() {
    setDraft((current) => [...current, {
      id: `rem-${Date.now().toString(36)}`,
      title: "Stand up and stretch",
      message: "",
      intervalMinutes: 45,
      enabled: true,
      onlyWhenActive: true,
      activeStart: "",
      activeEnd: "",
      days: []
    }]);
  }

  return (
    <div className="h-full overflow-auto p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold">Reminders</h1>
          <p className="mt-1 text-[13px] text-muted">Recurring nudges like "take a break every 20 minutes". They pop up as an alert window on top of everything.</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {save.error && <span className="text-[12px] text-urgent">{save.error.message}</span>}
          {dirty && !save.isPending && <span className="text-[12px] text-current">Unsaved changes</span>}
          {dirty && <button className="focus-ring rounded-[10px] border border-line px-3 py-2 text-[13px] hover:bg-surface" onClick={() => setDraft(saved ?? [])}>Discard</button>}
          <button className="focus-ring rounded-[10px] bg-accent px-4 py-2 text-[13px] font-semibold text-surface disabled:opacity-50" disabled={!dirty || invalid || save.isPending} onClick={() => save.mutate({ intervalReminders: draft })}>
            {save.isPending ? "Saving..." : "Save reminders"}
          </button>
        </div>
      </div>

      {!desktop && <div className="mt-4"><DesktopOnlyNotice feature="Reminders" /></div>}

      <div className="mt-5 grid grid-cols-[minmax(0,1fr)_320px] gap-4">
        <div className="space-y-3">
          {draft.map((reminder) => (
            <ReminderCard
              key={reminder.id}
              reminder={reminder}
              status={statuses.find((item) => item.id === reminder.id)}
              savedVersion={saved?.find((item) => item.id === reminder.id)}
              desktop={desktop}
              onChange={(patch) => update(reminder.id, patch)}
              onDelete={() => setDraft((current) => current.filter((item) => item.id !== reminder.id))}
            />
          ))}
          {!draft.length && (
            <div className="rounded-[14px] border border-dashed border-line p-6 text-center text-[13px] text-muted">
              No reminders yet. Add one to get a nudge at a regular interval.
            </div>
          )}
          <button className="focus-ring flex w-full items-center justify-center gap-2 rounded-[14px] border border-dashed border-line p-3 text-[13px] text-muted transition hover:border-accent/60 hover:text-accent" onClick={addReminder}>
            <Plus size={15} /> Add reminder
          </button>
        </div>

        <div className="space-y-4">
          <Panel title="Screen sharing" description="Applies to every alert: reminders, the timer, tasks and time periods.">
            <ToggleRow
              label="Hide alerts from screen sharing"
              hint="Alerts stay visible to you but don't appear in Teams, Zoom, Meet or other screen shares, recordings and screenshots."
              checked={settings?.hideAlertsFromCapture !== false}
              onChange={(value) => save.mutate({ hideAlertsFromCapture: value })}
            />
            <div className="flex items-start gap-2 text-[12px] text-muted">
              <EyeOff size={14} className="mt-0.5 shrink-0" />
              <span>Requires Windows 10 version 2004 or later. On older versions the alert shows as a black box in the share instead.</span>
            </div>
          </Panel>
          <Panel title="How it counts">
            <ul className="space-y-2 text-[12px] leading-5 text-muted">
              <li><span className="text-ink">Count only active time</span> pauses the countdown while you're away and restarts it after a real break: screen locked, PC asleep, or 5+ minutes without keyboard or mouse input.</li>
              <li>Turned off, the reminder repeats on the clock no matter what you're doing.</li>
              <li>The tray's <span className="text-ink">Mute alerts</span>, quiet hours, and turning notifications off in Settings also silence reminders.</li>
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function ReminderCard({ reminder, status, savedVersion, desktop, onChange, onDelete }: { reminder: IntervalReminder; status?: ReminderRuntimeStatus; savedVersion?: IntervalReminder; desktop: boolean; onChange: (patch: Partial<IntervalReminder>) => void; onDelete: () => void }) {
  const unsaved = !savedVersion;
  const hasHours = Boolean(reminder.activeStart || reminder.activeEnd);
  return (
    <section className={`rounded-[14px] border border-line bg-panel p-4 shadow-panel ${reminder.enabled ? "" : "opacity-70"}`}>
      <div className="flex items-start gap-3">
        <span className={`mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] ${reminder.enabled ? "bg-accent/15 text-accent" : "bg-surface text-muted"}`}><BellRing size={17} /></span>
        <div className="min-w-0 flex-1 space-y-2">
          <input className="input text-[15px] font-semibold" value={reminder.title} maxLength={120} onChange={(event) => onChange({ title: event.target.value })} placeholder="Reminder title" aria-label="Reminder title" />
          <textarea className="input min-h-[60px] resize-y text-[13px]" value={reminder.message} maxLength={1000} onChange={(event) => onChange({ message: event.target.value })} placeholder="Optional message shown in the alert" aria-label="Reminder message" />
        </div>
        <Switch label={`${reminder.title} enabled`} checked={reminder.enabled} onChange={(enabled) => onChange({ enabled })} />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-4">
        <div>
          <div className="mb-1 text-[12px] font-medium text-muted">Every</div>
          <div className="flex flex-wrap items-center gap-1.5">
            {PRESETS.map((minutes) => (
              <button key={minutes} className={`focus-ring rounded-[8px] border px-2.5 py-1 text-[12px] ${reminder.intervalMinutes === minutes ? "border-accent bg-accent/15 text-accent" : "border-line hover:bg-surface"}`} onClick={() => onChange({ intervalMinutes: minutes })}>
                {minutes} min
              </button>
            ))}
            <label className="flex items-center gap-1 text-[12px] text-muted">
              <input className="input w-[72px] px-2 py-1 text-[12px]" type="number" min={1} max={1440} value={reminder.intervalMinutes} onChange={(event) => onChange({ intervalMinutes: Math.round(Number(event.target.value) || 0) })} aria-label="Interval in minutes" />
              min
            </label>
          </div>
        </div>
        <div>
          <div className="mb-1 text-[12px] font-medium text-muted">Days</div>
          <div className="flex flex-wrap gap-1">
            {DAYS.map((day, index) => {
              const on = !reminder.days.length || reminder.days.includes(index);
              return (
                <button
                  key={day}
                  className={`focus-ring w-10 rounded-[8px] border py-1 text-[12px] ${on ? "border-accent/60 bg-accent/10 text-ink" : "border-line text-muted hover:bg-surface"}`}
                  aria-pressed={on}
                  onClick={() => {
                    const current = reminder.days.length ? reminder.days : [0, 1, 2, 3, 4, 5, 6];
                    const next = on ? current.filter((value) => value !== index) : [...current, index].sort();
                    onChange({ days: next.length === 7 || next.length === 0 ? [] : next });
                  }}
                >
                  {day}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-4">
        <div>
          <div className="mb-1 flex items-center justify-between text-[12px] font-medium text-muted">
            <span>Active hours</span>
            {hasHours && <button className="text-[11px] text-muted underline hover:text-ink" onClick={() => onChange({ activeStart: "", activeEnd: "" })}>All day</button>}
          </div>
          <div className="flex items-center gap-2">
            <input className="input py-1.5 text-[13px]" type="time" value={reminder.activeStart} onChange={(event) => onChange({ activeStart: event.target.value, activeEnd: reminder.activeEnd || "18:00" })} aria-label="Active from" />
            <span className="text-muted">to</span>
            <input className="input py-1.5 text-[13px]" type="time" value={reminder.activeEnd} onChange={(event) => onChange({ activeEnd: event.target.value, activeStart: reminder.activeStart || "09:00" })} aria-label="Active until" />
          </div>
          {!hasHours && <div className="mt-1 text-[11px] text-muted">All day. Set times to limit it, e.g. 09:00 to 18:00.</div>}
        </div>
        <div className="flex items-end">
          <div className="flex w-full items-center justify-between gap-3 rounded-[12px] border border-line bg-surface px-3 py-2">
            <div className="min-w-0">
              <div className="text-[13px]">Count only active time</div>
              <div className="text-[11px] text-muted">Pause while locked or away</div>
            </div>
            <Switch label="Count only active time" checked={reminder.onlyWhenActive} onChange={(onlyWhenActive) => onChange({ onlyWhenActive })} />
          </div>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3">
        <StatusLine status={status} unsaved={unsaved} desktop={desktop} />
        <div className="flex items-center gap-1.5">
          <button className="focus-ring inline-flex items-center gap-1.5 rounded-[8px] px-2.5 py-1.5 text-[12px] text-muted hover:bg-surface hover:text-ink disabled:opacity-40" disabled={!desktop || unsaved} title={unsaved ? "Save first" : "Show this alert now"} onClick={() => void window.tt?.reminders.test(reminder.id)}><Play size={13} /> Test</button>
          <button className="focus-ring inline-flex items-center gap-1.5 rounded-[8px] px-2.5 py-1.5 text-[12px] text-muted hover:bg-surface hover:text-ink disabled:opacity-40" disabled={!desktop || unsaved} title="Start the countdown over" onClick={() => void window.tt?.reminders.restart(reminder.id)}><RotateCcw size={13} /> Restart</button>
          <button className="focus-ring inline-flex items-center gap-1.5 rounded-[8px] px-2.5 py-1.5 text-[12px] text-urgent hover:bg-urgent/10" onClick={onDelete}><Trash2 size={13} /> Delete</button>
        </div>
      </div>
    </section>
  );
}

function StatusLine({ status, unsaved, desktop }: { status?: ReminderRuntimeStatus; unsaved: boolean; desktop: boolean }) {
  if (unsaved) return <span className="text-[12px] text-current">New, save to start</span>;
  if (!desktop || !status) return <span className="text-[12px] text-muted">Not running in this view</span>;
  const showClock = status.state === "counting" || status.state === "snoozed";
  const progress = status.intervalMs ? 1 - status.remainingMs / status.intervalMs : 0;
  return (
    <div className="flex min-w-0 items-center gap-3">
      {status.state === "counting" && (
        <div className="h-1.5 w-24 overflow-hidden rounded-full bg-surface" aria-hidden="true">
          <div className="h-full rounded-full bg-accent transition-[width] duration-1000 ease-linear" style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }} />
        </div>
      )}
      <span className="text-[12px] text-muted">
        {STATE_LABEL[status.state]}
        {showClock && <span className="ml-1 font-semibold tabular-nums text-ink">{formatClock(status.remainingMs)}</span>}
      </span>
    </div>
  );
}
