import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, ChevronLeft, ChevronRight, Clock3, Plus, Trash2, X } from "lucide-react";
import { format } from "date-fns";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PlanItem, PlanItemPatch, PlanScope } from "@shared/contracts";
import { createPlanItem, deletePlanItem, getSnapshot, listPlanItems, updatePlanItem } from "@/lib/api";
import { zonedDateKey, zonedNow } from "@/lib/datetime";
import { dateOfKey, timeLabel } from "@/lib/pickers";
import { addDaysKey, currentItemId, dayItems, periodProblem, progressOf, weekDayKeys, weekGoals, weekLabel, weekLog, weekStartKey, type WeekLog } from "@/lib/plans";
import { messageOf, toast } from "@/lib/toast";
import { PageHeader } from "@/components/PageHeader";
import { LoadError } from "@/components/ui";
import { TimeField } from "@/components/DateTimeFields";

type View = "week" | "log";
const dayOf = (key: string) => dateOfKey(key) ?? new Date();

export function PlanPage() {
  const qc = useQueryClient();
  const { data: snapshot } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const timezone = snapshot?.settings.defaultTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

  // The clock only matters to the minute: which day is today, and which item is on now.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const handle = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(handle);
  }, []);
  const today = zonedDateKey(now, timezone);
  const nowTime = format(zonedNow(timezone), "HH:mm");
  const thisWeek = weekStartKey(today);

  const [view, setView] = useState<View>("week");
  const [week, setWeek] = useState(thisWeek);
  const [day, setDay] = useState(today);

  function openWeek(nextWeek: string, nextDay?: string) {
    setWeek(nextWeek);
    setDay(nextDay ?? (nextWeek === thisWeek ? today : nextWeek));
    setView("week");
  }

  const weekQuery = useQuery({ queryKey: ["plans", "week", week], queryFn: () => listPlanItems(week, addDaysKey(week, 6)), placeholderData: (previous) => previous });
  const logQuery = useQuery({ queryKey: ["plans", "log"], queryFn: () => listPlanItems(), enabled: view === "log" });

  // Every change shows at once, in the week and in the log, and is then checked against the service.
  const patchCache = (change: (items: PlanItem[]) => PlanItem[]) => qc.setQueriesData<PlanItem[]>({ queryKey: ["plans"] }, (items) => (items ? change(items) : items));
  const settle = { onError: (failure: unknown) => toast(messageOf(failure), "error"), onSettled: () => qc.invalidateQueries({ queryKey: ["plans"] }) };
  const create = useMutation({ mutationFn: createPlanItem, onSuccess: (item) => patchCache((items) => [...items.filter((other) => other.id !== item.id), item]), ...settle });
  const update = useMutation({
    mutationFn: updatePlanItem,
    onMutate: async (patch: PlanItemPatch) => {
      await qc.cancelQueries({ queryKey: ["plans"] });
      patchCache((items) => items.map((item) => (item.id === patch.id ? { ...item, ...patch } : item)));
    },
    ...settle
  });
  const remove = useMutation({
    mutationFn: deletePlanItem,
    onMutate: async (id: string) => {
      await qc.cancelQueries({ queryKey: ["plans"] });
      patchCache((items) => items.filter((item) => item.id !== id));
    },
    ...settle
  });

  const items = weekQuery.data ?? [];
  const goals = useMemo(() => weekGoals(items, week), [items, week]);
  const days = useMemo(() => weekDayKeys(week), [week]);
  const selected = useMemo(() => dayItems(items, day), [items, day]);
  const currentId = day === today ? currentItemId(selected, nowTime) : null;

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader title="Plan">
        {view === "week" && (
          <>
            {week !== thisWeek && <button className="focus-ring anim-fade rounded-[10px] border border-line px-3 py-1.5 text-[13px] text-muted hover:bg-surface hover:text-ink" onClick={() => openWeek(thisWeek)}>This week</button>}
            <div className="flex items-center rounded-[10px] border border-line">
              <NavButton label="Previous week" onClick={() => openWeek(addDaysKey(week, -7))}><ChevronLeft size={16} /></NavButton>
              <span className="min-w-[156px] px-1 text-center text-[13px] font-medium tabular-nums">{weekLabel(week)}</span>
              <NavButton label="Next week" onClick={() => openWeek(addDaysKey(week, 7))}><ChevronRight size={16} /></NavButton>
            </div>
          </>
        )}
        <div className="flex rounded-[10px] border border-line bg-surface p-0.5" role="group" aria-label="View">
          {(["week", "log"] as const).map((option) => (
            <button key={option} className={`focus-ring rounded-[8px] px-3 py-1 text-[13px] transition ${view === option ? "bg-accent font-semibold text-surface" : "text-muted hover:text-ink"}`} aria-pressed={view === option} onClick={() => setView(option)}>
              {option === "week" ? "Week" : "Log"}
            </button>
          ))}
        </div>
      </PageHeader>

      {view === "log" ? (
        logQuery.isError ? (
          <LoadError title="The log did not load" message={messageOf(logQuery.error)} retrying={logQuery.isFetching} onRetry={() => void logQuery.refetch()} />
        ) : (
          <PlanLog weeks={weekLog(logQuery.data ?? [])} loading={logQuery.isPending} thisWeek={thisWeek} today={today} onOpen={openWeek} />
        )
      ) : weekQuery.isError ? (
        <LoadError title="The plan did not load" message={messageOf(weekQuery.error)} retrying={weekQuery.isFetching} onRetry={() => void weekQuery.refetch()} />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(280px,0.5fr)_minmax(0,1fr)] gap-4">
          <section className="flex min-h-0 flex-col rounded-[14px] border border-line bg-panel shadow-panel" aria-label="Weekly plan">
            <PanelHead title={week === thisWeek ? "This week's plan" : "Week plan"} detail={week === thisWeek ? "" : weekLabel(week)} items={goals} />
            <div key={week} className="anim-fade scroll-smooth-ui min-h-0 flex-1 overflow-auto px-2 pb-2">
              {goals.map((item) => (
                <PlanRow key={item.id} item={item} onPatch={(patch) => update.mutate({ id: item.id, ...patch })} onDelete={() => remove.mutate(item.id)} />
              ))}
            </div>
            <AddRow key={week} scope="week" placeholder="Add a goal" onAdd={(text) => create.mutateAsync({ scope: "week", date: week, text })} />
          </section>

          <div className="flex min-h-0 flex-col gap-3">
            <div className="grid grid-cols-7 gap-2" role="tablist" aria-label="Days">
              {days.map((key) => {
                const { done, total } = progressOf(items.filter((item) => item.scope === "day" && item.date === key));
                const active = key === day;
                return (
                  <button
                    key={key}
                    role="tab"
                    aria-selected={active}
                    aria-label={format(dayOf(key), "EEEE, MMMM d")}
                    className={`focus-ring relative rounded-[12px] border px-2 pb-2 pt-1.5 text-center transition ${active ? "border-accent bg-accent/10 shadow-panel" : "border-line bg-panel hover:border-accent/50"}`}
                    onClick={() => setDay(key)}
                  >
                    <div className={`text-[11px] uppercase tracking-wide ${key === today ? "font-semibold text-accent" : "text-muted"}`}>{format(dayOf(key), "EEE")}</div>
                    <div className={`text-[18px] font-semibold leading-6 tabular-nums ${key === today ? "text-accent" : ""}`}>{format(dayOf(key), "d")}</div>
                    <Bar done={done} total={total} className="mx-auto mt-1 w-9" />
                    <div className="mt-1 h-3 text-[10px] leading-3 tabular-nums text-muted">{total ? `${done}/${total}` : ""}</div>
                  </button>
                );
              })}
            </div>

            <section className="flex min-h-0 flex-1 flex-col rounded-[14px] border border-line bg-panel shadow-panel" aria-label="Daily plan">
              <PanelHead title={format(dayOf(day), "EEEE, MMMM d")} detail={day === today ? "Today" : ""} accentDetail items={selected} />
              <div key={day} className="anim-fade scroll-smooth-ui min-h-0 flex-1 overflow-auto px-2 pb-2">
                {selected.map((item) => (
                  <PlanRow
                    key={item.id}
                    item={item}
                    timed
                    current={item.id === currentId}
                    onPatch={(patch) => update.mutate({ id: item.id, ...patch })}
                    onDelete={() => remove.mutate(item.id)}
                    onMoveNext={() => update.mutate({ id: item.id, date: addDaysKey(item.date, 1) })}
                  />
                ))}
              </div>
              <AddRow key={day} scope="day" placeholder="Add to this day" onAdd={(text, startTime, endTime) => create.mutateAsync({ scope: "day", date: day, text, startTime, endTime })} />
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

function NavButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className="focus-ring inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-muted transition hover:bg-surface hover:text-ink" aria-label={label} title={label} onClick={onClick}>
      {children}
    </button>
  );
}

