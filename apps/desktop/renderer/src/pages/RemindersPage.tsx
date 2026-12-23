import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, BellRing, EyeOff, Moon, Pause, Play, Plus, RotateCcw, Shuffle, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { IntervalReminder, ReminderRuntimeStatus } from "@shared/contracts";
import { getSnapshot, hasDesktopRuntime, updateSettings } from "@/lib/api";
import { PageHeader } from "@/components/PageHeader";
import { DesktopOnlyNotice, Switch, formatClock } from "@/components/ui";
import { TimeField } from "@/components/DateTimeFields";
import { ringFraction, shortLeft } from "@/lib/reminderRing";

const DAYS = [
  { short: "S", name: "Sunday" },
  { short: "M", name: "Monday" },
  { short: "T", name: "Tuesday" },
  { short: "W", name: "Wednesday" },
  { short: "T", name: "Thursday" },
  { short: "F", name: "Friday" },
  { short: "S", name: "Saturday" }
];

const isRandom = (item: IntervalReminder) => item.maxIntervalMinutes !== 0;
const maxInvalid = (item: IntervalReminder) => isRandom(item) && (item.maxIntervalMinutes <= item.intervalMinutes || item.maxIntervalMinutes > 1440);
const isValid = (item: IntervalReminder) => item.title.trim().length > 0 && item.intervalMinutes >= 1 && item.intervalMinutes <= 1440 && !maxInvalid(item);

