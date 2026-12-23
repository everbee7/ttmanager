import { useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertCircle, CalendarClock, Check, LoaderCircle, Search, Trash2, X } from "lucide-react";
import type { RecurrenceRule, Task, TaskType, TimePeriod } from "@shared/contracts";
import { dateInputValue, formatZoned, timeInputValue, zonedWallTimeToUtc } from "@/lib/datetime";
import { RichTextEditor } from "@/components/RichTextEditor";
import { contentToPlain, normalizeEditorHtml } from "@/lib/richText";
import { DateField, TimeField } from "@/components/DateTimeFields";
import { Kbd } from "@/components/ui";

export type TaskSave = { id?: string; title: string; content: string | null; priority: Task["priority"]; typeId: string | null; dueAtUtc: string | null; linkedPeriodIds: string[]; recurrenceRule: RecurrenceRule | null; recurrenceEditScope?: "this" | "following" | "series" };

type Props = {
  open: boolean;
  task: Task | null;
  taskTypes: TaskType[];
  periods: TimePeriod[];
  defaultTimezone: string;
  /** The save is on its way to the service. */
  saving?: boolean;
  /** Why the last save failed, in the service's words. */
  saveError?: string;
  onOpenChange: (open: boolean) => void;
  onSave: (payload: TaskSave) => void;
  onDelete?: (id: string) => void;
};

type Draft = { title: string; content: string; priority: Task["priority"]; typeId: string; dueDate: string; dueTime: string; linkedPeriodIds: string[] };
type Footer = "actions" | "delete" | "discard";

const PRIORITIES: Array<{ value: Task["priority"]; label: string; dot: string }> = [
  { value: "urgent", label: "Urgent", dot: "hsl(var(--urgent))" },
  { value: "high", label: "High", dot: "#fb923c" },
  { value: "medium", label: "Medium", dot: "hsl(var(--current))" },
  { value: "low", label: "Low", dot: "#22c55e" },
  { value: "none", label: "None", dot: "hsl(var(--line))" }
];

