import { useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { addHours, addMonths, format } from "date-fns";
import { AlertCircle, Check, LoaderCircle, Repeat2, Trash2, X } from "lucide-react";
import type { RecurrenceRule, TimePeriod } from "@shared/contracts";
import { timezones } from "@/lib/timezones";
import { dateInputValue, timeInputValue, zonedWallTimeToUtc } from "@/lib/datetime";
import { RichTextEditor } from "@/components/RichTextEditor";
import { normalizeEditorHtml } from "@/lib/richText";
import { durationLabel, shiftWallTime, wallMinutesBetween } from "@/lib/timeline";
import { dateOfKey } from "@/lib/pickers";
import { DateField, Stepper, TimeField } from "@/components/DateTimeFields";
import { Kbd } from "@/components/ui";

type RepeatFrequency = RecurrenceRule["frequency"];
type Scope = "this" | "following" | "series";

type PeriodDraft = {
  title: string;
  description: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  sourceTimezone: string;
  category: string;
  color: string;
  notes: string;
  repeat: RepeatFrequency;
  repeatInterval: number;
  repeatWeekdays: number[];
  repeatMonthRule: string;
  repeatStartsOn: string;
  repeatEndsOn: string;
  repeatCount: number | "";
};

export type PeriodSave = { id?: string; title: string; description: string | null; startAtUtc: string; endAtUtc: string; sourceTimezone: string; category: string; color: string; notes: string | null; recurrenceRule: RecurrenceRule | null; recurrenceEditScope?: Scope };

type Props = {
  open: boolean;
  period: TimePeriod | null;
  defaultTimezone: string;
  /** When a new period should start (the day being looked at, or the time that was double-clicked). */
  defaultStart?: Date | null;
  /** The save is on its way to the service. */
  saving?: boolean;
  /** Why the last save failed, in the service's words. */
  saveError?: string;
  onOpenChange: (open: boolean) => void;
  onSave: (payload: PeriodSave) => void;
  onDelete?: (id: string, scope?: Scope) => void;
};

type FieldErrors = { title?: string; time?: string; repeat?: string };
type Footer = "actions" | "save-scope" | "delete-scope" | "discard";

const COLORS = ["#2563eb", "#0ea5e9", "#10b981", "#84cc16", "#f59e0b", "#ef4444", "#ec4899", "#8b5cf6", "#64748b"];
const DURATIONS = [15, 30, 45, 60, 90, 120];
const REPEATS: Array<{ value: RepeatFrequency; label: string; unit?: [string, string] }> = [
  { value: "none", label: "None" },
  { value: "daily", label: "Daily", unit: ["day", "days"] },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Weekly", unit: ["week", "weeks"] },
  { value: "monthly", label: "Monthly", unit: ["month", "months"] }
];

export function PeriodEditor({ open, period, defaultTimezone, defaultStart, saving = false, saveError = "", onOpenChange, onSave, onDelete }: Props) {
  const initial = useMemo(() => makeDraft(period, defaultTimezone, defaultStart ?? null), [period, defaultTimezone, defaultStart]);
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [footer, setFooter] = useState<Footer>("actions");
  const [shake, setShake] = useState(0);
  // Bumped each time the dialog opens so the editors reload the period's text.
  const [editorSession, setEditorSession] = useState(0);
  const titleRef = useRef<HTMLInputElement>(null);
  const repeatRef = useRef<HTMLDivElement>(null);
  /** The repeat settings open below the fold; bring them into view once they are drawn. */
  const revealRepeat = () => window.setTimeout(() => repeatRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 60);
  const timeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setEditorSession((current) => current + 1);
    setDraft(initial);
    setErrors({});
    setFooter("actions");
  }, [open, initial]);

  const dirty = useMemo(() => !sameDraft(draft, initial), [draft, initial]);
  const minutes = wallMinutesBetween(draft.startDate, draft.startTime, draft.endDate, draft.endTime);
  const repeat = REPEATS.find((item) => item.value === draft.repeat) ?? REPEATS[0];
  const ends = draft.repeatCount ? "after" : draft.repeatEndsOn ? "on" : "never";

  function change(patch: Partial<PeriodDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    // A message goes away as soon as its field is touched again.
    setErrors((current) => ({
      title: "title" in patch ? undefined : current.title,
      time: ["startDate", "startTime", "endDate", "endTime"].some((key) => key in patch) ? undefined : current.time,
      repeat: ["repeat", "repeatWeekdays", "repeatInterval"].some((key) => key in patch) ? undefined : current.repeat
    }));
    if (footer !== "actions") setFooter("actions");
  }

  /** Moving the start keeps the length, so the end follows it. */
  function changeStart(patch: { startDate?: string; startTime?: string }) {
    const next = { startDate: patch.startDate ?? draft.startDate, startTime: patch.startTime ?? draft.startTime };
    const end = minutes !== null && minutes > 0 ? shiftWallTime(next.startDate, next.startTime, minutes) : null;
    change(end ? { ...next, endDate: end.date, endTime: end.time } : next);
  }

  function setDuration(length: number) {
    const end = shiftWallTime(draft.startDate, draft.startTime, length);
    if (end) change({ endDate: end.date, endTime: end.time });
  }

  function validate(): FieldErrors {
    const found: FieldErrors = {};
    if (!draft.title.trim()) found.title = "Give the period a title";
    if (minutes === null) found.time = "Fill in both the start and the end";
    else if (minutes <= 0) found.time = "The end has to be after the start";
    if (draft.repeat === "weekly" && !draft.repeatWeekdays.length) found.repeat = "Pick at least one day";
    return found;
  }

  function submit() {
    if (saving) return;
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length) {
      setShake((count) => count + 1);
      setFooter("actions");
      // Take the user to the first thing that needs fixing.
      if (found.title) titleRef.current?.focus();
      else if (found.time) timeRef.current?.querySelector<HTMLElement>("input, button")?.focus();
      (found.title ? titleRef.current : timeRef.current)?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    if (period?.recurrenceRule) return setFooter("save-scope");
    saveWithScope("series");
  }

  function saveWithScope(scope: Scope) {
    const timezone = draft.sourceTimezone.trim() || defaultTimezone;
    setFooter("actions");
    onSave({
      id: period?.id,
      title: draft.title.trim(),
      // An update reads null as "not changed"; what was emptied is sent empty.
      description: normalizeEditorHtml(draft.description) ?? (period ? "" : null),
      startAtUtc: zonedWallTimeToUtc(draft.startDate, draft.startTime, timezone),
      endAtUtc: zonedWallTimeToUtc(draft.endDate, draft.endTime, timezone),
      sourceTimezone: timezone,
      category: draft.category.trim() || "Work",
      color: draft.color,
      notes: normalizeEditorHtml(draft.notes) ?? (period ? "" : null),
      recurrenceRule: draft.repeat === "none" ? null : {
        frequency: draft.repeat,
        intervalCount: Math.max(1, Number(draft.repeatInterval) || 1),
        weekdays: draft.repeat === "weekly" ? draft.repeatWeekdays : [],
        monthRule: draft.repeat === "monthly" ? draft.repeatMonthRule || null : null,
        startsOn: draft.repeatStartsOn || draft.startDate,
        endsOn: draft.repeatEndsOn || null,
        occurrenceCount: draft.repeatCount ? Number(draft.repeatCount) : null
      },
      recurrenceEditScope: scope
    });
  }

  /** Closing with unsaved changes asks first, so a stray click outside never throws work away. */
  function requestClose() {
    if (saving) return;
    if (dirty && footer !== "discard") return setFooter("discard");
    onOpenChange(false);
  }

  const resetKey = `${period?.id ?? "new"}:${editorSession}`;
  return (
    <Dialog.Root open={open} onOpenChange={(next) => (next ? onOpenChange(true) : requestClose())}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content
          className="anim-panel fixed bottom-5 right-5 top-5 z-50 flex w-[460px] flex-col overflow-hidden rounded-[16px] border border-line bg-panel shadow-[0_24px_60px_rgba(0,0,0,.45)]"
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            // While it asks something, Esc takes back the question and not the whole editor.
            if (footer === "actions") return;
            event.preventDefault();
            setFooter("actions");
          }}
          onKeyDown={(event) => {
            // Enter still held down from asking must not answer.
            if (event.key === "Enter" && event.repeat && event.target instanceof HTMLButtonElement) event.preventDefault();
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              submit();
            }
          }}
        >
          <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
            <span className="h-5 w-1.5 shrink-0 rounded-full transition-colors" style={{ background: draft.color }} aria-hidden="true" />
            <Dialog.Title className="min-w-0 flex-1 truncate text-[16px] font-semibold">{period ? "Edit period" : "New period"}</Dialog.Title>
            <button type="button" className="focus-ring rounded-[9px] p-1.5 text-muted transition hover:bg-surface hover:text-ink" onClick={requestClose} aria-label="Close"><X size={16} /></button>
          </div>

          <fieldset className="scroll-smooth-ui min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-5 disabled:opacity-70" disabled={saving}>
            <div key={`title-${shake}`} className={errors.title && shake ? "anim-shake" : ""}>
              <Field label="Title" error={errors.title}>
                <input
                  ref={titleRef}
                  className="input text-[15px] font-medium"
                  value={draft.title}
                  placeholder="What is this time for?"
                  maxLength={200}
                  aria-invalid={Boolean(errors.title)}
                  onChange={(event) => change({ title: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
                      event.preventDefault();
                      submit();
                    }
                  }}
                  autoFocus
                />
              </Field>
            </div>

            <div ref={timeRef} key={`time-${shake}`} className={errors.time && shake ? "anim-shake" : ""}>
              <div className="grid grid-cols-[minmax(0,1fr)_136px] gap-x-3 gap-y-2">
                <Field label="Starts"><DateField label="Start date" value={draft.startDate} invalid={Boolean(errors.time)} onChange={(startDate) => changeStart({ startDate })} /></Field>
                <Field label="Time" hideLabel="Start time"><TimeField label="Start time" value={draft.startTime} invalid={Boolean(errors.time)} onChange={(startTime) => changeStart({ startTime })} /></Field>
                <Field label="Ends"><DateField label="End date" value={draft.endDate} min={draft.startDate} invalid={Boolean(errors.time)} onChange={(endDate) => change({ endDate })} /></Field>
                <Field label="Time" hideLabel="End time"><TimeField label="End time" value={draft.endTime} after={draft.endDate === draft.startDate ? draft.startTime : null} invalid={Boolean(errors.time)} onChange={(endTime) => change({ endTime })} /></Field>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Length">
                {DURATIONS.map((length) => (
                  <button
                    key={length}
                    type="button"
                    className={`focus-ring rounded-full border px-2.5 py-1 text-[12px] transition ${minutes === length ? "border-accent bg-accent/15 font-semibold text-accent" : "border-line text-muted hover:border-muted hover:text-ink"}`}
                    aria-pressed={minutes === length}
                    onClick={() => setDuration(length)}
                  >
                    {durationLabel(length)}
                  </button>
                ))}
                {minutes !== null && minutes > 0 && !DURATIONS.includes(minutes) && <span className="anim-fade rounded-full border border-accent bg-accent/15 px-2.5 py-1 text-[12px] font-semibold text-accent">{durationLabel(minutes)}</span>}
              </div>
              <ErrorText message={errors.time} />
            </div>

            <div className="grid grid-cols-[128px_minmax(0,1fr)] gap-3">
              <Field label="Category"><input className="input" value={draft.category} maxLength={60} onChange={(event) => change({ category: event.target.value })} /></Field>
              <div className="text-[13px] font-medium text-muted">
                <span className="mb-1 block">Color</span>
                <div className="flex h-[38px] items-center gap-1" role="group" aria-label="Color">
                  {COLORS.map((color) => {
                    const active = draft.color.toLowerCase() === color;
                    return (
                      <button key={color} type="button" className={`focus-ring flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full transition hover:scale-110 ${active ? "ring-2 ring-ink ring-offset-1 ring-offset-[hsl(var(--panel))]" : ""}`} style={{ background: color }} aria-label={color} aria-pressed={active} onClick={() => change({ color })}>
                        {active && <Check size={13} className="text-white" strokeWidth={3} />}
                      </button>
                    );
                  })}
                  <label className="focus-within:outline-accent relative h-[22px] w-[22px] shrink-0 cursor-pointer overflow-hidden rounded-full border border-line focus-within:outline focus-within:outline-2 focus-within:outline-offset-2" title="Custom color" style={{ background: "conic-gradient(#ef4444, #f59e0b, #84cc16, #0ea5e9, #8b5cf6, #ec4899, #ef4444)" }}>
                    <input className="absolute inset-0 h-full w-full cursor-pointer opacity-0" type="color" value={draft.color} aria-label="Custom color" onChange={(event) => change({ color: event.target.value })} />
                  </label>
                </div>
              </div>
            </div>

            <div>
              <div className="text-[13px] font-medium text-muted">
                <span className="mb-1 block">Repeat</span>
                <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Repeat">
                  {REPEATS.map((item) => {
                    const active = draft.repeat === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        className={`focus-ring rounded-[9px] border px-1 py-1.5 text-[12px] transition ${active ? "border-accent bg-accent/15 font-semibold text-ink" : "border-line text-muted hover:border-muted hover:text-ink"}`}
                        aria-pressed={active}
                        onClick={() => {
                          // Weekly starts on the weekday the period is on, so there is nothing to fill in.
                          const weekday = dateOfKey(draft.startDate)?.getDay();
                          change(item.value === "weekly" && !draft.repeatWeekdays.length && weekday !== undefined ? { repeat: item.value, repeatWeekdays: [weekday] } : { repeat: item.value });
                          revealRepeat();
                        }}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {draft.repeat !== "none" && (
                <div ref={repeatRef} className="anim-rise mt-2 scroll-mb-3 divide-y divide-line rounded-[12px] border border-line bg-surface/60">
                  {repeat.unit && (
                    <RepeatRow label="Every">
                      <Stepper label="Repeat interval" value={Math.max(1, Number(draft.repeatInterval) || 1)} onChange={(repeatInterval) => change({ repeatInterval })} />
                      <span className="text-[13px] text-ink">{repeat.unit[Number(draft.repeatInterval) > 1 ? 1 : 0]}</span>
                    </RepeatRow>
                  )}
                  {draft.repeat === "weekly" && (
                    <RepeatRow label="On" error={errors.repeat}>
                      <WeekdayPicker value={draft.repeatWeekdays} onChange={(repeatWeekdays) => change({ repeatWeekdays })} />
                    </RepeatRow>
                  )}
                  {draft.repeat === "monthly" && (
                    <RepeatRow label="On">
                      <MonthRulePicker value={draft.repeatMonthRule} startDate={draft.startDate} onChange={(repeatMonthRule) => change({ repeatMonthRule })} />
                    </RepeatRow>
                  )}
                  <RepeatRow label="Starts">
                    <DateField className="w-[176px]" label="Repeat starts" display="MMM d, yyyy" value={draft.repeatStartsOn || draft.startDate} onChange={(repeatStartsOn) => change({ repeatStartsOn })} />
                  </RepeatRow>
                  <RepeatRow label="Ends">
                    <div className="inline-flex shrink-0 overflow-hidden rounded-[10px] border border-line" role="group" aria-label="Repeat ends">
                      {([["never", "Never"], ["on", "On date"], ["after", "After"]] as const).map(([mode, text]) => (
                        <button
                          key={mode}
                          type="button"
                          className={`focus-ring border-l border-line px-2.5 py-1.5 text-[12px] transition first:border-l-0 ${ends === mode ? "bg-accent/15 font-semibold text-ink" : "text-muted hover:bg-panel hover:text-ink"}`}
                          aria-pressed={ends === mode}
                          onClick={() => change(mode === "never" ? { repeatEndsOn: "", repeatCount: "" } : mode === "on" ? { repeatEndsOn: draft.repeatEndsOn || defaultRepeatEnd(draft), repeatCount: "" } : { repeatCount: draft.repeatCount || 10, repeatEndsOn: "" })}
                          onPointerUp={revealRepeat}
                        >
                          {text}
                        </button>
                      ))}
                    </div>
                    {ends === "on" && <DateField className="anim-fade w-[150px]" label="Repeat until" display="MMM d, yyyy" align="end" value={draft.repeatEndsOn} min={draft.repeatStartsOn || draft.startDate} onChange={(repeatEndsOn) => change({ repeatEndsOn })} />}
                    {ends === "after" && (
                      <span className="anim-fade inline-flex items-center gap-2 text-[13px] text-ink">
                        <Stepper label="Number of times" value={Number(draft.repeatCount) || 1} max={999} onChange={(repeatCount) => change({ repeatCount })} />
                        {Number(draft.repeatCount) === 1 ? "time" : "times"}
                      </span>
                    )}
                  </RepeatRow>
                  <div className="flex items-center gap-2 px-3 py-2 text-[12px] font-normal text-muted">
                    <Repeat2 size={13} className="shrink-0 text-accent" />
                    <span className="min-w-0">{repeatSummary(draft)}</span>
                  </div>
                </div>
              )}
            </div>

            <RichField label="Description">
              <RichTextEditor compact label="Description" placeholder="Description" value={period?.description ?? null} resetKey={resetKey} onChange={(html) => change({ description: html })} />
            </RichField>
            <RichField label="Notes">
              <RichTextEditor compact label="Notes" placeholder="Notes" value={period?.notes ?? null} resetKey={resetKey} onChange={(html) => change({ notes: html })} />
            </RichField>
            <Field label="Timezone">
              <select className="input" value={draft.sourceTimezone} onChange={(event) => change({ sourceTimezone: event.target.value })}>
                {timezones.map((timezone) => <option key={timezone} value={timezone}>{timezone}</option>)}
              </select>
            </Field>
          </fieldset>

          {saveError && !saving && (
            <div className="anim-rise flex items-start gap-2 border-t border-urgent/30 bg-urgent/10 px-5 py-2.5 text-[13px] text-urgent" role="alert">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <span className="min-w-0 break-words">{saveError}</span>
            </div>
          )}

          <div className="border-t border-line bg-panel px-5 py-3.5">
            {footer === "actions" && (
              <div className="flex items-center gap-2">
                {period && onDelete && (
                  <button type="button" className="focus-ring inline-flex items-center gap-1.5 rounded-[10px] px-2.5 py-2 text-[13px] text-urgent transition hover:bg-urgent/10 disabled:opacity-50" disabled={saving} onClick={() => (period.recurrenceRule ? setFooter("delete-scope") : onDelete(period.id, "series"))}>
                    <Trash2 size={14} /> Delete
                  </button>
                )}
                <span className="flex-1" />
                <button type="button" className="focus-ring rounded-[10px] border border-line px-3.5 py-2 text-[13px] transition hover:bg-surface disabled:opacity-50" disabled={saving} onClick={requestClose}>Cancel</button>
                <button type="button" className="focus-ring inline-flex min-w-[92px] items-center justify-center gap-2 rounded-[10px] bg-accent px-3.5 py-2 text-[13px] font-semibold text-surface transition hover:brightness-110 disabled:opacity-80" disabled={saving} onClick={submit} title="Ctrl+Enter">
                  {saving ? <><LoaderCircle size={15} className="anim-spin" /> Saving</> : period ? "Save" : "Add period"}
                </button>
              </div>
            )}
            {footer === "save-scope" && (
              <ScopeChoice title="Save changes to" tone="accent" onPick={saveWithScope} onBack={() => setFooter("actions")} />
            )}
            {footer === "delete-scope" && period && onDelete && (
              <ScopeChoice title="Delete" tone="urgent" onPick={(scope) => onDelete(period.id, scope)} onBack={() => setFooter("actions")} />
            )}
            {footer === "discard" && (
              <div className="anim-rise flex items-center gap-2">
                <span className="min-w-0 flex-1 text-[13px] font-medium">Discard your changes?</span>
                <button type="button" className="focus-ring rounded-[10px] border border-line px-3.5 py-2 text-[13px] transition hover:bg-surface" onClick={() => setFooter("actions")}>Keep editing <Kbd>Esc</Kbd></button>
                <button type="button" className="focus-ring inline-flex items-center gap-2 rounded-[10px] bg-urgent px-3.5 py-2 text-[13px] font-semibold text-white transition hover:brightness-110" onClick={() => onOpenChange(false)} autoFocus>Discard <Kbd>Enter</Kbd></button>
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** For a repeating period: this one, this and the ones after it, or all of them. */
function ScopeChoice({ title, tone, onPick, onBack }: { title: string; tone: "accent" | "urgent"; onPick: (scope: Scope) => void; onBack: () => void }) {
  const strong = tone === "accent" ? "bg-accent font-semibold text-surface" : "bg-urgent font-semibold text-white";
  return (
    <div className="anim-rise">
      <div className="mb-2 flex items-center justify-between text-[13px] font-medium">
        {title}
        <button type="button" className="focus-ring rounded-[8px] px-2 py-1 text-[12px] font-normal text-muted transition hover:bg-surface hover:text-ink" onClick={onBack}>Back <Kbd>Esc</Kbd></button>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <button type="button" className="focus-ring rounded-[10px] border border-line px-2 py-2 text-[13px] transition hover:bg-surface" onClick={() => onPick("this")} autoFocus>Only this one <Kbd>Enter</Kbd></button>
        <button type="button" className="focus-ring rounded-[10px] border border-line px-2 py-2 text-[13px] transition hover:bg-surface" onClick={() => onPick("following")}>This and later</button>
        <button type="button" className={`focus-ring rounded-[10px] px-2 py-2 text-[13px] transition hover:brightness-110 ${strong}`} onClick={() => onPick("series")}>All of them</button>
      </div>
    </div>
  );
}

function ErrorText({ message }: { message?: string }) {
  if (!message) return null;
  return <span className="anim-rise mt-1.5 flex items-center gap-1.5 text-[12px] font-normal text-urgent" role="alert"><AlertCircle size={13} className="shrink-0" />{message}</span>;
}

function Field({ label, hideLabel, error, children }: { label: string; hideLabel?: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="block text-[13px] font-medium text-muted">
      <span className={`mb-1 block ${hideLabel ? "invisible" : ""}`} aria-hidden={hideLabel ? true : undefined}>{label}</span>
      {hideLabel && <span className="sr-only">{hideLabel}</span>}
      {children}
      <ErrorText message={error} />
    </label>
  );
}

/** Like Field, but not a <label>: clicking toolbar buttons must not move focus into the text. */
function RichField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="block text-[13px] font-medium text-muted">
      <span className="mb-1 block">{label}</span>
      {children}
    </div>
  );
}

/** One line of the repeat settings: what it is on the left, the control on the right. */
function RepeatRow({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[52px_minmax(0,1fr)] items-start gap-3 px-3 py-2.5">
      <span className="pt-[7px] text-[13px] font-medium text-muted">{label}</span>
      <div className="min-w-0">
        <div className="flex min-h-[34px] flex-wrap items-center gap-2">{children}</div>
        <ErrorText message={error} />
      </div>
    </div>
  );
}

const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const NTH_NAMES: Record<string, string> = { "1": "first", "2": "second", "3": "third", "4": "fourth", "-1": "last" };

function WeekdayPicker({ value, onChange }: { value: number[]; onChange: (value: number[]) => void }) {
  return (
    <div className="flex gap-1.5" role="group" aria-label="Repeat on">
      {DAY_LETTERS.map((letter, index) => {
        const active = value.includes(index);
        return <button key={index} type="button" className={`focus-ring h-[30px] w-[30px] rounded-full border text-[12px] transition ${active ? "border-accent bg-accent font-semibold text-surface" : "border-line text-ink hover:border-muted hover:bg-panel"}`} aria-pressed={active} aria-label={DAY_NAMES[index]} title={DAY_NAMES[index]} onClick={() => onChange(active ? value.filter((item) => item !== index) : [...value, index].sort())}>{letter}</button>;
      })}
    </div>
  );
}

/** The monthly choices that fit the period's own date: that day of the month, or that weekday of the month. */
function monthRuleChoices(startDate: string, current: string) {
  const start = dateOfKey(startDate);
  const choices: Array<{ value: string; label: string }> = [{ value: "", label: start ? `Day ${start.getDate()}` : "The same date" }];
  if (start) {
    const weekday = start.getDay();
    const nth = Math.ceil(start.getDate() / 7);
    const lastDay = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    if (nth <= 4) choices.push({ value: makeMonthRule(nth, weekday), label: monthRuleLabel(makeMonthRule(nth, weekday)) });
    if (start.getDate() + 7 > lastDay) choices.push({ value: makeMonthRule(-1, weekday), label: monthRuleLabel(makeMonthRule(-1, weekday)) });
  }
  // A rule saved earlier that no longer matches the date is still offered, so it is never lost silently.
  if (current && !choices.some((choice) => choice.value === current)) choices.push({ value: current, label: monthRuleLabel(current) });
  return choices;
}

function monthRuleLabel(rule: string) {
  const parsed = parseMonthRule(rule);
  if (parsed.mode !== "nth") return "The same date";
  const name = NTH_NAMES[String(parsed.nth)];
  return `${name[0].toUpperCase()}${name.slice(1)} ${DAY_NAMES[parsed.weekday]}`;
}

function MonthRulePicker({ value, startDate, onChange }: { value: string; startDate: string; onChange: (value: string) => void }) {
  const current = parseMonthRule(value).mode === "nth" ? value : "";
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Monthly on">
      {monthRuleChoices(startDate, current).map((choice) => {
        const active = choice.value === current;
        return <button key={choice.value || "same"} type="button" className={`focus-ring rounded-full border px-3 py-1 text-[12px] transition ${active ? "border-accent bg-accent/15 font-semibold text-ink" : "border-line text-muted hover:border-muted hover:text-ink"}`} aria-pressed={active} onClick={() => onChange(choice.value)}>{choice.label}</button>;
      })}
    </div>
  );
}

/** A month after the period starts: a sensible first end date to adjust. */
function defaultRepeatEnd(draft: PeriodDraft) {
  const start = dateOfKey(draft.repeatStartsOn || draft.startDate) ?? new Date();
  return format(addMonths(start, 1), "yyyy-MM-dd");
}

/** The repeat settings as one sentence, e.g. "Every 2 weeks on Mon, Wed, until Jan 8, 2027". */
function repeatSummary(draft: PeriodDraft) {
  const every = Math.max(1, Number(draft.repeatInterval) || 1);
  const each = (one: string, many: string) => (every === 1 ? `Every ${one}` : `Every ${every} ${many}`);
  let text = "";
  if (draft.repeat === "daily") text = each("day", "days");
  else if (draft.repeat === "weekdays") text = "Every weekday, Monday to Friday";
  else if (draft.repeat === "weekly") text = `${each("week", "weeks")}${draft.repeatWeekdays.length ? ` on ${draft.repeatWeekdays.map((day) => DAY_SHORT[day]).join(", ")}` : ""}`;
  else if (draft.repeat === "monthly") {
    const rule = parseMonthRule(draft.repeatMonthRule);
    const day = dateOfKey(draft.startDate)?.getDate();
    text = `${each("month", "months")} on ${rule.mode === "nth" ? `the ${NTH_NAMES[String(rule.nth)]} ${DAY_NAMES[rule.weekday]}` : day ? `day ${day}` : "the same date"}`;
  }
  const until = dateOfKey(draft.repeatEndsOn);
  if (draft.repeatCount) return `${text}, ${draft.repeatCount} ${Number(draft.repeatCount) === 1 ? "time" : "times"}`;
  return until ? `${text}, until ${format(until, "MMM d, yyyy")}` : text;
}

function parseMonthRule(value: string) {
  const match = /^nth:(-1|[1-4]):([0-6])$/.exec(value);
  return match ? { mode: "nth", nth: Number(match[1]), weekday: Number(match[2]) } : { mode: "same-day", nth: 1, weekday: 1 };
}

function makeMonthRule(nth: number, weekday: number) {
  return `nth:${nth}:${weekday}`;
}

/** Whether anything the user can change differs. Empty rich text ("<p></p>") counts as empty. */
function sameDraft(a: PeriodDraft, b: PeriodDraft) {
  const plain = (draft: PeriodDraft) => JSON.stringify({ ...draft, description: normalizeEditorHtml(draft.description), notes: normalizeEditorHtml(draft.notes) });
  return plain(a) === plain(b);
}

function makeDraft(period: TimePeriod | null, timezone: string, defaultStart: Date | null): PeriodDraft {
  const start = period ? new Date(period.startAtUtc) : defaultStart ?? new Date();
  const end = period ? new Date(period.endAtUtc) : addHours(start, 1);
  const displayTimezone = period?.sourceTimezone ?? timezone;
  return {
    title: period?.title ?? "",
    description: period?.description ?? "",
    startDate: dateInputValue(start, displayTimezone),
    startTime: timeInputValue(start, displayTimezone),
    endDate: dateInputValue(end, displayTimezone),
    endTime: timeInputValue(end, displayTimezone),
    sourceTimezone: displayTimezone,
    category: period?.category ?? "Work",
    color: period?.color ?? "#2563eb",
    notes: period?.notes ?? "",
    repeat: (period?.recurrenceRule?.frequency ?? "none") as RepeatFrequency,
    repeatInterval: period?.recurrenceRule?.intervalCount ?? 1,
    repeatWeekdays: period?.recurrenceRule?.weekdays ?? [],
    repeatMonthRule: period?.recurrenceRule?.monthRule ?? "",
    repeatStartsOn: period?.recurrenceRule?.startsOn ?? "",
    repeatEndsOn: period?.recurrenceRule?.endsOn ?? "",
    repeatCount: period?.recurrenceRule?.occurrenceCount ?? ""
  };
}