export function RemindersPage() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const settings = data?.settings;
  const saved = settings?.intervalReminders;
  const [draft, setDraft] = useState<IntervalReminder[]>([]);
  const [statuses, setStatuses] = useState<ReminderRuntimeStatus[]>([]);
  /** Asked for after a button press, so the button shows its new state without waiting for the next second. */
  const refreshStatuses = () => void window.tt?.reminders.status().then(setStatuses).catch(() => undefined);
  const desktop = hasDesktopRuntime();
  const save = useMutation({ mutationFn: updateSettings, onSuccess: () => qc.invalidateQueries({ queryKey: ["snapshot"] }) });
  const savedJson = useMemo(() => JSON.stringify(saved ?? []), [saved]);
  const draftJson = JSON.stringify(draft);

  // Take server data on first load and whenever it changes, unless there are local edits in flight.
  const syncedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!saved) return;
    setDraft((current) => (syncedRef.current === null || JSON.stringify(current) === syncedRef.current ? saved : current));
    syncedRef.current = savedJson;
  }, [saved, savedJson]);

  // Autosave shortly after edits stop, once every reminder is valid.
  useEffect(() => {
    if (!saved || draftJson === savedJson || !draft.every(isValid)) return;
    const handle = window.setTimeout(() => save.mutate({ intervalReminders: draft }), 600);
    return () => window.clearTimeout(handle);
  }, [draftJson, savedJson]);

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    const load = () => window.tt?.reminders.status().then((next) => { if (alive) setStatuses(next); }).catch(() => undefined);
    void load();
    const handle = window.setInterval(load, 1000);
    return () => {
      alive = false;
      window.clearInterval(handle);
    };
  }, [desktop]);

  const update = (id: string, patch: Partial<IntervalReminder>) => setDraft((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  const savedIds = new Set((saved ?? []).map((item) => item.id));

  function addReminder() {
    setDraft((current) => [...current, { id: `rem-${Date.now().toString(36)}`, title: "New reminder", message: "", intervalMinutes: 30, maxIntervalMinutes: 0, enabled: true, onlyWhenActive: true, activeStart: "", activeEnd: "", days: [] }]);
  }

  return (
    <div className="h-full overflow-auto p-5">
      <PageHeader title="Reminders">
        {save.isPending && <span className="text-[12px] text-muted">Saving...</span>}
        {save.isError && <span className="text-[12px] text-urgent" title={save.error.message}>Not saved</span>}
        <label className="flex items-center gap-2 rounded-[10px] border border-line px-3 py-1.5 text-[13px]" title="Alerts stay off screen shares and recordings">
          <EyeOff size={15} className="text-muted" />
          Hide in screen share
          <Switch label="Hide alerts in screen share" checked={settings?.hideAlertsFromCapture !== false} onChange={(value) => save.mutate({ hideAlertsFromCapture: value })} />
        </label>
        <button className="focus-ring inline-flex h-9 items-center gap-2 rounded-[10px] bg-accent px-3 text-[13px] font-semibold text-surface hover:opacity-90" onClick={addReminder}>
          <Plus size={15} /> New
        </button>
      </PageHeader>

      {!desktop && <DesktopOnlyNotice />}

      <div className="max-w-[880px] space-y-3">
        {draft.map((reminder) => (
          <ReminderCard
            key={reminder.id}
            reminder={reminder}
            status={savedIds.has(reminder.id) ? statuses.find((item) => item.id === reminder.id) : undefined}
            canRun={desktop && savedIds.has(reminder.id)}
            onChange={(patch) => update(reminder.id, patch)}
            onDelete={() => setDraft((current) => current.filter((item) => item.id !== reminder.id))}
            onRefresh={refreshStatuses}
          />
        ))}
        {!draft.length && saved && (
          <button className="focus-ring flex w-full items-center justify-center gap-2 rounded-[14px] border border-dashed border-line p-8 text-[13px] text-muted hover:border-accent/60 hover:text-accent" onClick={addReminder}>
            <Plus size={15} /> Add a reminder
          </button>
        )}
      </div>
    </div>
  );
}

function ReminderCard({ reminder, status, canRun, onChange, onDelete, onRefresh }: { reminder: IntervalReminder; status?: ReminderRuntimeStatus; canRun: boolean; onChange: (patch: Partial<IntervalReminder>) => void; onDelete: () => void; onRefresh: () => void }) {
  const held = Boolean(status?.held);
  const titleInvalid = !reminder.title.trim();
  const intervalInvalid = reminder.intervalMinutes < 1 || reminder.intervalMinutes > 1440;
  const random = isRandom(reminder);
  const rangeInvalid = maxInvalid(reminder);
  const hasHours = Boolean(reminder.activeStart || reminder.activeEnd);
  return (
    <section className={`rounded-[14px] border border-line bg-panel px-4 py-3 shadow-panel transition ${reminder.enabled ? "" : "opacity-60"}`}>
      <div className="flex items-center gap-3">
        <Switch label={reminder.enabled ? "Turn off" : "Turn on"} checked={reminder.enabled} onChange={(enabled) => onChange({ enabled })} />
        <input
          className={`min-w-0 flex-1 rounded-[8px] border bg-transparent px-2 py-1 text-[15px] font-semibold outline-none transition hover:border-line focus:border-accent ${titleInvalid ? "border-urgent" : "border-transparent"}`}
          value={reminder.title}
          maxLength={120}
          onChange={(event) => onChange({ title: event.target.value })}
          aria-label="Title"
          aria-invalid={titleInvalid}
        />
        <StatusRing status={reminder.enabled ? status : undefined} />
        <div className="flex items-center">
          <IconButton label={held ? "Resume" : "Pause"} disabled={!canRun || !reminder.enabled} onClick={() => void window.tt?.reminders.hold(reminder.id, !held).then(onRefresh)}>{held ? <Play size={14} /> : <Pause size={14} />}</IconButton>
          <IconButton label="Show now" disabled={!canRun} onClick={() => void window.tt?.reminders.test(reminder.id)}><Bell size={14} /></IconButton>
          <IconButton label="Restart countdown" disabled={!canRun} onClick={() => void window.tt?.reminders.restart(reminder.id).then(onRefresh)}><RotateCcw size={14} /></IconButton>
          <IconButton label="Delete" danger onClick={onDelete}><Trash2 size={14} /></IconButton>
        </div>
      </div>

      <input
        className="mt-1 w-full rounded-[8px] border border-transparent bg-transparent px-2 py-1 pl-[58px] text-[13px] text-muted outline-none transition placeholder:text-muted/60 hover:border-line focus:border-accent focus:text-ink"
        value={reminder.message}
        maxLength={1000}
        placeholder="Message"
        onChange={(event) => onChange({ message: event.target.value })}
        aria-label="Message"
      />

      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2 pl-[58px] text-[13px]">
        <label className="flex items-center gap-2">
          <span className="text-muted">Every</span>
          <input
            className={`input w-[64px] px-2 py-1 text-center tabular-nums ${intervalInvalid ? "border-urgent" : ""}`}
            type="number"
            min={1}
            max={1440}
            value={reminder.intervalMinutes || ""}
            onChange={(event) => onChange({ intervalMinutes: Math.round(Number(event.target.value) || 0) })}
            aria-label="Interval in minutes"
            aria-invalid={intervalInvalid}
          />
          {random && (
            <>
              <span className="text-muted">–</span>
              <input
                className={`input w-[64px] px-2 py-1 text-center tabular-nums ${rangeInvalid ? "border-urgent" : ""}`}
                type="number"
                min={2}
                max={1440}
                value={reminder.maxIntervalMinutes > 0 ? reminder.maxIntervalMinutes : ""}
                onChange={(event) => onChange({ maxIntervalMinutes: Math.round(Number(event.target.value) || 0) || -1 })}
                aria-label="Longest interval in minutes"
                aria-invalid={rangeInvalid}
              />
            </>
          )}
          <span className="text-muted">min</span>
        </label>
        <button
          className={`focus-ring -ml-3 inline-flex h-7 w-7 items-center justify-center rounded-full transition ${random ? "bg-accent/20 text-accent" : "text-muted hover:bg-surface hover:text-ink"}`}
          aria-pressed={random}
          aria-label="Random time"
          title="Random time"
          onClick={() => onChange({ maxIntervalMinutes: random ? 0 : Math.min(1440, Math.max(reminder.intervalMinutes, 1) * 2) })}
        >
          <Shuffle size={14} />
        </button>

        <div className="flex gap-1" role="group" aria-label="Days">
          {DAYS.map((day, index) => {
            const on = !reminder.days.length || reminder.days.includes(index);
            return (
              <button
                key={day.name}
                className={`focus-ring h-7 w-7 rounded-full text-[12px] font-medium transition ${on ? "bg-accent/20 text-accent" : "text-muted hover:bg-surface"}`}
                aria-pressed={on}
                aria-label={day.name}
                title={day.name}
                onClick={() => {
                  const current = reminder.days.length ? reminder.days : [0, 1, 2, 3, 4, 5, 6];
                  const next = on ? current.filter((value) => value !== index) : [...current, index].sort((a, b) => a - b);
                  if (!next.length) return;
                  onChange({ days: next.length === 7 ? [] : next });
                }}
              >
                {day.short}
              </button>
            );
          })}
        </div>

        {hasHours ? (
          <div className="flex items-center gap-1">
            <TimeField className="w-[116px]" inputClassName="py-1 text-[13px]" label="From" step={30} value={reminder.activeStart} onChange={(activeStart) => onChange({ activeStart })} />
            <span className="text-muted">–</span>
            <TimeField className="w-[116px]" inputClassName="py-1 text-[13px]" label="Until" step={30} value={reminder.activeEnd} onChange={(activeEnd) => onChange({ activeEnd })} />
            <IconButton label="All day" onClick={() => onChange({ activeStart: "", activeEnd: "" })}><X size={13} /></IconButton>
          </div>
        ) : (
          <button className="focus-ring whitespace-nowrap rounded-full border border-line px-3 py-1 text-[12px] text-muted hover:border-accent/50 hover:text-ink" onClick={() => onChange({ activeStart: "09:00", activeEnd: "18:00" })} title="Set active hours">
            All day
          </button>
        )}

        <label className="ml-auto flex items-center gap-2 whitespace-nowrap" title="Pause while locked or away">
          <span className="text-muted">Active time only</span>
          <Switch label="Active time only" checked={reminder.onlyWhenActive} onChange={(onlyWhenActive) => onChange({ onlyWhenActive })} />
        </label>
      </div>
    </section>
  );
}

const RING = { size: 40, stroke: 4 };

/** Where a reminder is right now: a ring that fills as its wait goes by, with the time left beside it. */
function StatusRing({ status }: { status?: ReminderRuntimeStatus }) {
  if (!status || status.state === "disabled") return null;
  const text = {
    counting: formatClock(status.remainingMs),
    snoozed: `Snoozed ${formatClock(status.remainingMs)}`,
    paused: "Paused",
    alert: "Now",
    "off-hours": "Off hours",
    muted: "Muted",
    disabled: ""
  }[status.state];
  const live = status.state === "counting" || status.state === "alert";
  const radius = (RING.size - RING.stroke) / 2;
  const around = 2 * Math.PI * radius;
  const fraction = ringFraction(status);
  const inside = {
    counting: <span className="text-[11px] font-semibold tabular-nums">{shortLeft(status.remainingMs)}</span>,
    snoozed: <span className="text-[11px] font-semibold tabular-nums">{shortLeft(status.remainingMs)}</span>,
    paused: <Pause size={13} />,
    alert: <BellRing size={14} />,
    "off-hours": <Moon size={13} />,
    muted: <BellOff size={13} />,
    disabled: null
  }[status.state];
  return (
    <span className={`flex shrink-0 items-center gap-2 ${live ? "text-accent" : "text-muted"}`} role="status" aria-label={text}>
      <span className="relative inline-flex items-center justify-center" style={{ width: RING.size, height: RING.size }}>
        <svg width={RING.size} height={RING.size} className={`-rotate-90 ${status.state === "alert" ? "rec-dot" : ""}`} aria-hidden="true">
          <circle cx={RING.size / 2} cy={RING.size / 2} r={radius} fill="none" strokeWidth={RING.stroke} className="stroke-line" strokeDasharray={status.state === "snoozed" ? "2 4" : undefined} />
          <circle
            cx={RING.size / 2}
            cy={RING.size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={RING.stroke}
            strokeLinecap="round"
            strokeDasharray={around}
            strokeDashoffset={around * (1 - fraction)}
            opacity={fraction > 0 ? 1 : 0}
            style={{ transition: "stroke-dashoffset 1s linear" }}
          />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center">{inside}</span>
      </span>
      <span className="min-w-[44px] text-[12px] tabular-nums">{text}</span>
    </span>
  );
}

function IconButton({ label, danger, disabled, onClick, children }: { label: string; danger?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      className={`focus-ring inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-muted transition disabled:opacity-30 ${danger ? "hover:bg-urgent/10 hover:text-urgent" : "hover:bg-surface hover:text-ink"}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
    >
      {children}
    </button>
  );
}
