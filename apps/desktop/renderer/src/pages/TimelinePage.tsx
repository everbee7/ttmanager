import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { addDays, differenceInMinutes, format } from "date-fns";
import * as ContextMenu from "@radix-ui/react-context-menu";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertCircle, ArrowRight, CalendarClock, CalendarDays, Check, ChevronLeft, ChevronRight, Clock3, Copy, Globe, ListChecks, Pencil, Plus, Repeat2, RotateCw, Trash2, X } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import type { Snapshot, Task, TimePeriod } from "@shared/contracts";
import { createPeriod, deletePeriod, getSnapshot, updatePeriod, updateTask } from "@/lib/api";
import { PeriodEditor, type PeriodSave } from "@/components/PeriodEditor";
import { RichTextView } from "@/components/RichTextEditor";
import { formatZoned, sameZonedDay, zonedDate, zonedDateTimeToUtc, zonedDayBoundsUtc, zonedHourPosition, zonedNow } from "@/lib/datetime";
import { contentToPlain } from "@/lib/richText";
import { SNAP_MINUTES, dragSpan, durationLabel, focusPeriod, layoutLanes, plannedMinutes, type DragMode, type Lane } from "@/lib/timeline";

const HOUR_HEIGHT = 72;
const MIN_BLOCK_HEIGHT = 24;
const GUTTER = 64;
type Scope = "this" | "following" | "series";
type MovePayload = { id: string; startAtUtc: string; endAtUtc: string; recurrenceEditScope?: Scope };
type Toast = { id: number; text: string; tone: "ok" | "error" };

