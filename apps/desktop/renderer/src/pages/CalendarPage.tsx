import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays, addMonths, format, isSameDay, startOfMonth, startOfWeek } from "date-fns";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowUpRight, ChevronLeft, ChevronRight, Repeat2, Trash2, X } from "lucide-react";
import type { Snapshot, Task, TimePeriod } from "@shared/contracts";
import { deletePeriod, deleteTask, getSnapshot } from "@/lib/api";
import { formatZoned, zonedDateKey, zonedNow } from "@/lib/datetime";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { LoadError, SidePanel, SidePanelToggle } from "@/components/ui";
import { messageOf, toast } from "@/lib/toast";
import { useUiStore } from "@/store/uiStore";

type Scope = "this" | "following" | "series";
type PendingDelete = { kind: "period"; item: TimePeriod } | { kind: "task"; item: Task };

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CELL_ITEMS = 2;

export function CalendarPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const panelOpen = useUiStore((state) => state.sidePanels.calendar);
  const setSidePanel = useUiStore((state) => state.setSidePanel);
  const [selected, setSelected] = useState(new Date());
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const timezone = data?.settings.defaultTimezone ?? "America/Denver";
  const periods = data?.periods ?? [];
  const tasks = data?.tasks ?? [];

  // Taken off the calendar straight away; a refused delete puts it back.
  function forget(change: (snapshot: Snapshot) => Snapshot) {
    const previous = qc.getQueryData<Snapshot>(["snapshot"]);
    qc.setQueryData<Snapshot>(["snapshot"], (current) => (current ? change(current) : current));
    return { previous };
  }
  const removePeriod = useMutation({
    mutationFn: ({ id, scope }: { id: string; scope: Scope }) => deletePeriod(id, scope),
    onMutate: async ({ id, scope }) => {
      await qc.cancelQueries({ queryKey: ["snapshot"] });
      const base = id.split("#occ#")[0];
      return forget((snapshot) => ({ ...snapshot, periods: snapshot.periods.filter((period) => (scope === "this" ? period.id !== id : scope === "series" ? period.id.split("#occ#")[0] !== base : period.id !== id)) }));
    },
    onSuccess: () => toast("Period deleted"),
    onError: (failure, _input, context) => {
      if (context?.previous) qc.setQueryData(["snapshot"], context.previous);
      toast(messageOf(failure), "error");
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["snapshot"] })
  });
  const removeTask = useMutation({
    mutationFn: deleteTask,
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ["snapshot"] });
      return forget((snapshot) => ({ ...snapshot, tasks: snapshot.tasks.filter((task) => task.id !== id) }));
    },
    onSuccess: () => toast("Task deleted"),
    onError: (failure, _id, context) => {
      if (context?.previous) qc.setQueryData(["snapshot"], context.previous);
      toast(messageOf(failure), "error");
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["snapshot"] })
  });

  const monthStart = startOfMonth(selected);
  const monthKey = format(monthStart, "yyyy-MM");
  const days = useMemo(() => {
    const gridStart = startOfWeek(startOfMonth(new Date(`${monthKey}-01T12:00`)));
    return Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));
  }, [monthKey]);
  // What is on each day, looked up once instead of for every cell.
  const byDay = useMemo(() => {
    const map = new Map<string, { periods: TimePeriod[]; tasks: Task[] }>();
    const at = (key: string) => map.get(key) ?? map.set(key, { periods: [], tasks: [] }).get(key)!;
    for (const period of periods) at(zonedDateKey(period.startAtUtc, timezone)).periods.push(period);
    for (const task of tasks) if (task.dueAtUtc) at(zonedDateKey(task.dueAtUtc, timezone)).tasks.push(task);
    for (const day of map.values()) day.periods.sort((a, b) => Date.parse(a.startAtUtc) - Date.parse(b.startAtUtc));
    return map;
  }, [periods, tasks, timezone]);
  const todayKey = zonedDateKey(new Date(), timezone);
  const selectedKey = format(selected, "yyyy-MM-dd");
  const selectedDay = byDay.get(selectedKey) ?? { periods: [], tasks: [] };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (target?.closest("input, textarea, select, [contenteditable=true]") || document.querySelector("[role=dialog]")) return;
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
      if (step) {
        event.preventDefault();
        setSelected((current) => addDays(current, step));
      } else if (event.key.toLowerCase() === "t") {
        setSelected(zonedNow(timezone));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [timezone]);

  const deleting = pendingDelete?.kind === "period" ? pendingDelete.item : null;
  const repeating = Boolean(deleting?.recurrenceRule && deleting.id.includes("#occ#"));
  function confirmPeriod(scope: Scope) {
    if (deleting) removePeriod.mutate({ id: deleting.id, scope });
    setPendingDelete(null);
  }

  return (
    <div className="flex h-full min-h-0 p-5">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col rounded-[14px] border border-line bg-panel p-4 shadow-panel">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h1 key={monthKey} className="anim-fade text-[26px] font-semibold">{format(selected, "MMMM yyyy")}</h1>
          <div className="flex items-center gap-2">
            {selectedKey !== todayKey && <button className="focus-ring anim-fade rounded-[10px] border border-line px-3 py-2 text-[13px] hover:bg-surface" onClick={() => setSelected(zonedNow(timezone))} title="Today (T)">Today</button>}
            <div className="flex items-center rounded-[10px] border border-line">
              <button className="focus-ring rounded-l-[10px] p-2 text-muted hover:bg-surface hover:text-ink" onClick={() => setSelected(addMonths(selected, -1))} aria-label="Previous month" title="Previous month"><ChevronLeft size={16} /></button>
              <button className="focus-ring rounded-r-[10px] border-l border-line p-2 text-muted hover:bg-surface hover:text-ink" onClick={() => setSelected(addMonths(selected, 1))} aria-label="Next month" title="Next month"><ChevronRight size={16} /></button>
            </div>
            <SidePanelToggle open={panelOpen} onChange={(open) => setSidePanel("calendar", open)} />
          </div>
        </div>
        {isError && !data ? (
          <LoadError title="The calendar could not be loaded" message={messageOf(error)} retrying={isFetching} onRetry={() => void refetch()} />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-auto">
            <div className="grid shrink-0 grid-cols-7 gap-px overflow-hidden rounded-t-[12px] border border-line">
              {WEEKDAYS.map((day) => <div key={day} className="bg-surface/60 px-3 py-2 text-[12px] font-medium text-muted">{day}</div>)}
            </div>
            <div key={monthKey} className="anim-fade grid min-h-[480px] flex-1 grid-cols-7 grid-rows-6 gap-px overflow-hidden rounded-b-[12px] border border-t-0 border-line">
              {days.map((day) => {
                const key = format(day, "yyyy-MM-dd");
                const items = byDay.get(key);
                const today = key === todayKey;
                const chosen = isSameDay(day, selected);
                const shown = [...(items?.periods ?? []).map((period) => ({ id: period.id, title: period.title, color: period.color as string | null })), ...(items?.tasks ?? []).map((task) => ({ id: task.id, title: task.title, color: null as string | null }))];
                return (
                  <button
                    key={key}
                    className={`relative min-h-0 overflow-hidden p-1.5 text-left shadow-[1px_1px_0_0_rgb(255_255_255/.09)] outline-none transition-colors duration-150 hover:bg-surface focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${today ? "bg-current/10" : day.getMonth() === monthStart.getMonth() ? "bg-surface/50" : ""} ${chosen ? "ring-2 ring-inset ring-accent" : ""}`}
                    onClick={() => setSelected(day)}
                    onDoubleClick={() => navigate(`/timeline?day=${key}`)}
                    aria-label={format(day, "EEEE, MMMM d")}
                    aria-pressed={chosen}
                  >
                    <span className="flex items-center justify-between gap-1">
                      <span className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[12px] font-semibold ${today ? "bg-accent text-white" : day.getMonth() !== monthStart.getMonth() ? "text-muted/50" : ""}`}>{format(day, "d")}</span>
                      {shown.length > CELL_ITEMS && <span className="rounded-full bg-surface px-1.5 text-[11px] leading-5 text-muted">+{shown.length - CELL_ITEMS}</span>}
                    </span>
                    {isLoading && !data ? (
                      day.getDate() % 3 === 0 && <div className="skeleton mt-1 h-4 w-4/5" />
                    ) : (
                      <div className={`mt-1 space-y-0.5 ${day.getMonth() !== monthStart.getMonth() ? "opacity-45" : ""}`}>
                        {shown.slice(0, CELL_ITEMS).map((item) => (
                          <div key={item.id} className={`truncate rounded px-1.5 py-0.5 text-[11px] leading-4 ${item.color ? "text-white" : "border border-line bg-surface"}`} style={item.color ? { backgroundColor: item.color } : undefined}>{item.title}</div>
                        ))}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <SidePanel open={panelOpen} label="Day details">
        <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
          <h2 className="min-w-0 truncate text-[18px] font-semibold">{format(selected, "EEEE, MMM d")}</h2>
          <div className="flex shrink-0 items-center gap-1">
            <button className="focus-ring rounded-[9px] p-1.5 text-muted hover:bg-surface hover:text-ink" onClick={() => navigate(`/timeline?day=${selectedKey}`)} aria-label="Open in timeline" title="Open in timeline"><ArrowUpRight size={16} /></button>
            <button className="focus-ring rounded-[9px] p-1.5 text-muted hover:bg-surface hover:text-ink" onClick={() => setSidePanel("calendar", false)} aria-label="Hide details" title="Hide details"><X size={16} /></button>
          </div>
        </div>
        {!data ? (
          <div className="mt-5 space-y-3" aria-hidden="true">
            <div className="skeleton h-4 w-1/3" />
            <div className="skeleton h-14 w-full" />
            <div className="skeleton h-14 w-full" />
          </div>
        ) : (
          <div key={selectedKey} className="anim-fade">
            <h3 className="mt-5 flex items-center justify-between text-[13px] font-semibold uppercase text-muted">Periods <span className="font-normal normal-case">{selectedDay.periods.length || ""}</span></h3>
            <div className="mt-2 space-y-2">
              {selectedDay.periods.map((period) => (
                <div key={period.id} className="group rounded-[10px] border border-line p-3 transition-colors hover:bg-surface/60" style={{ borderLeft: `4px solid ${period.color}` }}>
                  <div className="flex min-w-0 items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1.5 font-medium"><span className="truncate">{period.title}</span>{period.recurrenceRule && <Repeat2 size={13} className="shrink-0 text-muted" aria-label="Repeats" />}</div>
                      <div className="text-[12px] text-muted">{formatZoned(period.startAtUtc, timezone, "h:mm a")} - {formatZoned(period.endAtUtc, timezone, "h:mm a")}</div>
                    </div>
                    <button className="focus-ring inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-muted opacity-60 hover:bg-urgent/10 hover:text-urgent group-hover:opacity-100" onClick={() => setPendingDelete({ kind: "period", item: period })} aria-label={`Delete ${period.title}`} title="Delete">
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
              {!selectedDay.periods.length && <Empty>Nothing planned</Empty>}
            </div>
            <h3 className="mt-5 flex items-center justify-between text-[13px] font-semibold uppercase text-muted">Due tasks <span className="font-normal normal-case">{selectedDay.tasks.length || ""}</span></h3>
            <div className="mt-2 space-y-2">
              {selectedDay.tasks.map((task) => (
                <div key={task.id} className="group rounded-[10px] border border-line p-3 transition-colors hover:bg-surface/60">
                  <div className="flex min-w-0 items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className={`truncate font-medium ${task.status === "completed" ? "text-muted line-through" : ""}`}>{task.title}</div>
                      <div className="text-[12px] capitalize text-muted">{task.priority === "none" ? "No priority" : task.priority}{task.dueAtUtc ? ` · ${formatZoned(task.dueAtUtc, timezone, "h:mm a")}` : ""}</div>
                    </div>
                    <button className="focus-ring inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-muted opacity-60 hover:bg-urgent/10 hover:text-urgent group-hover:opacity-100" onClick={() => setPendingDelete({ kind: "task", item: task })} aria-label={`Delete ${task.title}`} title="Delete">
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
              {!selectedDay.tasks.length && <Empty>Nothing due</Empty>}
            </div>
          </div>
        )}
      </SidePanel>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete?.kind === "task" ? "Delete this task?" : repeating ? "Delete this repeating period?" : "Delete this period?"}
        detail={pendingDelete?.item.title}
        choices={pendingDelete?.kind === "task"
          ? [{ label: "Delete", tone: "danger", onPick: () => { removeTask.mutate(pendingDelete.item.id); setPendingDelete(null); } }]
          : repeating
            ? [{ label: "Only this one", onPick: () => confirmPeriod("this") }, { label: "This and later", onPick: () => confirmPeriod("following") }, { label: "All of them", tone: "danger", onPick: () => confirmPeriod("series") }]
            : [{ label: "Delete", tone: "danger", onPick: () => confirmPeriod("series") }]}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}

function Empty({ children }: { children: string }) {
  return <p className="rounded-[10px] border border-dashed border-line p-3 text-center text-[13px] text-muted">{children}</p>;
}