export function TaskEditor({ open, task, taskTypes, periods, defaultTimezone, saving = false, saveError = "", onOpenChange, onSave, onDelete }: Props) {
  const initial = useMemo<Draft>(() => {
    const due = task?.dueAtUtc ? new Date(task.dueAtUtc) : null;
    return {
      title: task?.title ?? "",
      content: task?.content ?? "",
      priority: task?.priority ?? "none",
      typeId: task?.typeId ?? "",
      dueDate: due ? dateInputValue(due, defaultTimezone) : "",
      dueTime: due ? timeInputValue(due, defaultTimezone) : "",
      linkedPeriodIds: task?.linkedPeriodIds ?? []
    };
  }, [task, defaultTimezone]);
  const [draft, setDraft] = useState(initial);
  const [titleError, setTitleError] = useState("");
  const [footer, setFooter] = useState<Footer>("actions");
  const [shake, setShake] = useState(0);
  const [periodQuery, setPeriodQuery] = useState("");
  // Bumped each time the dialog opens so the editor reloads the task's text.
  const [editorSession, setEditorSession] = useState(0);
  const titleRef = useRef<HTMLInputElement>(null);
  const visiblePeriods = useMemo(() => {
    const normalized = periodQuery.trim().toLowerCase();
    const sorted = collapseLinkedPeriodOptions(periods).sort((a, b) => Date.parse(a.startAtUtc) - Date.parse(b.startAtUtc));
    if (!normalized) return sorted;
    return sorted.filter((period) => [period.title, contentToPlain(period.description), contentToPlain(period.notes), period.category].filter(Boolean).join(" ").toLowerCase().includes(normalized));
  }, [periodQuery, periods]);
  useEffect(() => {
    if (!open) return;
    setDraft(initial);
    setTitleError("");
    setFooter("actions");
    setPeriodQuery("");
    setEditorSession((value) => value + 1);
  }, [open, initial]);

  const dirty = useMemo(() => !sameDraft(draft, initial), [draft, initial]);

  function change(patch: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...patch }));
    // The message goes away as soon as the title is touched again.
    if ("title" in patch) setTitleError("");
    if (footer !== "actions") setFooter("actions");
  }

  function submit() {
    if (saving) return;
    if (!draft.title.trim()) {
      setTitleError("Give the task a title");
      setShake((count) => count + 1);
      setFooter("actions");
      titleRef.current?.focus();
      titleRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    // The due date is optional. Clearing it on an existing task must send "" so
    // the service removes the date (null means "leave unchanged" on update).
    const dueAtUtc = draft.dueDate ? zonedWallTimeToUtc(draft.dueDate, draft.dueTime || "09:00", defaultTimezone) : task?.dueAtUtc ? "" : null;
    onSave({
      id: task?.id,
      title: draft.title.trim(),
      // An update reads null as "not changed"; what was emptied is sent empty.
      content: normalizeEditorHtml(draft.content) ?? (task ? "" : null),
      priority: draft.priority,
      typeId: draft.typeId || (task ? "" : null),
      dueAtUtc,
      linkedPeriodIds: draft.linkedPeriodIds,
      recurrenceRule: task?.recurrenceRule ?? null,
      recurrenceEditScope: "series"
    });
  }

  /** Closing with unsaved changes asks first, so a stray click outside never throws work away. */
  function requestClose() {
    if (saving) return;
    if (dirty && footer !== "discard") return setFooter("discard");
    onOpenChange(false);
  }

  const linkedCount = draft.linkedPeriodIds.length;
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
            <span className="h-5 w-1.5 shrink-0 rounded-full transition-colors" style={{ background: PRIORITIES.find((item) => item.value === draft.priority)?.dot }} aria-hidden="true" />
            <Dialog.Title className="min-w-0 flex-1 truncate text-[16px] font-semibold">{task ? "Edit task" : "New task"}</Dialog.Title>
            <button type="button" className="focus-ring rounded-[9px] p-1.5 text-muted transition hover:bg-surface hover:text-ink" onClick={requestClose} aria-label="Close"><X size={16} /></button>
          </div>

          <fieldset className="scroll-smooth-ui min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-5 disabled:opacity-70" disabled={saving}>
            <div key={`title-${shake}`} className={titleError && shake ? "anim-shake" : ""}>
              <Field label="Title" error={titleError}>
                <input
                  ref={titleRef}
                  className="input text-[15px] font-medium"
                  value={draft.title}
                  placeholder="What needs doing?"
                  maxLength={200}
                  aria-invalid={Boolean(titleError)}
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

            <div className="text-[13px] font-medium text-muted">
              <span className="mb-1 block">Priority</span>
              <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Priority">
                {PRIORITIES.map((item) => {
                  const active = draft.priority === item.value;
                  return (
                    <button key={item.value} type="button" className={`focus-ring inline-flex items-center justify-center gap-1.5 rounded-[9px] border px-1 py-1.5 text-[12px] transition ${active ? "border-accent bg-accent/15 font-semibold text-ink" : "border-line text-muted hover:border-muted hover:text-ink"}`} aria-pressed={active} onClick={() => change({ priority: item.value })}>
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: item.dot }} /> {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)_136px] gap-3">
              <RichField label="Due"><DateField label="Due date" placeholder="No due date" clearable value={draft.dueDate} onChange={(dueDate) => change(dueDate ? { dueDate } : { dueDate: "", dueTime: "" })} /></RichField>
              <Field label="Time" hideLabel="Due time"><TimeField label="Due time" placeholder="9:00 AM" allowEmpty value={draft.dueTime} disabled={!draft.dueDate} onChange={(dueTime) => change({ dueTime })} /></Field>
            </div>

            {taskTypes.length > 0 && (
              <Field label="Type">
                <select className="input" value={draft.typeId} onChange={(event) => change({ typeId: event.target.value })}>
                  <option value="">None</option>
                  {taskTypes.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
                </select>
              </Field>
            )}

            <div className="block text-[13px] font-medium text-muted">
              <span className="mb-1 block">Content</span>
              <RichTextEditor label="Content" value={task?.content ?? null} resetKey={`${task?.id ?? "new"}:${editorSession}`} onChange={(html) => change({ content: html })} placeholder="Notes" />
            </div>

            <div className="text-[13px] font-medium text-muted">
              <span className="mb-1 flex items-center justify-between">
                Linked periods
                {linkedCount > 0 && <span className="anim-fade rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-semibold text-accent">{linkedCount}</span>}
              </span>
              <div className="rounded-[12px] border border-line bg-surface p-2">
                {periods.length > 0 && (
                  <div className="mb-2 flex items-center gap-2 rounded-[10px] border border-line bg-panel px-3 py-2 text-muted transition focus-within:border-accent">
                    <Search size={14} />
                    <input className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none" value={periodQuery} onChange={(event) => setPeriodQuery(event.target.value)} placeholder="Search periods" aria-label="Search periods" />
                  </div>
                )}
                <div className="scroll-smooth-ui max-h-64 space-y-2 overflow-auto pr-1">
                  {visiblePeriods.map((period) => {
                    const linkID = basePeriodID(period.id);
                    const checked = draft.linkedPeriodIds.includes(linkID);
                    return (
                      <button
                        key={period.id}
                        type="button"
                        className={`focus-ring w-full rounded-[10px] border p-2 text-left transition hover:bg-panel ${checked ? "border-accent bg-accent/10" : "border-line bg-panel/60"}`}
                        style={{ borderLeft: `4px solid ${period.color}` }}
                        aria-pressed={checked}
                        onClick={() => change({ linkedPeriodIds: checked ? draft.linkedPeriodIds.filter((id) => id !== linkID) : [...draft.linkedPeriodIds, linkID] })}
                      >
                        <div className="flex min-w-0 items-start gap-2">
                          <CalendarClock size={15} className="mt-0.5 shrink-0 text-accent" />
                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="truncate text-[13px] font-semibold text-ink">{period.title}</span>
                              <span className="shrink-0 rounded bg-surface px-1.5 py-0.5 text-[10px] text-muted">{period.category}</span>
                              {period.recurrenceRule && <span className="shrink-0 rounded bg-current/10 px-1.5 py-0.5 text-[10px] text-current">repeat</span>}
                            </div>
                            <div className="mt-0.5 text-[11px] font-normal text-muted">{formatZoned(period.startAtUtc, defaultTimezone, "MMM d, h:mm a")} - {formatZoned(period.endAtUtc, defaultTimezone, "h:mm a")}</div>
                          </div>
                          <span className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${checked ? "border-accent bg-accent text-surface" : "border-line bg-surface text-transparent"}`}><Check size={11} strokeWidth={3.5} /></span>
                        </div>
                      </button>
                    );
                  })}
                </div>
                {!periods.length && <div className="p-2 text-[13px] font-normal text-muted">No periods yet</div>}
                {periods.length > 0 && !visiblePeriods.length && <div className="p-2 text-[13px] font-normal text-muted">No periods match</div>}
              </div>
            </div>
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
                {task && onDelete && (
                  <button type="button" className="focus-ring inline-flex items-center gap-1.5 rounded-[10px] px-2.5 py-2 text-[13px] text-urgent transition hover:bg-urgent/10 disabled:opacity-50" disabled={saving} onClick={() => setFooter("delete")}>
                    <Trash2 size={14} /> Delete
                  </button>
                )}
                <span className="flex-1" />
                <button type="button" className="focus-ring rounded-[10px] border border-line px-3.5 py-2 text-[13px] transition hover:bg-surface disabled:opacity-50" disabled={saving} onClick={requestClose}>Cancel</button>
                <button type="button" className="focus-ring inline-flex min-w-[92px] items-center justify-center gap-2 rounded-[10px] bg-accent px-3.5 py-2 text-[13px] font-semibold text-surface transition hover:brightness-110 disabled:opacity-80" disabled={saving} onClick={submit} title="Ctrl+Enter">
                  {saving ? <><LoaderCircle size={15} className="anim-spin" /> Saving</> : task ? "Save" : "Add task"}
                </button>
              </div>
            )}
            {footer === "delete" && task && onDelete && (
              <div className="anim-rise flex items-center gap-2">
                <span className="min-w-0 flex-1 text-[13px] font-medium">Delete this task?</span>
                <button type="button" className="focus-ring rounded-[10px] border border-line px-3.5 py-2 text-[13px] transition hover:bg-surface" onClick={() => setFooter("actions")}>Keep <Kbd>Esc</Kbd></button>
                <button type="button" className="focus-ring inline-flex items-center gap-2 rounded-[10px] bg-urgent px-3.5 py-2 text-[13px] font-semibold text-white transition hover:brightness-110" onClick={() => onDelete(task.id)} autoFocus>Delete <Kbd>Enter</Kbd></button>
              </div>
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

function ErrorText({ message }: { message?: string }) {
  if (!message) return null;
  return <span className="anim-rise mt-1.5 flex items-center gap-1.5 text-[12px] font-normal text-urgent" role="alert"><AlertCircle size={13} className="shrink-0" />{message}</span>;
}

/** Like Field, but not a <label>: it holds more than one button. */
function RichField({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="block text-[13px] font-medium text-muted"><span className="mb-1 block">{label}</span>{children}</div>;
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

/** Whether anything the user can change differs. Empty rich text ("<p></p>") counts as empty. */
function sameDraft(a: Draft, b: Draft) {
  const plain = (draft: Draft) => JSON.stringify({ ...draft, content: normalizeEditorHtml(draft.content), linkedPeriodIds: [...draft.linkedPeriodIds].sort() });
  return plain(a) === plain(b);
}

function basePeriodID(id: string) {
  return id.split("#occ#")[0];
}

function collapseLinkedPeriodOptions(periods: TimePeriod[]) {
  const grouped = new Map<string, TimePeriod>();
  for (const period of periods) {
    const id = basePeriodID(period.id);
    const existing = grouped.get(id);
    if (!existing) {
      grouped.set(id, period);
      continue;
    }
    const periodHasRule = Boolean(period.recurrenceRule);
    const existingHasRule = Boolean(existing.recurrenceRule);
    if ((periodHasRule && !existingHasRule) || (!period.id.includes("#occ#") && existing.id.includes("#occ#")) || Date.parse(period.startAtUtc) < Date.parse(existing.startAtUtc)) {
      grouped.set(id, {
        ...period,
        recurrenceRule: period.recurrenceRule ?? existing.recurrenceRule
      });
    } else if (!existing.recurrenceRule && period.recurrenceRule) {
      grouped.set(id, { ...existing, recurrenceRule: period.recurrenceRule });
    }
  }
  return [...grouped.values()];
}