export function TimelinePage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [editing, setEditing] = useState<TimePeriod | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorStart, setEditorStart] = useState<Date | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TimePeriod | null>(null);
  const [pendingMove, setPendingMove] = useState<{ period: TimePeriod; payload: MovePayload } | null>(null);
  const [selectedDay, setSelectedDay] = useState(new Date());
  const [now, setNow] = useState(() => Date.now());
  const [toasts, setToasts] = useState<Toast[]>([]);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const dateInputRef = useRef<HTMLInputElement | null>(null);
  const toastId = useRef(0);
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });

  function toast(text: string, tone: Toast["tone"] = "ok") {
    const id = ++toastId.current;
    setToasts((list) => [...list.slice(-2), { id, text, tone }]);
    window.setTimeout(() => setToasts((list) => list.filter((item) => item.id !== id)), tone === "error" ? 6000 : 2600);
  }

  const displayTimezone = data?.settings.defaultTimezone ?? "America/Denver";
  const rawPeriods = data?.periods ?? [];
  const allPeriods = useMemo(() => rawPeriods.map((period) => hydrateSeriesPeriod(period, rawPeriods)), [rawPeriods]);
  const tasks = data?.tasks ?? [];
  const dayKey = format(selectedDay, "yyyy-MM-dd");
  const isToday = sameZonedDay(new Date(now), selectedDay, displayTimezone);
  const periods = useMemo(
    () => allPeriods.filter((period) => sameZonedDay(period.startAtUtc, selectedDay, displayTimezone) || sameZonedDay(period.endAtUtc, selectedDay, displayTimezone)),
    [allPeriods, dayKey, displayTimezone]
  );
  const lanes = useMemo(() => layoutLanes(periods), [periods]);
  const bounds = useMemo(() => zonedDayBoundsUtc(selectedDay, displayTimezone), [dayKey, displayTimezone]);
  const planned = plannedMinutes(periods, Date.parse(bounds.startUtc), Date.parse(bounds.endUtc));
  const selectedPeriod = selectedId ? periods.find((period) => period.id === selectedId) ?? null : null;
  const detail = selectedPeriod ?? focusPeriod(periods, isToday ? now : Date.parse(bounds.startUtc));

  const save = useMutation({
    mutationFn: (payload: PeriodSave) => (payload.id ? updatePeriod({ ...payload, id: payload.id }) : createPeriod(payload)),
    onSuccess: async (_result, payload) => {
      setEditorOpen(false);
      setEditing(null);
      // A period saved on another day takes the view there, so it never seems to vanish.
      if (!sameZonedDay(payload.startAtUtc, selectedDay, displayTimezone) && !sameZonedDay(payload.endAtUtc, selectedDay, displayTimezone)) setSelectedDay(zonedDate(payload.startAtUtc, displayTimezone));
      toast(payload.id ? "Saved" : "Period added");
      await queryClient.refetchQueries({ queryKey: ["snapshot"] });
    }
  });
  const duplicate = useMutation({
    mutationFn: (payload: PeriodSave) => createPeriod(payload),
    onSuccess: () => {
      toast("Duplicated");
      return queryClient.invalidateQueries({ queryKey: ["snapshot"] });
    },
    onError: (failure) => toast(messageOf(failure), "error")
  });
  const remove = useMutation({
    mutationFn: ({ id, scope }: { id: string; scope?: Scope }) => deletePeriod(id, scope),
    onMutate: async ({ id, scope }) => {
      await queryClient.cancelQueries({ queryKey: ["snapshot"] });
      setEditorOpen(false);
      setEditing(null);
      setSelectedId(null);
      setPendingDelete(null);
      const baseID = basePeriodID(id);
      const previous = queryClient.getQueryData<Snapshot>(["snapshot"]);
      const cutoff = previous?.periods.find((item) => item.id === id)?.startAtUtc ?? "";
      queryClient.setQueryData<Snapshot>(["snapshot"], (current) => current ? {
        ...current,
        periods: current.periods.filter((period) => {
          if (scope === "series") return basePeriodID(period.id) !== baseID;
          if (scope === "following" && cutoff && basePeriodID(period.id) === baseID) return Date.parse(period.startAtUtc) < Date.parse(cutoff);
          return period.id !== id;
        })
      } : current);
      return { previous };
    },
    onSuccess: () => toast("Period deleted"),
    onError: (failure, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(["snapshot"], context.previous);
      toast(messageOf(failure), "error");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["snapshot"] })
  });
  const movePeriod = useMutation({
    mutationFn: (payload: MovePayload) => updatePeriod(payload),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["snapshot"] })
  });
  const unlinkTask = useMutation({
    mutationFn: ({ task, periodID }: { task: Task; periodID: string }) => updateTask({
      id: task.id,
      title: task.title,
      content: task.content,
      priority: task.priority,
      typeId: task.typeId,
      dueAtUtc: task.dueAtUtc,
      linkedPeriodIds: task.linkedPeriodIds.filter((id) => id !== periodID),
      recurrenceRule: task.recurrenceRule,
      recurrenceEditScope: "series"
    }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["snapshot"] }),
    onError: (failure) => toast(messageOf(failure), "error")
  });

  /** Shows the period in its new place straight away; puts it back if the service refuses. */
  function applyMove(payload: MovePayload) {
    void queryClient.cancelQueries({ queryKey: ["snapshot"] });
    const previous = queryClient.getQueryData<Snapshot>(["snapshot"]);
    queryClient.setQueryData<Snapshot>(["snapshot"], (current) => current ? {
      ...current,
      periods: current.periods.map((period) => (period.id === payload.id ? { ...period, startAtUtc: payload.startAtUtc, endAtUtc: payload.endAtUtc } : period))
    } : current);
    movePeriod.mutate(payload, {
      onError: (failure) => {
        if (previous) queryClient.setQueryData(["snapshot"], previous);
        toast(messageOf(failure), "error");
      }
    });
  }

  function requestMove(period: TimePeriod, payload: MovePayload) {
    if (period.startAtUtc === payload.startAtUtc && period.endAtUtc === payload.endAtUtc) return;
    if (period.recurrenceRule) setPendingMove({ period, payload });
    else applyMove(payload);
  }

  function openEditor(period: TimePeriod | null, start: Date | null = null) {
    save.reset();
    setEditing(period);
    setEditorStart(period ? null : start ?? defaultNewStart());
    setEditorOpen(true);
  }

  /** A new period starts at the next quarter hour today, or at 9:00 on any other day. */
  function defaultNewStart() {
    if (!isToday) return new Date(zonedDateTimeToUtc(selectedDay, "09:00", displayTimezone));
    const step = SNAP_MINUTES * 60_000;
    return new Date(Math.ceil(Date.now() / step) * step);
  }

  function goToDay(day: Date) {
    setSelectedDay(day);
    setSelectedId(null);
  }

  useEffect(() => {
    if (searchParams.get("add") !== "period") return;
    openEditor(null);
    setSearchParams({});
  }, [searchParams]);

  // The "now" line and what counts as past move with the clock.
  useEffect(() => {
    const handle = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(handle);
  }, []);

  // Bring the useful part of the day into view when the day changes, not every time a period is edited.
  const loaded = Boolean(data);
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !loaded) return;
    const first = periods.length ? Math.min(...periods.map((period) => zonedHourPosition(new Date(Math.max(Date.parse(period.startAtUtc), Date.parse(bounds.startUtc))), displayTimezone))) : 8;
    const anchor = isToday ? Math.min(first, zonedHourPosition(new Date(), displayTimezone) - 1.5) : first - 1;
    scroller.scrollTo({ top: Math.max(0, anchor * HOUR_HEIGHT), behavior: "smooth" });
  }, [dayKey, displayTimezone, loaded]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (target?.closest("input, textarea, select, [contenteditable=true], [role=dialog], [role=menu]") || document.querySelector("[role=dialog]")) return;
      const key = event.key.toLowerCase();
      if (event.key === "ArrowLeft") goToDay(addDays(selectedDay, -1));
      else if (event.key === "ArrowRight") goToDay(addDays(selectedDay, 1));
      else if (key === "t") goToDay(zonedNow(displayTimezone));
      else if (key === "n") openEditor(null);
      else if (event.key === "Escape") setSelectedId(null);
      else if (selectedPeriod && (event.key === "Delete" || event.key === "Backspace")) setPendingDelete(selectedPeriod);
      else if (selectedPeriod && key === "e") openEditor(selectedPeriod);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function onGridDoubleClick(event: React.MouseEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest("[data-period-block]")) return;
    const y = event.clientY - event.currentTarget.getBoundingClientRect().top;
    const minutes = Math.min(24 * 60 - SNAP_MINUTES, Math.max(0, Math.floor((y / HOUR_HEIGHT) * 60 / SNAP_MINUTES) * SNAP_MINUTES));
    const time = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    openEditor(null, new Date(zonedDateTimeToUtc(selectedDay, time, displayTimezone)));
  }

  const copyOf = (period: TimePeriod): PeriodSave => ({ title: `${period.title} copy`, description: period.description, startAtUtc: period.startAtUtc, endAtUtc: period.endAtUtc, sourceTimezone: period.sourceTimezone, category: period.category, color: period.color, notes: period.notes, recurrenceRule: null });
  const nowTop = zonedHourPosition(new Date(now), displayTimezone) * HOUR_HEIGHT;

  return (
    <div className="flex h-full flex-col p-5">
      <div className="mb-4 flex min-h-10 items-center justify-between gap-4">
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="text-[26px] font-semibold">Timeline</h1>
          {loaded && (
            <span key={`${dayKey}-${periods.length}-${planned}`} className="anim-fade truncate text-[13px] text-muted">
              {periods.length ? `${periods.length} ${periods.length === 1 ? "period" : "periods"} · ${durationLabel(planned)}` : "Nothing planned"}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {!isToday && <button className="focus-ring anim-fade rounded-[10px] border border-line px-3 py-2 text-[13px] transition hover:bg-panel" onClick={() => goToDay(zonedNow(displayTimezone))} title="Today (T)">Today</button>}
          <div className="flex items-center rounded-[10px] border border-line bg-panel">
            <button className="focus-ring rounded-l-[10px] p-2 text-muted transition hover:bg-surface hover:text-ink" onClick={() => goToDay(addDays(selectedDay, -1))} aria-label="Previous day" title="Previous day (←)"><ChevronLeft size={16} /></button>
            <button className="focus-ring relative flex min-w-[148px] items-center justify-center gap-2 px-2 py-2 text-[13px] font-medium transition hover:bg-surface" onClick={() => dateInputRef.current?.showPicker?.()} aria-label="Choose a day">
              <CalendarDays size={14} className="text-muted" />
              <span key={dayKey} className="anim-fade">{isToday ? `Today, ${format(selectedDay, "MMM d")}` : format(selectedDay, "EEE, MMM d")}</span>
              <input ref={dateInputRef} type="date" tabIndex={-1} aria-hidden="true" className="pointer-events-none absolute bottom-0 left-1/2 h-0 w-0 opacity-0" value={dayKey} onChange={(event) => { if (event.target.value) goToDay(new Date(`${event.target.value}T12:00`)); }} />
            </button>
            <button className="focus-ring rounded-r-[10px] p-2 text-muted transition hover:bg-surface hover:text-ink" onClick={() => goToDay(addDays(selectedDay, 1))} aria-label="Next day" title="Next day (→)"><ChevronRight size={16} /></button>
          </div>
          <button className="focus-ring inline-flex items-center gap-1.5 rounded-[10px] bg-accent px-3 py-2 text-[13px] font-semibold text-surface transition hover:brightness-110" onClick={() => openEditor(null)} title="New period (N)"><Plus size={16} /> Add period</button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_340px] gap-4">
        <div ref={scrollerRef} className="scroll-smooth-ui relative min-h-0 overflow-auto rounded-[14px] border border-line bg-panel shadow-panel">
          {isError && !data ? (
            <div className="anim-fade flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <AlertCircle size={28} className="text-urgent" />
              <div className="text-[14px] font-medium">The timeline could not be loaded</div>
              <div className="max-w-[360px] text-[12px] text-muted">{messageOf(error)}</div>
              <button className="focus-ring inline-flex items-center gap-2 rounded-[10px] border border-line px-3 py-2 text-[13px] transition hover:bg-surface" onClick={() => void refetch()} disabled={isFetching}>
                <RotateCw size={14} className={isFetching ? "anim-spin" : ""} /> Try again
              </button>
            </div>
          ) : (
            <div className="relative" style={{ height: HOUR_HEIGHT * 24, marginLeft: GUTTER }} onDoubleClick={onGridDoubleClick}>
              {Array.from({ length: 24 }, (_, hour) => (
                <div key={hour} className="pointer-events-none absolute left-0 right-0 border-t border-line/70" style={{ top: hour * HOUR_HEIGHT }}>
                  {hour > 0 && <span className="absolute -top-2 w-[52px] text-right text-[11px] tabular-nums text-muted" style={{ left: -GUTTER }}>{format(new Date(2026, 0, 1, hour), "h a")}</span>}
                  <div className="border-t border-dashed border-line/40" style={{ marginTop: HOUR_HEIGHT / 2 - 1 }} />
                </div>
              ))}
              {isToday && (
                <div className="pointer-events-none absolute left-0 right-0 z-[5] transition-[top] duration-700" style={{ top: nowTop }} aria-hidden="true">
                  <span className="absolute -top-2 w-[52px] rounded bg-current text-center text-[10px] font-semibold tabular-nums leading-4 text-surface" style={{ left: -GUTTER + 4 }}>{formatZoned(new Date(now), displayTimezone, "h:mm")}</span>
                  <span className="now-dot absolute -left-1 -top-1 h-2 w-2 rounded-full bg-current" />
                  <div className="border-t-2 border-current" />
                </div>
              )}
              {isLoading && <TimelineSkeleton />}
              {loaded && (
                <div key={dayKey} className="anim-fade">
                  {periods.map((period) => (
                    <PeriodBlock
                      key={period.id}
                      period={period}
                      lane={lanes[period.id] ?? { lane: 0, lanes: 1 }}
                      selected={selectedPeriod?.id === period.id}
                      dayStartMs={Date.parse(bounds.startUtc)}
                      dayEndMs={Date.parse(bounds.endUtc)}
                      now={now}
                      timezone={displayTimezone}
                      held={pendingMove?.period.id === period.id ? pendingMove.payload : null}
                      onSelect={() => setSelectedId(period.id)}
                      onEdit={() => openEditor(period)}
                      onDuplicate={() => duplicate.mutate(copyOf(period))}
                      onTomorrow={() => requestMove(period, { id: period.id, startAtUtc: addDays(new Date(period.startAtUtc), 1).toISOString(), endAtUtc: addDays(new Date(period.endAtUtc), 1).toISOString() })}
                      onDelete={() => setPendingDelete(period)}
                      onMove={(payload) => requestMove(period, payload)}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <PeriodDetail
          loading={isLoading}
          emptyDay={periods.length === 0}
          period={detail}
          tasks={tasks}
          timezone={displayTimezone}
          now={now}
          onUnlinkTask={(task, periodID) => unlinkTask.mutate({ task, periodID })}
          onEdit={(period) => openEditor(period)}
          onDuplicate={(period) => duplicate.mutate(copyOf(period))}
          onDelete={(period) => setPendingDelete(period)}
          onAdd={() => openEditor(null)}
        />
      </div>

      <PeriodEditor
        open={editorOpen}
        period={editing}
        defaultTimezone={displayTimezone}
        defaultStart={editorStart}
        saving={save.isPending}
        saveError={save.isError ? messageOf(save.error) : ""}
        onOpenChange={setEditorOpen}
        onSave={(payload) => save.mutate(payload)}
        onDelete={(id, scope) => remove.mutate({ id, scope })}
      />
      <ScopeDialog
        open={Boolean(pendingDelete)}
        title="Delete period"
        tone="urgent"
        period={pendingDelete}
        range={pendingDelete ? { startAtUtc: pendingDelete.startAtUtc, endAtUtc: pendingDelete.endAtUtc } : null}
        timezone={displayTimezone}
        confirmLabel="Delete"
        onClose={() => setPendingDelete(null)}
        onPick={(scope) => pendingDelete && remove.mutate({ id: pendingDelete.id, scope })}
      />
      <ScopeDialog
        open={Boolean(pendingMove)}
        title="Move repeating period"
        tone="accent"
        period={pendingMove?.period ?? null}
        range={pendingMove?.payload ?? null}
        timezone={displayTimezone}
        confirmLabel="Move"
        onClose={() => setPendingMove(null)}
        onPick={(scope) => {
          if (!pendingMove) return;
          const payload = { ...pendingMove.payload, recurrenceEditScope: scope };
          setPendingMove(null);
          applyMove(payload);
        }}
      />
      <div className="pointer-events-none fixed bottom-6 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2" aria-live="polite">
        {toasts.map((item) => (
          <div key={item.id} className={`anim-rise pointer-events-auto flex max-w-[420px] items-center gap-2 rounded-full border px-4 py-2 text-[13px] font-medium shadow-[0_10px_30px_rgba(0,0,0,.4)] ${item.tone === "error" ? "border-urgent/50 bg-[hsl(2_60%_16%)] text-[hsl(2_90%_86%)]" : "border-line bg-panel text-ink"}`} role={item.tone === "error" ? "alert" : "status"}>
            {item.tone === "error" ? <AlertCircle size={15} className="shrink-0" /> : <Check size={15} className="shrink-0 text-accent" />}
            <span className="min-w-0 break-words">{item.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function messageOf(failure: unknown) {
  const text = failure instanceof Error ? failure.message.trim() : "";
  return text ? text[0].toUpperCase() + text.slice(1) : "Something went wrong";
}

function TimelineSkeleton() {
  const blocks = [{ top: 8.5, height: 1.5 }, { top: 10.5, height: 1 }, { top: 13, height: 2 }, { top: 16, height: 0.75 }];
  return (
    <div aria-busy="true" aria-label="Loading">
      {blocks.map((block) => <div key={block.top} className="skeleton absolute left-4 right-6" style={{ top: block.top * HOUR_HEIGHT, height: block.height * HOUR_HEIGHT - 4 }} />)}
    </div>
  );
}

type BlockProps = {
  period: TimePeriod;
  lane: Lane;
  selected: boolean;
  dayStartMs: number;
  dayEndMs: number;
  now: number;
  timezone: string;
  /** A move waiting for the "this one or all of them" answer: the block stays where it was dropped. */
  held: MovePayload | null;
  onSelect: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onTomorrow: () => void;
  onDelete: () => void;
  onMove: (payload: MovePayload) => void;
};

function PeriodBlock({ period, lane, selected, dayStartMs, dayEndMs, now, timezone, held, onSelect, onEdit, onDuplicate, onTomorrow, onDelete, onMove }: BlockProps) {
  const [drag, setDrag] = useState<{ startMs: number; endMs: number } | null>(null);
  const startMs = drag?.startMs ?? (held ? Date.parse(held.startAtUtc) : Date.parse(period.startAtUtc));
  const endMs = drag?.endMs ?? (held ? Date.parse(held.endAtUtc) : Date.parse(period.endAtUtc));
  const visibleStart = Math.max(startMs, dayStartMs);
  const visibleEnd = Math.min(endMs, dayEndMs);
  const top = Math.max(0, differenceInMinutes(visibleStart, dayStartMs) / 60 * HOUR_HEIGHT);
  const height = Math.max(MIN_BLOCK_HEIGHT, (visibleEnd - visibleStart) / 3_600_000 * HOUR_HEIGHT - 2);
  const gap = 6;
  const width = `calc((100% - 2rem - ${(lane.lanes - 1) * gap}px) / ${lane.lanes})`;
  const left = `calc(0.75rem + ${lane.lane} * (${width} + ${gap}px))`;
  const done = period.status === "completed" || period.status === "skipped";
  const past = endMs <= now;
  const current = startMs <= now && now < endMs;
  const timeText = `${formatZoned(new Date(startMs), timezone, "h:mm")} – ${formatZoned(new Date(endMs), timezone, "h:mm a")}`;
  const compact = height < 44;

  function beginPointer(mode: DragMode, event: React.PointerEvent) {
    if (event.button !== 0) return;
    event.stopPropagation();
    if (mode !== "move") event.preventDefault();
    const initialY = event.clientY;
    const from = { startMs: Date.parse(period.startAtUtc), endMs: Date.parse(period.endAtUtc) };
    let latest: { startMs: number; endMs: number } | null = null;
    const onPointerMove = (moveEvent: PointerEvent) => {
      const distance = moveEvent.clientY - initialY;
      // A few pixels of wobble is a click, not a drag.
      if (!latest && Math.abs(distance) < 4) return;
      latest = dragSpan(mode, from.startMs, from.endMs, distance / HOUR_HEIGHT * 60);
      setDrag(latest);
    };
    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("keydown", onKeyDown, true);
      const result = latest;
      setDrag(null);
      if (commit && result) onMove({ id: period.id, startAtUtc: new Date(result.startMs).toISOString(), endAtUtc: new Date(result.endMs).toISOString() });
    };
    const onPointerUp = () => finish(true);
    // Esc drops the period back where it was.
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== "Escape") return;
      keyEvent.stopPropagation();
      finish(false);
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("keydown", onKeyDown, true);
  }

  const item = "flex cursor-default items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-[13px] outline-none data-[highlighted]:bg-surface";
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <button
          data-period-block
          data-dragging={Boolean(drag)}
          className={`period-block focus-ring group absolute overflow-hidden rounded-[10px] border text-left ${drag ? "z-30 cursor-grabbing shadow-[0_14px_34px_rgba(0,0,0,.5)]" : "z-10 cursor-grab hover:z-[15] hover:shadow-[0_6px_18px_rgba(0,0,0,.35)]"} ${selected ? "border-accent shadow-[0_0_0_1px_hsl(var(--accent)),0_8px_22px_rgba(0,0,0,.35)]" : "border-transparent"} ${past && !drag && !selected ? "opacity-60 hover:opacity-100" : ""}`}
          style={{ top, height, left, width, background: `color-mix(in srgb, ${period.color} ${selected || drag ? 26 : 18}%, hsl(var(--panel)))` }}
          onClick={onSelect}
          onDoubleClick={(event) => { event.stopPropagation(); onEdit(); }}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); onEdit(); } }}
          onPointerDown={(event) => beginPointer("move", event)}
          aria-label={`${period.title}, ${timeText}`}
          aria-pressed={selected}
        >
          <span className="absolute inset-y-0 left-0 w-1" style={{ background: period.color }} aria-hidden="true" />
          <span className="absolute inset-x-0 top-0 z-10 h-1.5 cursor-ns-resize" onPointerDown={(event) => beginPointer("start", event)} aria-hidden="true">
            <span className="mx-auto mt-[2px] block h-[3px] w-7 rounded-full bg-ink/50 opacity-0 transition-opacity group-hover:opacity-100" />
          </span>
          <span className={`flex h-full min-w-0 pl-3 pr-2 ${compact ? "items-center gap-2" : "flex-col justify-start pt-1.5"}`}>
            <span className="flex min-w-0 items-center gap-1.5">
              {done && <Check size={13} className="shrink-0 text-muted" />}
              <span className={`truncate text-[13px] font-semibold leading-5 ${done ? "text-muted line-through" : ""}`}>{period.title}</span>
              {period.recurrenceRule && <Repeat2 size={12} className="shrink-0 text-muted" aria-label="Repeats" />}
              {current && !compact && <span className="shrink-0 rounded-full bg-current px-1.5 text-[10px] font-bold leading-4 text-surface">Now</span>}
            </span>
            <span className={`truncate text-[11.5px] tabular-nums ${drag ? "font-semibold text-ink" : "text-muted"} ${compact ? "shrink-0" : ""}`}>
              {timeText}
              {!compact && !drag && <span> · {period.category}{period.linkedTaskCount ? ` · ${period.linkedTaskCount} ${period.linkedTaskCount === 1 ? "task" : "tasks"}` : ""}</span>}
              {drag && <span> · {durationLabel((endMs - startMs) / 60_000)}</span>}
            </span>
          </span>
          <span className="absolute inset-x-0 bottom-0 z-10 h-1.5 cursor-ns-resize" onPointerDown={(event) => beginPointer("end", event)} aria-hidden="true">
            <span className="mx-auto mt-[1px] block h-[3px] w-7 rounded-full bg-ink/50 opacity-0 transition-opacity group-hover:opacity-100" />
          </span>
        </button>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="anim-menu z-50 min-w-44 rounded-[12px] border border-line bg-panel p-1 shadow-[0_14px_34px_rgba(0,0,0,.45)]">
          <ContextMenu.Item className={item} onSelect={onEdit}><Pencil size={14} className="text-muted" /> Edit</ContextMenu.Item>
          <ContextMenu.Item className={item} onSelect={onDuplicate}><Copy size={14} className="text-muted" /> Duplicate</ContextMenu.Item>
          <ContextMenu.Item className={item} onSelect={onTomorrow}><ArrowRight size={14} className="text-muted" /> Move to next day</ContextMenu.Item>
          <ContextMenu.Separator className="my-1 h-px bg-line" />
          <ContextMenu.Item className={`${item} text-urgent data-[highlighted]:bg-urgent/10`} onSelect={onDelete}><Trash2 size={14} /> Delete</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

type DetailProps = {
  loading: boolean;
  /** Nothing is planned on the day being shown. */
  emptyDay: boolean;
  period: TimePeriod | null;
  tasks: Task[];
  timezone: string;
  now: number;
  onUnlinkTask: (task: Task, periodID: string) => void;
  onEdit: (period: TimePeriod) => void;
  onDuplicate: (period: TimePeriod) => void;
  onDelete: (period: TimePeriod) => void;
  onAdd: () => void;
};

function PeriodDetail({ loading, emptyDay, period, tasks, timezone, now, onUnlinkTask, onEdit, onDuplicate, onDelete, onAdd }: DetailProps) {
  if (loading) {
    return (
      <aside className="h-full min-h-0 space-y-3 rounded-[14px] border border-line bg-panel p-4 shadow-panel" aria-busy="true">
        <div className="skeleton h-6 w-2/3" />
        <div className="skeleton h-4 w-1/2" />
        <div className="skeleton h-24 w-full" />
        <div className="skeleton h-16 w-full" />
      </aside>
    );
  }
  if (!period) {
    return (
      <aside className="flex h-full min-h-0 flex-col items-center justify-center gap-3 rounded-[14px] border border-line bg-panel p-6 text-center shadow-panel">
        <CalendarClock size={30} strokeWidth={1.5} className="text-muted/60" />
        <div className="text-[13px] text-muted">{emptyDay ? "Nothing planned" : "No period selected"}</div>
        <button className="focus-ring inline-flex items-center gap-1.5 rounded-[10px] border border-line px-3 py-1.5 text-[13px] transition hover:bg-surface" onClick={onAdd}><Plus size={14} /> Add period</button>
      </aside>
    );
  }
  const linkedTasks = tasks.filter((task) => task.linkedPeriodIds.includes(basePeriodID(period.id)));
  const startMs = Date.parse(period.startAtUtc);
  const endMs = Date.parse(period.endAtUtc);
  const state = period.status === "completed" ? "Done" : period.status === "skipped" ? "Skipped" : startMs <= now && now < endMs ? "Now" : endMs <= now ? "Past" : "Upcoming";
  const sameDay = formatZoned(period.startAtUtc, timezone, "yyyy-MM-dd") === formatZoned(period.endAtUtc, timezone, "yyyy-MM-dd");
  const description = contentToPlain(period.description);
  const notes = contentToPlain(period.notes);
  return (
    <aside className="scroll-smooth-ui h-full min-h-0 overflow-auto rounded-[14px] border border-line bg-panel shadow-panel">
      <div key={period.id} className="anim-fade">
        <div className="border-b border-line p-4" style={{ background: `linear-gradient(180deg, color-mix(in srgb, ${period.color} 16%, transparent), transparent)` }}>
          <div className="mb-2 flex items-center gap-1.5">
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${state === "Now" ? "bg-current text-surface" : "bg-surface text-muted"}`}>{state}</span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface px-2 py-0.5 text-[11px] text-muted"><span className="h-2 w-2 rounded-full" style={{ background: period.color }} />{period.category}</span>
            <span className="flex-1" />
            <IconButton label="Edit (E)" onClick={() => onEdit(period)}><Pencil size={14} /></IconButton>
            <IconButton label="Duplicate" onClick={() => onDuplicate(period)}><Copy size={14} /></IconButton>
            <IconButton label="Delete (Del)" tone="urgent" onClick={() => onDelete(period)}><Trash2 size={14} /></IconButton>
          </div>
          <h2 className="break-words text-[18px] font-semibold leading-6">{period.title}</h2>
          <div className="mt-3 space-y-1.5 text-[13px]">
            <InfoRow icon={<Clock3 size={14} />}>
              <span className="tabular-nums">{formatZoned(period.startAtUtc, timezone, "EEE, MMM d · h:mm a")} – {formatZoned(period.endAtUtc, timezone, sameDay ? "h:mm a" : "MMM d, h:mm a")}</span>
              <span className="text-muted"> · {durationLabel((endMs - startMs) / 60_000)}</span>
            </InfoRow>
            {period.recurrenceRule && <InfoRow icon={<Repeat2 size={14} />}>{repeatLabel(period)}</InfoRow>}
            {period.sourceTimezone !== timezone && <InfoRow icon={<Globe size={14} />}>{period.sourceTimezone}</InfoRow>}
          </div>
        </div>
        <div className="space-y-4 p-4">
          {description && <TextSection title="Description" value={period.description} />}
          {notes && <TextSection title="Notes" value={period.notes} />}
          <section>
            <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted"><ListChecks size={13} /> Tasks{linkedTasks.length ? ` · ${linkedTasks.length}` : ""}</h3>
            <div className="space-y-1.5">
              {linkedTasks.map((task) => (
                <div key={task.id} className="group/task flex items-start gap-2 rounded-[10px] border border-line bg-surface/60 px-3 py-2 transition hover:border-muted/60">
                  <div className="min-w-0 flex-1">
                    <div className={`truncate text-[13px] font-medium ${task.status === "completed" ? "text-muted line-through" : ""}`}>{task.title}</div>
                    {contentToPlain(task.content) && <div className="mt-0.5 line-clamp-2 text-[12px] text-muted">{contentToPlain(task.content)}</div>}
                  </div>
                  <span className="mt-0.5 shrink-0 rounded bg-panel px-1.5 py-0.5 text-[10px] uppercase text-muted">{task.priority}</span>
                  <button className="focus-ring -mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] text-muted opacity-0 transition hover:bg-urgent/10 hover:text-urgent focus-visible:opacity-100 group-hover/task:opacity-100" onClick={() => onUnlinkTask(task, basePeriodID(period.id))} aria-label={`Unlink ${task.title}`} title="Unlink">
                    <X size={13} />
                  </button>
                </div>
              ))}
              {!linkedTasks.length && <div className="rounded-[10px] border border-dashed border-line px-3 py-2.5 text-[12px] text-muted">No linked tasks</div>}
            </div>
          </section>
        </div>
      </div>
    </aside>
  );
}

function TextSection({ title, value }: { title: string; value?: string | null }) {
  return (
    <section>
      <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</h3>
      <RichTextView value={value} className="break-words text-[13px] leading-5 text-ink" />
    </section>
  );
}

function InfoRow({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <div className="flex items-start gap-2"><span className="mt-[3px] shrink-0 text-muted">{icon}</span><span className="min-w-0">{children}</span></div>;
}

function IconButton({ label, tone, onClick, children }: { label: string; tone?: "urgent"; onClick: () => void; children: ReactNode }) {
  return (
    <button className={`focus-ring inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-muted transition ${tone === "urgent" ? "hover:bg-urgent/10 hover:text-urgent" : "hover:bg-surface hover:text-ink"}`} onClick={onClick} aria-label={label} title={label}>
      {children}
    </button>
  );
}

type ScopeDialogProps = {
  open: boolean;
  title: string;
  tone: "accent" | "urgent";
  period: TimePeriod | null;
  range: { startAtUtc: string; endAtUtc: string } | null;
  timezone: string;
  confirmLabel: string;
  onClose: () => void;
  onPick: (scope: Scope) => void;
};

/** Confirms a delete or a move. A repeating period also asks how much of the series it applies to. */
function ScopeDialog({ open, title, tone, period, range, timezone, confirmLabel, onClose, onPick }: ScopeDialogProps) {
  // Keep showing the period while the dialog animates away.
  const [shown, setShown] = useState<{ period: TimePeriod; range: { startAtUtc: string; endAtUtc: string } } | null>(null);
  useEffect(() => {
    if (period && range) setShown({ period, range });
  }, [period?.id, range?.startAtUtc, range?.endAtUtc]);
  const repeating = Boolean(shown?.period.recurrenceRule);
  const strong = tone === "accent" ? "bg-accent font-semibold text-surface" : "bg-urgent font-semibold text-white";
  const plain = "focus-ring rounded-[10px] border border-line px-3 py-2 text-[13px] transition hover:bg-surface";
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content className="anim-dialog fixed left-1/2 top-1/2 z-50 w-[400px] -translate-x-1/2 -translate-y-1/2 rounded-[16px] border border-line bg-panel p-5 shadow-[0_24px_60px_rgba(0,0,0,.45)]" aria-describedby={undefined}>
          <Dialog.Title className="text-[16px] font-semibold">{title}</Dialog.Title>
          {shown && (
            <div className="mt-3 flex items-center gap-3 rounded-[12px] border border-line bg-surface/70 p-3">
              <span className="h-9 w-1 shrink-0 rounded-full" style={{ background: shown.period.color }} />
              <div className="min-w-0">
                <div className="truncate text-[14px] font-semibold">{shown.period.title}</div>
                <div className="mt-0.5 text-[12px] tabular-nums text-muted">{formatZoned(shown.range.startAtUtc, timezone, "EEE, MMM d · h:mm a")} – {formatZoned(shown.range.endAtUtc, timezone, "h:mm a")}</div>
              </div>
            </div>
          )}
          {repeating ? (
            <div className="mt-4 grid gap-2">
              <button className={`${plain} text-left`} onClick={() => onPick("this")} autoFocus>Only this one</button>
              <button className={`${plain} text-left`} onClick={() => onPick("following")}>This and later ones</button>
              <button className={`focus-ring rounded-[10px] px-3 py-2 text-left text-[13px] transition hover:brightness-110 ${strong}`} onClick={() => onPick("series")}>All of them</button>
              <button className="focus-ring mt-1 rounded-[10px] px-3 py-2 text-[13px] text-muted transition hover:bg-surface hover:text-ink" onClick={onClose}>Cancel</button>
            </div>
          ) : (
            <div className="mt-5 flex justify-end gap-2">
              <button className={plain} onClick={onClose}>Cancel</button>
              <button className={`focus-ring rounded-[10px] px-3.5 py-2 text-[13px] transition hover:brightness-110 ${strong}`} onClick={() => onPick("series")} autoFocus>{confirmLabel}</button>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function basePeriodID(id: string) {
  return id.split("#occ#")[0];
}

/** Occurrences of a series do not all carry the rule; give each one its series' rule. */
function hydrateSeriesPeriod(period: TimePeriod, allPeriods: TimePeriod[]) {
  if (period.recurrenceRule) return period;
  const inferredRule = inferredRecurrenceRule(period, allPeriods);
  return inferredRule ? { ...period, recurrenceRule: inferredRule } : period;
}

function repeatLabel(period: TimePeriod) {
  const rule = period.recurrenceRule;
  if (!rule || rule.frequency === "none") return "Does not repeat";
  const every = rule.intervalCount > 1 ? `Every ${rule.intervalCount} ` : "Every ";
  if (rule.frequency === "daily") return `${every}${rule.intervalCount > 1 ? "days" : "day"}`;
  if (rule.frequency === "weekdays") return "Every weekday";
  if (rule.frequency === "weekly") return `${every}${rule.intervalCount > 1 ? "weeks" : "week"}`;
  if (rule.frequency === "monthly") return `${every}${rule.intervalCount > 1 ? "months" : "month"}`;
  return "Repeats";
}

function inferredRecurrenceRule(period: TimePeriod, allPeriods: TimePeriod[]) {
  const periodBaseID = basePeriodID(period.id);
  const sameSeriesRule = allPeriods.find((candidate) => basePeriodID(candidate.id) === periodBaseID && candidate.recurrenceRule)?.recurrenceRule;
  if (sameSeriesRule) return sameSeriesRule;

  const start = new Date(period.startAtUtc);
  const duration = Date.parse(period.endAtUtc) - Date.parse(period.startAtUtc);
  const hasDailyMatch = allPeriods.some((candidate) => {
    if (candidate.id === period.id || candidate.title !== period.title) return false;
    if (Date.parse(candidate.endAtUtc) - Date.parse(candidate.startAtUtc) !== duration) return false;
    const candidateStart = new Date(candidate.startAtUtc);
    const dayDelta = Math.round((Date.UTC(candidateStart.getUTCFullYear(), candidateStart.getUTCMonth(), candidateStart.getUTCDate()) - Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate())) / 86400000);
    return dayDelta > 0 && candidateStart.getUTCHours() === start.getUTCHours() && candidateStart.getUTCMinutes() === start.getUTCMinutes();
  });
  return hasDailyMatch ? { frequency: "daily" as const, intervalCount: 1, weekdays: [], monthRule: null, startsOn: null, endsOn: null, occurrenceCount: null } : null;
}