function Bar({ done, total, className }: { done: number; total: number; className?: string }) {
  const complete = total > 0 && done === total;
  return (
    <div className={`h-1 overflow-hidden rounded-full bg-line/70 ${className ?? ""}`} aria-hidden="true">
      <div className={`h-full rounded-full transition-[width] duration-300 ${complete ? "bg-green-500" : "bg-accent"}`} style={{ width: total ? `${(done / total) * 100}%` : 0 }} />
    </div>
  );
}

function PanelHead({ title, detail, accentDetail, items }: { title: string; detail: string; accentDetail?: boolean; items: PlanItem[] }) {
  const { done, total } = progressOf(items);
  return (
    <div className="px-4 pb-2 pt-3.5">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 truncate text-[15px] font-semibold">{title}</h2>
        {detail && <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${accentDetail ? "bg-accent/15 font-medium text-accent" : "bg-surface text-muted"}`}>{detail}</span>}
        <span className="ml-auto shrink-0 text-[12px] tabular-nums text-muted">{total ? `${done} of ${total} done` : ""}</span>
      </div>
      <Bar done={done} total={total} className="mt-2.5" />
    </div>
  );
}

type RowProps = {
  item: PlanItem;
  /** Daily items show a time period and can move to the next day. */
  timed?: boolean;
  current?: boolean;
  onPatch: (patch: Omit<PlanItemPatch, "id">) => void;
  onDelete: () => void;
  onMoveNext?: () => void;
};

function PlanRow({ item, timed, current, onPatch, onDelete, onMoveNext }: RowProps) {
  const [text, setText] = useState(item.text);
  const [editingTime, setEditingTime] = useState(false);
  const [start, setStart] = useState(item.startTime);
  const [end, setEnd] = useState(item.endTime);
  useEffect(() => setText(item.text), [item.text]);
  useEffect(() => { setStart(item.startTime); setEnd(item.endTime); }, [item.startTime, item.endTime]);
  const problem = periodProblem(start, end);

  function commitText() {
    const next = text.trim();
    if (!next) setText(item.text);
    else if (next !== item.text) onPatch({ text: next });
  }

  // A valid period is saved as it is picked; an invalid one stays in the fields until fixed.
  function changeTimes(nextStart: string, nextEnd: string) {
    const cleared = !nextStart ? "" : nextEnd;
    setStart(nextStart);
    setEnd(cleared);
    if (!periodProblem(nextStart, cleared) && (nextStart !== item.startTime || cleared !== item.endTime)) onPatch({ startTime: nextStart, endTime: cleared });
  }

  function closeTimes() {
    setEditingTime(false);
    setStart(item.startTime);
    setEnd(item.endTime);
  }

  return (
    <div className={`group anim-rise rounded-[10px] transition-colors hover:bg-surface/70 focus-within:bg-surface/70 ${current ? "bg-accent/10 ring-1 ring-inset ring-accent/40" : ""}`}>
      <div className="flex items-start gap-2 px-2 py-1.5">
        <button
          role="checkbox"
          aria-checked={item.done}
          aria-label={item.done ? "Mark not done" : "Mark done"}
          className={`focus-ring mt-[5px] inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full border transition ${item.done ? "border-accent bg-accent text-surface" : "border-muted/60 text-transparent hover:border-accent hover:text-accent/60"}`}
          onClick={() => onPatch({ done: !item.done })}
        >
          <Check size={13} strokeWidth={3} />
        </button>
        {timed && (
          <button
            className={`focus-ring mt-px w-[78px] shrink-0 rounded-[7px] px-1 py-0.5 text-left text-[11px] leading-[15px] tabular-nums transition hover:bg-panel ${editingTime ? "text-accent" : item.startTime ? (item.done ? "text-muted/70" : "text-ink/85") : "text-muted/0 group-hover:text-muted group-focus-within:text-muted"}`}
            aria-label={item.startTime ? "Change time" : "Set time"}
            aria-expanded={editingTime}
            title={item.startTime ? "Change time" : "Set time"}
            onClick={() => (editingTime ? closeTimes() : setEditingTime(true))}
          >
            {item.startTime ? (
              <>
                <span className="block font-medium">{timeLabel(item.startTime)}</span>
                <span className="block text-muted">{timeLabel(item.endTime) || " "}</span>
              </>
            ) : (
              <span className="flex items-center gap-1 py-[7px]"><Clock3 size={12} /> Time</span>
            )}
          </button>
        )}
        {/* Grows with its text, so a long plan wraps instead of being cut off. */}
        <textarea
          rows={1}
          style={{ fieldSizing: "content" } as React.CSSProperties}
          className={`min-w-0 flex-1 resize-none rounded-[7px] border border-transparent bg-transparent px-1.5 py-1 text-[14px] leading-5 outline-none transition focus:border-accent ${item.done ? "text-muted line-through decoration-muted/60" : ""}`}
          value={text}
          maxLength={500}
          aria-label="Plan"
          onChange={(event) => setText(event.target.value.replace(/\s*[\r\n]+\s*/g, " "))}
          onBlur={commitText}
          onKeyDown={(event) => {
            if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
            if (event.key === "Escape") { setText(item.text); event.stopPropagation(); requestAnimationFrame(() => (document.activeElement as HTMLElement | null)?.blur()); }
          }}
        />
        {current && <span className="mt-1 shrink-0 rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-surface">Now</span>}
        <div className="mt-px flex shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          {onMoveNext && !item.done && <RowAction label="Move to the next day" onClick={onMoveNext}><ArrowRight size={14} /></RowAction>}
          <RowAction label="Delete" danger onClick={onDelete}><Trash2 size={14} /></RowAction>
        </div>
      </div>
      {timed && editingTime && (
        <div className="anim-fade flex items-center gap-1.5 pb-2 pl-[38px] pr-2">
          <TimeField className="w-[124px]" inputClassName="py-1 text-[13px]" label="Start" placeholder="Start" allowEmpty invalid={problem === "start"} value={start} onChange={(value) => changeTimes(value, end)} />
          <span className="text-muted">–</span>
          <TimeField className="w-[124px]" inputClassName="py-1 text-[13px]" label="End" placeholder="End" allowEmpty invalid={problem === "end"} disabled={!start} after={start || null} value={end} onChange={(value) => changeTimes(start, value)} />
          {item.startTime && <RowAction label="Remove time" onClick={() => { changeTimes("", ""); setEditingTime(false); }}><X size={14} /></RowAction>}
          <RowAction label="Done" onClick={closeTimes}><Check size={14} /></RowAction>
        </div>
      )}
    </div>
  );
}

function RowAction({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={`focus-ring inline-flex h-7 w-7 items-center justify-center rounded-[7px] text-muted transition ${danger ? "hover:bg-urgent/10 hover:text-urgent" : "hover:bg-panel hover:text-ink"}`} aria-label={label} title={label} onClick={onClick}>
      {children}
    </button>
  );
}

function AddRow({ scope, placeholder, onAdd }: { scope: PlanScope; placeholder: string; onAdd: (text: string, startTime: string, endTime: string) => Promise<unknown> }) {
  const [text, setText] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const problem = periodProblem(start, end);
  const ready = text.trim().length > 0 && !problem;

  async function add() {
    if (!ready) return;
    const added = { text: text.trim(), start, end };
    // Ready for the next line straight away; the next period starts where this one ended.
    setText("");
    setStart(added.end);
    setEnd("");
    inputRef.current?.focus();
    try {
      await onAdd(added.text, added.start, added.end);
    } catch {
      setText((current) => current || added.text);
      setStart(added.start);
      setEnd(added.end);
    }
  }

  return (
    <form className="flex items-center gap-2 border-t border-line px-3 py-2.5" onSubmit={(event) => { event.preventDefault(); void add(); }}>
      <Plus size={16} className="shrink-0 text-muted" />
      <input ref={inputRef} className="min-w-0 flex-1 bg-transparent py-1 text-[14px] outline-none placeholder:text-muted/70" value={text} maxLength={500} placeholder={placeholder} aria-label={placeholder} onChange={(event) => setText(event.target.value)} />
      {scope === "day" && (
        <>
          <TimeField className="w-[116px] shrink-0" inputClassName="py-1 text-[13px]" label="Start" placeholder="Start" allowEmpty invalid={problem === "start"} value={start} onChange={(value) => { setStart(value); if (!value) setEnd(""); }} />
          <TimeField className="w-[116px] shrink-0" inputClassName="py-1 text-[13px]" label="End" placeholder="End" allowEmpty invalid={problem === "end"} disabled={!start} after={start || null} value={end} onChange={setEnd} />
        </>
      )}
      <button type="submit" className="focus-ring shrink-0 rounded-[9px] bg-accent px-3 py-1.5 text-[13px] font-semibold text-surface transition hover:opacity-90 disabled:opacity-35" disabled={!ready}>Add</button>
    </form>
  );
}

function PlanLog({ weeks, loading, thisWeek, today, onOpen }: { weeks: WeekLog[]; loading: boolean; thisWeek: string; today: string; onOpen: (week: string, day?: string) => void }) {
  if (loading) return <div className="skeleton h-40 max-w-[920px] rounded-[14px]" />;
  if (!weeks.length) return <div className="anim-fade flex flex-1 items-center justify-center text-[13px] text-muted">No plans yet</div>;
  return (
    <div className="scroll-smooth-ui anim-stagger min-h-0 flex-1 space-y-3 overflow-auto pb-2">
      {weeks.map((entry) => (
        <section key={entry.week} className="max-w-[920px] rounded-[14px] border border-line bg-panel p-4 shadow-panel">
          <div className="flex items-center gap-2">
            <button className="focus-ring rounded-[7px] text-[15px] font-semibold hover:text-accent" onClick={() => onOpen(entry.week)}>{weekLabel(entry.week)}</button>
            {entry.week === thisWeek && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent">This week</span>}
            <span className="ml-auto text-[12px] tabular-nums text-muted">{entry.done} of {entry.total} done</span>
          </div>
          <Bar done={entry.done} total={entry.total} className="mt-2.5" />
          <div className="mt-3 grid grid-cols-[minmax(220px,0.42fr)_minmax(0,1fr)] gap-4">
            <ul className="space-y-1">
              {entry.goals.map((goal) => (
                <li key={goal.id} className="flex items-start gap-2 text-[13px]">
                  <span className={`mt-[3px] inline-flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-full border ${goal.done ? "border-accent bg-accent text-surface" : "border-muted/60 text-transparent"}`}><Check size={10} strokeWidth={3} /></span>
                  <span className={goal.done ? "text-muted line-through decoration-muted/60" : ""}>{goal.text}</span>
                </li>
              ))}
            </ul>
            <div className="grid grid-cols-7 gap-1.5 self-start">
              {entry.days.map((dayEntry) => (
                <button key={dayEntry.date} className={`focus-ring rounded-[9px] border px-1 pb-1.5 pt-1 text-center transition hover:border-accent/60 ${dayEntry.date === today ? "border-accent/60" : "border-line"} ${dayEntry.total ? "bg-surface" : "opacity-55"}`} aria-label={format(dayOf(dayEntry.date), "EEEE, MMMM d")} onClick={() => onOpen(entry.week, dayEntry.date)}>
                  <div className="text-[10px] uppercase tracking-wide text-muted">{format(dayOf(dayEntry.date), "EEE")}</div>
                  <div className="text-[13px] font-semibold tabular-nums">{format(dayOf(dayEntry.date), "d")}</div>
                  <Bar done={dayEntry.done} total={dayEntry.total} className="mx-auto mt-1 w-7" />
                  <div className="mt-1 h-3 text-[10px] leading-3 tabular-nums text-muted">{dayEntry.total ? `${dayEntry.done}/${dayEntry.total}` : ""}</div>
                </button>
              ))}
            </div>
          </div>
        </section>
      ))}
    </div>
  );
}
