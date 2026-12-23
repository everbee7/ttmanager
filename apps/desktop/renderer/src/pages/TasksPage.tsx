import { contentToPlain } from "@/lib/richText";
import { RichTextView } from "@/components/RichTextEditor";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Popover from "@radix-ui/react-popover";
import { ArrowRightLeft, CalendarClock, CheckCheck, Edit3, GripVertical, Plus, Search, SlidersHorizontal, Trash2, X } from "lucide-react";
import type { DragEvent, ReactNode } from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Fuse from "fuse.js";
import { completeTask, createTask, deleteTasks, getSnapshot, restoreTasks, updateSettings, updateTask } from "@/lib/api";
import { TaskEditor } from "@/components/TaskEditor";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { LoadError, SidePanel, SidePanelToggle } from "@/components/ui";
import { messageOf, toast } from "@/lib/toast";
import { useUiStore } from "@/store/uiStore";
import { StepManager } from "@/components/StepManager";
import { DEFAULT_BOARD_STEPS, type BoardStep, type Snapshot, type Task, type TaskType, type TimePeriod } from "@shared/contracts";
import { useSearchParams } from "react-router-dom";
import { formatZoned, zonedDayBoundsUtc, zonedNow } from "@/lib/datetime";
import { SMART_STEP_INFO, createCustomStep, insertStep, insertStepAfter, moveStep, placeCards, returnSteps, shiftStep, smartStepFor, stepForTask, visibleSteps, type DayBounds } from "@/lib/boardSteps";
import { ColumnMenu } from "@/components/ColumnMenu";

type TaskSavePayload = { id?: string; title: string; content: string | null; priority: Task["priority"]; typeId: string | null; dueAtUtc: string | null; stepId?: string | null; linkedPeriodIds: string[]; recurrenceRule: Task["recurrenceRule"]; recurrenceEditScope?: "this" | "following" | "series" };
type Column = { id: string; label: string; hint: string; color: string; kind: BoardStep["kind"]; tasks: Task[] };
type BoardOrder = Record<string, string[]>;

const STEP_MIME = "application/x-ttmanager-step";

export function TasksPage() {
  const qc = useQueryClient();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Task | null>(null);
  const [editing, setEditing] = useState<Task | null>(null);
  const [draggingID, setDraggingID] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ columnID: string; index: number } | null>(null);
  const [boardOrder, setBoardOrder] = useState<BoardOrder>({});
  const [editorOpen, setEditorOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [pendingDelete, setPendingDelete] = useState<Task[] | null>(null);
  // Cards picked with Ctrl or Shift, to delete or move together.
  const [marks, setMarks] = useState<ReadonlySet<string>>(new Set());
  // The card a Shift+click counts from.
  const anchor = useRef<string | null>(null);
  // Columns about to be deleted, with the tasks shown in them.
  const [pendingColumns, setPendingColumns] = useState<{ next: BoardStep[]; removed: BoardStep[]; ids: string[] } | null>(null);
  // Where a task was just dropped, until the service has confirmed the move.
  const [movedTo, setMovedTo] = useState<Record<string, string>>({});
  const panelOpen = useUiStore((state) => state.sidePanels.tasks);
  const setSidePanel = useUiStore((state) => state.setSidePanel);
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const tasks = data?.tasks ?? [];
  const taskTypes = data?.taskTypes ?? [];
  const periods = data?.periods ?? [];
  const timezone = data?.settings.defaultTimezone ?? "America/Denver";
  const steps = data?.settings.boardSteps ?? DEFAULT_BOARD_STEPS;
  const shownSteps = useMemo(() => visibleSteps(steps), [steps]);
  const [stepManagerOpen, setStepManagerOpen] = useState(false);
  const [newTaskStepID, setNewTaskStepID] = useState<string | null>(null);
  const [renamingStepID, setRenamingStepID] = useState<string | null>(null);
  const [addingStep, setAddingStep] = useState(false);
  const [draggingStepID, setDraggingStepID] = useState<string | null>(null);
  const visible = useMemo(() => filterTasks(tasks, query), [query, tasks]);
  const columns = useMemo(() => buildColumns(visible, steps, boardOrder, timezone, movedTo), [visible, steps, boardOrder, timezone, movedTo]);
  const taskCountsByStep = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const task of tasks) if (task.stepId) counts[task.stepId] = (counts[task.stepId] ?? 0) + 1;
    return counts;
  }, [tasks]);
  /** The marked tasks, in the order of the board. */
  const marked = useMemo(() => columns.flatMap((column) => column.tasks).filter((task) => marks.has(task.id)), [columns, marks]);
  const selectedTask = selected ? tasks.find((task) => task.id === selected.id) ?? null : visible[0] ?? null;
  const move = useMutation({
    mutationFn: async ({ tasks: moving, columnID }: { tasks: Task[]; columnID: string }) => {
      for (const task of moving) await moveTaskToColumn(task, columnID, steps, timezone);
    },
    // The cards sit in their new column straight away; a refused move puts them back.
    onMutate: ({ tasks: moving, columnID }) => setMovedTo((current) => ({ ...current, ...Object.fromEntries(moving.map((task) => [task.id, columnID])) })),
    onError: (failure) => toast(messageOf(failure), "error"),
    onSettled: async (_result, _failure, { tasks: moving }) => {
      await qc.invalidateQueries({ queryKey: ["snapshot"] });
      setMovedTo((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !moving.some((task) => task.id === id))));
    }
  });
  const unlinkPeriod = useMutation({
    mutationFn: ({ task, periodID }: { task: Task; periodID: string }) => updateTaskPayload(task, { linkedPeriodIds: task.linkedPeriodIds.filter((id) => id !== periodID) }),
    onError: (failure) => toast(messageOf(failure), "error"),
    onSettled: () => qc.invalidateQueries({ queryKey: ["snapshot"] })
  });
  const save = useMutation({
    mutationFn: (payload: TaskSavePayload) => {
      if (!payload.id) return createTask({ ...payload, stepId: newTaskStepID });
      // A new due date decides the column again when the card was placed by hand in a built-in one.
      const before = tasks.find((task) => task.id === payload.id);
      const placedInSmart = Boolean(before?.stepId && steps.some((step) => step.id === before.stepId && step.kind === "smart"));
      const dueChanged = before !== undefined && (before.dueAtUtc || "") !== (payload.dueAtUtc || "");
      return updateTask({ ...payload, id: payload.id, ...(placedInSmart && dueChanged ? { stepId: "" } : {}) });
    },
    onSuccess: async (_result, payload) => {
      // Wait for the board to have the task before the dialog leaves, so nothing flickers.
      await qc.invalidateQueries({ queryKey: ["snapshot"] });
      setEditorOpen(false);
      setEditing(null);
      setNewTaskStepID(null);
      toast(payload.id ? "Saved" : "Task added");
    }
  });
  const saveSteps = useMutation({
    mutationFn: (next: BoardStep[]) => updateSettings({ boardSteps: next }),
    onMutate: async (next) => {
      await qc.cancelQueries({ queryKey: ["snapshot"] });
      const previous = qc.getQueryData<Snapshot>(["snapshot"]);
      qc.setQueryData<Snapshot>(["snapshot"], (current) => current ? { ...current, settings: { ...current.settings, boardSteps: next } } : current);
      return { previous };
    },
    onSuccess: () => setStepManagerOpen(false),
    onError: (_error, _next, context) => {
      if (context?.previous) qc.setQueryData(["snapshot"], context.previous);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["snapshot"] })
  });
  function renameStep(stepID: string, label: string) {
    setRenamingStepID(null);
    const trimmed = label.trim();
    const current = steps.find((step) => step.id === stepID);
    if (!current || !trimmed || trimmed === current.label) return;
    saveSteps.mutate(steps.map((step) => step.id === stepID ? { ...step, label: trimmed } : step));
  }
  function addStep(label: string) {
    setAddingStep(false);
    if (!label.trim()) return;
    saveSteps.mutate(insertStep(steps, createCustomStep(label, steps)));
  }
  function addStepAfter(afterID: string) {
    const step = createCustomStep("New column", steps);
    saveSteps.mutate(insertStepAfter(steps, afterID, step));
    setRenamingStepID(step.id);
  }
  function recolorStep(stepID: string, color: string) {
    saveSteps.mutate(steps.map((step) => step.id === stepID ? { ...step, color } : step));
  }
  function deleteStep(stepID: string) {
    if (shownSteps.length <= 1) return;
    askColumns(steps.filter((step) => step.id !== stepID), true);
  }
  /** Saves the columns. When some of them go, it asks first what happens to their tasks. */
  function askColumns(next: BoardStep[], always = false) {
    const removed = shownSteps.filter((step) => !next.some((item) => item.id === step.id));
    const bounds = dayBounds(timezone);
    const ids = tasks.filter((task) => removed.some((step) => step.id === stepForTask(task, steps, bounds))).map((task) => task.id);
    if (ids.length || (always && removed.length)) setPendingColumns({ next, removed, ids });
    else saveSteps.mutate(next);
  }
  const removeColumns = useMutation({
    mutationFn: async ({ next, ids }: { next: BoardStep[]; removed: BoardStep[]; ids: string[] }) => {
      if (ids.length) await deleteTasks(ids);
      try {
        await updateSettings({ boardSteps: next });
      } catch (failure) {
        // Without the column gone its tasks stay too.
        if (ids.length) await restoreTasks(ids);
        throw failure;
      }
    },
    onMutate: async ({ next, ids }) => {
      await qc.cancelQueries({ queryKey: ["snapshot"] });
      const previous = qc.getQueryData<Snapshot>(["snapshot"]);
      const gone = new Set(ids);
      qc.setQueryData<Snapshot>(["snapshot"], (current) => current ? { ...current, tasks: current.tasks.filter((task) => !gone.has(task.id)), settings: { ...current.settings, boardSteps: next } } : current);
      return { previous };
    },
    onSuccess: (_result, { removed, ids }, context) => {
      // The columns as they were before this; the page already shows the new ones.
      const before = context.previous?.settings.boardSteps ?? steps;
      setStepManagerOpen(false);
      toast(`${removed.length === 1 ? `"${removed[0].label}"` : `${removed.length} columns`} deleted${ids.length ? ` with ${countOf(ids.length)}` : ""}`, "ok", { label: "Undo", run: () => undo(async () => {
        const now = qc.getQueryData<Snapshot>(["snapshot"])?.settings.boardSteps ?? before;
        await updateSettings({ boardSteps: returnSteps(now, before, removed.map((step) => step.id)) });
        if (ids.length) await restoreTasks(ids);
      }) });
    },
    onError: (failure, _asked, context) => {
      if (context?.previous) qc.setQueryData(["snapshot"], context.previous);
      toast(messageOf(failure), "error");
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["snapshot"] })
  });
  async function undo(work: () => Promise<void>) {
    try {
      await work();
    } catch (failure) {
      toast(messageOf(failure), "error");
    }
    await qc.invalidateQueries({ queryKey: ["snapshot"] });
  }
  function dropStep(stepID: string, beforeStepID: string | null) {
    setDraggingStepID(null);
    if (!stepID || stepID === beforeStepID) return;
    const targetIndex = beforeStepID ? steps.findIndex((step) => step.id === beforeStepID) : steps.length;
    if (targetIndex === -1) return;
    const next = moveStep(steps, stepID, targetIndex);
    if (next.some((step, index) => step.id !== steps[index].id)) saveSteps.mutate(next);
  }
  function openNewTask(stepID: string | null) {
    save.reset();
    setEditing(null);
    setNewTaskStepID(stepID);
    setEditorOpen(true);
  }
  const remove = useMutation({
    mutationFn: deleteTasks,
    onMutate: async (ids) => {
      await qc.cancelQueries({ queryKey: ["snapshot"] });
      setEditorOpen(false);
      setEditing(null);
      setSelected((current) => current && ids.includes(current.id) ? null : current);
      const previous = qc.getQueryData<Snapshot>(["snapshot"]);
      qc.setQueryData<Snapshot>(["snapshot"], (current) => current ? { ...current, tasks: current.tasks.filter((task) => !ids.includes(task.id)) } : current);
      return { previous };
    },
    onSuccess: (_result, ids) => toast(ids.length === 1 ? "Task deleted" : `${countOf(ids.length)} deleted`, "ok", { label: "Undo", run: () => undo(() => restoreTasks(ids)) }),
    onError: (failure, _ids, context) => {
      if (context?.previous) qc.setQueryData(["snapshot"], context.previous);
      toast(messageOf(failure), "error");
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["snapshot"] });
    }
  });
  function openEditor(task: Task) {
    save.reset();
    setEditing(task);
    setEditorOpen(true);
  }
  useEffect(() => {
    if (selected && !tasks.some((task) => task.id === selected.id)) setSelected(null);
  }, [selected, tasks]);
  useEffect(() => {
    if (searchParams.get("add") === "task") {
      openNewTask(null);
      setSearchParams({});
    }
  }, [searchParams, setSearchParams]);
  function moveTasks(moving: Task[], columnID: string) {
    const bounds = dayBounds(timezone);
    const away = moving.filter((task) => stepForTask(task, steps, bounds) !== columnID);
    if (away.length) move.mutate({ tasks: away, columnID });
  }
  function dropTask(taskID: string, columnID: string, targetIndex: number) {
    setDraggingID(null);
    // A marked card takes the others with it.
    const moving = marks.has(taskID) ? marked : tasks.filter((item) => item.id === taskID);
    const target = columns.find((column) => column.id === columnID);
    if (!moving.length || !target) return;
    setBoardOrder((current) => ({ ...current, [columnID]: placeCards(target.tasks.map((task) => task.id), moving.map((task) => task.id), targetIndex) }));
    moveTasks(moving, columnID);
  }
  /** Click picks one card, Ctrl adds or takes away, Shift takes everything up to it in its column. */
  function pick(task: Task, column: Column, keys: { ctrl: boolean; shift: boolean }) {
    if (!keys.ctrl && !keys.shift) {
      setMarks(new Set());
      anchor.current = task.id;
      return setSelected(task);
    }
    setMarks((current) => {
      const next = new Set(current);
      // The card that was picked before with a plain click counts as the first one.
      if (!next.size && selected && visible.some((item) => item.id === selected.id) && (keys.ctrl || column.tasks.some((item) => item.id === selected.id))) next.add(selected.id);
      if (keys.shift) {
        const ids = column.tasks.map((item) => item.id);
        const to = ids.indexOf(task.id);
        const from = anchor.current ? ids.indexOf(anchor.current) : -1;
        for (const id of ids.slice(from < 0 ? to : Math.min(from, to), Math.max(from, to) + 1)) next.add(id);
      } else if (next.has(task.id) && !(next.size === 1 && !current.size)) next.delete(task.id);
      else next.add(task.id);
      return next;
    });
    if (!keys.shift) anchor.current = task.id;
    setSelected(null);
  }
  // Marks go with the cards they were on.
  useEffect(() => {
    setMarks((current) => {
      if (!current.size) return current;
      const next = new Set([...current].filter((id) => visible.some((task) => task.id === id)));
      return next.size === current.size ? current : next;
    });
  }, [visible]);
  const onKey = useRef<(event: KeyboardEvent) => void>(() => undefined);
  onKey.current = (event) => {
    const target = event.target as HTMLElement | null;
    if (event.defaultPrevented || target?.closest("input, textarea, select, [contenteditable=true], [role=dialog]") || document.querySelector("[role=dialog]")) return;
    if (event.key === "Escape" && marks.size) setMarks(new Set());
    else if (event.key === "Delete" && !event.repeat) {
      const going = marked.length ? marked : selected && selectedTask ? [selectedTask] : [];
      if (going.length) { event.preventDefault(); setPendingDelete(going); }
    } else if (event.key.toLowerCase() === "a" && event.ctrlKey && !event.shiftKey && !event.altKey && visible.length) {
      event.preventDefault();
      setMarks(new Set(visible.map((task) => task.id)));
    }
  };
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey.current(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  return (
    <div className="flex h-full min-h-0 p-5">
      <section className="relative flex min-w-0 flex-1 flex-col rounded-[14px] border border-line bg-panel p-4 shadow-panel">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-[24px] font-semibold">Task board</h1>
            <p className="text-[13px] text-muted">{data ? `${visible.length} task${visible.length === 1 ? "" : "s"}` : "\u00a0"}</p>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex min-w-0 items-center gap-2 rounded-[10px] border border-line bg-surface px-3 py-2 text-muted transition focus-within:border-accent"><Search size={15} className="shrink-0" /><input value={query} onChange={(e) => setQuery(e.target.value)} className="w-44 min-w-0 bg-transparent text-ink outline-none" placeholder="Search tasks" aria-label="Search tasks" />{query && <button className="focus-ring -mr-1 rounded p-0.5 hover:text-ink" onClick={() => setQuery("")} aria-label="Clear search"><X size={14} /></button>}</div>
            <button className="focus-ring inline-flex shrink-0 items-center gap-2 rounded-[10px] border border-line px-3 py-2 hover:bg-surface" onClick={() => { saveSteps.reset(); setStepManagerOpen(true); }}><SlidersHorizontal size={15} /> Columns</button>
            <button className="focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-[10px] bg-accent px-3 py-2 font-semibold text-surface hover:brightness-110" onClick={() => openNewTask(null)}><Plus size={16} /> Add task</button>
            <SidePanelToggle open={panelOpen} onChange={(open) => setSidePanel("tasks", open)} />
          </div>
        </div>
        <div className="scroll-smooth-ui min-h-0 flex-1 overflow-auto pb-2 pr-1">
          {isError && !data ? (
            <LoadError title="The tasks could not be loaded" message={messageOf(error)} retrying={isFetching} onRetry={() => void refetch()} />
          ) : isLoading || !data ? (
            <BoardSkeleton />
          ) : (
          <div className="anim-fade flex h-full min-w-max gap-3">
            {columns.map((column, columnIndex) => (
              <section
                key={column.id}
                className={`flex h-full w-[292px] shrink-0 flex-col rounded-[12px] border border-line bg-surface/70 transition ${draggingID ? "ring-1 ring-accent/30" : ""} ${draggingStepID === column.id ? "opacity-50" : ""} ${draggingStepID && draggingStepID !== column.id ? "ring-1 ring-accent/20" : ""}`}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (event.dataTransfer.types.includes(STEP_MIME)) {
                    dropStep(event.dataTransfer.getData(STEP_MIME), column.id);
                    return;
                  }
                  dropTask(event.dataTransfer.getData("text/plain"), column.id, column.tasks.length);
                  setDropTarget(null);
                }}
              >
                <div
                  className="cursor-grab border-b border-line p-3 active:cursor-grabbing"
                  style={{ borderTop: `3px solid ${column.color}`, borderTopLeftRadius: 12, borderTopRightRadius: 12 }}
                  draggable={renamingStepID !== column.id}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(STEP_MIME, column.id);
                    event.dataTransfer.effectAllowed = "move";
                    setDraggingStepID(column.id);
                  }}
                  onDragEnd={() => setDraggingStepID(null)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: column.color }} />
                      {renamingStepID === column.id ? (
                        <input
                          className="input h-7 py-0"
                          defaultValue={column.label}
                          maxLength={60}
                          autoFocus
                          onFocus={(event) => event.currentTarget.select()}
                          onBlur={(event) => renameStep(column.id, event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") renameStep(column.id, event.currentTarget.value);
                            if (event.key === "Escape") setRenamingStepID(null);
                          }}
                          aria-label="Column name"
                        />
                      ) : (
                        <h2 className="truncate font-semibold" title="Double-click to rename" onDoubleClick={() => setRenamingStepID(column.id)}>{column.label}</h2>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="rounded bg-panel px-2 py-0.5 text-[12px] text-muted">{column.tasks.length}</span>
                      {column.kind === "custom" && (
                        <button className="focus-ring inline-flex h-6 w-6 items-center justify-center rounded-[6px] text-muted hover:bg-panel hover:text-accent" onClick={() => openNewTask(column.id)} aria-label={`Add task to ${column.label}`} title={`Add task to ${column.label}`}>
                          <Plus size={14} />
                        </button>
                      )}
                      <ColumnMenu
                        label={column.label}
                        color={column.color}
                        canMoveLeft={columnIndex > 0}
                        canMoveRight={columnIndex < columns.length - 1}
                        canDelete={columns.length > 1}
                        onRename={() => setRenamingStepID(column.id)}
                        onColor={(color) => recolorStep(column.id, color)}
                        onMove={(direction) => saveSteps.mutate(shiftStep(steps, column.id, direction))}
                        onAddAfter={() => addStepAfter(column.id)}
                        onDelete={() => deleteStep(column.id)}
                      />
                    </div>
                  </div>
                  <p className="mt-1 truncate text-[12px] text-muted" title={column.kind === "smart" ? SMART_STEP_INFO[column.id] : undefined}>{column.hint || (column.kind === "smart" ? SMART_STEP_INFO[column.id] : "Drag tasks here")}</p>
                </div>
                <div className="scroll-smooth-ui h-[calc(100vh-260px)] min-h-0 space-y-2 overflow-y-auto overflow-x-hidden p-2">
                  {column.tasks.map((task, index) => (
                    <div key={task.id}>
                      <DropGap active={dropTarget?.columnID === column.id && dropTarget.index === index} />
                      <TaskCard task={task} selected={!marks.size && selectedTask?.id === task.id} marked={marks.has(task.id)} faded={Boolean(draggingID && (draggingID === task.id || (marks.has(draggingID) && marks.has(task.id))))} taskTypes={taskTypes} periods={periods} timezone={timezone} onSelect={(keys) => pick(task, column, keys)} onOpen={() => openEditor(task)} onDropAt={(taskID, targetIndex) => { dropTask(taskID, column.id, targetIndex); setDropTarget(null); }} onDragOverAt={(targetIndex) => setDropTarget({ columnID: column.id, index: targetIndex })} index={index} onDragStart={(event) => { event.dataTransfer.setData("text/plain", task.id); event.dataTransfer.effectAllowed = "move"; if (marks.has(task.id) && marks.size > 1) showCount(event, marks.size); setDraggingID(task.id); }} onDragEnd={() => { setDraggingID(null); setDropTarget(null); }} />
                    </div>
                  ))}
                  <DropGap active={dropTarget?.columnID === column.id && dropTarget.index === column.tasks.length} />
                  {!column.tasks.length && <div className="rounded-[10px] border border-dashed border-line p-3 text-center text-[13px] text-muted">{query ? "No matches" : "Empty"}</div>}
                </div>
              </section>
            ))}
            <section
              className="flex h-full w-[220px] shrink-0 flex-col"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                if (event.dataTransfer.types.includes(STEP_MIME)) dropStep(event.dataTransfer.getData(STEP_MIME), null);
              }}
            >
              {addingStep ? (
                <form className="rounded-[12px] border border-line bg-surface/70 p-3" onSubmit={(event) => { event.preventDefault(); addStep(new FormData(event.currentTarget).get("label")?.toString() ?? ""); }}>
                  <input name="label" className="input" maxLength={60} autoFocus placeholder="Column name" aria-label="New column name" onKeyDown={(event) => { if (event.key === "Escape") setAddingStep(false); }} />
                  <div className="mt-2 flex gap-2">
                    <button type="submit" className="focus-ring rounded-[10px] bg-accent px-3 py-1.5 text-[13px] font-semibold text-surface">Add</button>
                    <button type="button" className="focus-ring rounded-[10px] px-3 py-1.5 text-[13px] hover:bg-panel" onClick={() => setAddingStep(false)}>Cancel</button>
                  </div>
                </form>
              ) : (
                <button className="focus-ring flex items-center justify-center gap-2 rounded-[12px] border border-dashed border-line p-3 text-[13px] text-muted transition hover:border-accent/60 hover:text-accent" onClick={() => setAddingStep(true)}>
                  <Plus size={15} /> Add column
                </button>
              )}
              {saveSteps.error && <p className="anim-rise mt-2 text-[12px] text-urgent" role="alert">{messageOf(saveSteps.error)}</p>}
            </section>
          </div>
          )}
        </div>
        {marked.length > 0 && (
          <SelectionBar
            count={marked.length}
            steps={shownSteps}
            onMove={(columnID) => moveTasks(marked, columnID)}
            onDone={shownSteps.some((step) => step.id === "done") && marked.some((task) => task.status !== "completed") ? () => moveTasks(marked, "done") : undefined}
            onDelete={() => setPendingDelete(marked)}
            onClear={() => setMarks(new Set())}
          />
        )}
      </section>
      <SidePanel open={panelOpen} label="Task details">
        <TaskDetailPanel task={selectedTask} loading={!data} steps={steps} taskTypes={taskTypes} periods={periods} timezone={timezone} onMove={(task, columnID) => moveTasks([task], columnID)} onUnlinkPeriod={(task, periodID) => unlinkPeriod.mutate({ task, periodID })} onEdit={openEditor} onDelete={(task) => setPendingDelete([task])} onClose={() => setSidePanel("tasks", false)} />
      </SidePanel>
      <TaskEditor open={editorOpen} task={editing} taskTypes={taskTypes} periods={periods} defaultTimezone={timezone} saving={save.isPending} saveError={save.isError ? messageOf(save.error) : ""} onOpenChange={(open) => { setEditorOpen(open); if (!open) setNewTaskStepID(null); }} onSave={(payload) => save.mutate(payload)} onDelete={(id) => remove.mutate([id])} />
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete && pendingDelete.length > 1 ? `Delete ${pendingDelete.length} tasks?` : "Delete this task?"}
        detail={pendingDelete?.map((task) => task.title).join(", ")}
        choices={[{ label: "Delete", tone: "danger", onPick: () => { if (pendingDelete) remove.mutate(pendingDelete.map((task) => task.id)); setPendingDelete(null); } }]}
        onCancel={() => setPendingDelete(null)}
      />
      <ConfirmDialog
        open={Boolean(pendingColumns)}
        title={pendingColumns ? `Delete ${pendingColumns.removed.map((step) => `"${step.label}"`).join(", ")}?` : ""}
        detail={pendingColumns?.ids.length ? `${countOf(pendingColumns.ids.length)} ${pendingColumns.ids.length === 1 ? "is" : "are"} in ${pendingColumns.removed.length === 1 ? "this column" : "these columns"}.` : undefined}
        choices={[
          { label: pendingColumns?.ids.length ? "Delete with tasks" : "Delete", tone: "danger", onPick: () => { if (pendingColumns) removeColumns.mutate(pendingColumns); setPendingColumns(null); } },
          ...(pendingColumns?.ids.length ? [{ label: "Keep the tasks", onPick: () => { saveSteps.mutate(pendingColumns.next); setPendingColumns(null); } }] : [])
        ]}
        onCancel={() => setPendingColumns(null)}
      />
      <StepManager open={stepManagerOpen} steps={steps} taskCounts={taskCountsByStep} saving={saveSteps.isPending || removeColumns.isPending} error={saveSteps.error?.message ?? null} onOpenChange={setStepManagerOpen} onSave={(next) => askColumns(next)} />
    </div>
  );
}

const countOf = (count: number) => `${count} task${count === 1 ? "" : "s"}`;

/** Shows how many cards are being dragged, next to the pointer. */
function showCount(event: DragEvent<HTMLElement>, count: number) {
  const chip = document.createElement("div");
  chip.textContent = countOf(count);
  chip.className = "fixed -left-[999px] top-0 rounded-[10px] bg-accent px-4 py-2 text-[14px] font-semibold text-surface";
  document.body.append(chip);
  event.dataTransfer.setDragImage(chip, -12, -8);
  // It is only copied for the drag.
  window.setTimeout(() => chip.remove(), 0);
}

/** What can be done with the marked cards, at the foot of the board. */
function SelectionBar({ count, steps, onMove, onDone, onDelete, onClear }: { count: number; steps: BoardStep[]; onMove: (columnID: string) => void; onDone?: () => void; onDelete: () => void; onClear: () => void }) {
  const [open, setOpen] = useState(false);
  const button = "focus-ring inline-flex h-9 items-center gap-2 rounded-[10px] px-3 text-[13px] font-medium transition hover:bg-surface";
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center">
      <div className="anim-rise pointer-events-auto flex items-center gap-1 rounded-[14px] border border-accent/50 glass-solid bg-panel p-1.5 shadow-[0_16px_40px_rgba(0,0,0,.5)]" role="toolbar" aria-label="Selected tasks">
        <span className="px-3 text-[13px] font-semibold tabular-nums text-accent" aria-live="polite">{count} selected</span>
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild><button type="button" className={button}><ArrowRightLeft size={15} /> Move to</button></Popover.Trigger>
          <Popover.Portal>
            <Popover.Content side="top" sideOffset={10} collisionPadding={12} className="anim-popover thin-scroll z-50 max-h-[320px] w-[220px] overflow-y-auto rounded-[12px] border border-line bg-panel p-1.5 shadow-panel">
              {steps.map((step) => (
                <button key={step.id} type="button" className="focus-ring flex w-full items-center gap-2.5 rounded-[8px] px-2 py-1.5 text-left text-[13px] hover:bg-surface" onClick={() => { setOpen(false); onMove(step.id); }}>
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: step.color }} /> <span className="truncate">{step.label}</span>
                </button>
              ))}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        {onDone && <button type="button" className={button} onClick={onDone}><CheckCheck size={15} /> Done</button>}
        <button type="button" className={`${button} text-urgent hover:bg-urgent/10`} onClick={onDelete} title="Delete"><Trash2 size={15} /> Delete</button>
        <button type="button" className="focus-ring grid h-9 w-9 place-items-center rounded-[10px] text-muted transition hover:bg-surface hover:text-ink" onClick={onClear} aria-label="Clear selection" title="Esc"><X size={16} /></button>
      </div>
    </div>
  );
}

function TaskCard({ task, selected, marked, faded, taskTypes, periods, timezone, onSelect, onOpen, onDropAt, onDragOverAt, index, onDragStart, onDragEnd }: { task: Task; selected: boolean; marked: boolean; faded: boolean; taskTypes: TaskType[]; periods: TimePeriod[]; timezone: string; onSelect: (keys: { ctrl: boolean; shift: boolean }) => void; onOpen: () => void; onDropAt: (taskID: string, targetIndex: number) => void; onDragOverAt: (targetIndex: number) => void; index: number; onDragStart: (event: DragEvent<HTMLDivElement>) => void; onDragEnd: () => void }) {
  const type = taskTypes.find((item) => item.id === task.typeId);
  const linked = task.linkedPeriodIds.map((id) => periods.find((period) => basePeriodID(period.id) === id)).filter((period): period is TimePeriod => Boolean(period));
  return (
    <div
      draggable
      role="button"
      tabIndex={0}
      className={`anim-fade focus-ring group relative min-h-[96px] w-full cursor-grab select-none overflow-hidden rounded-[10px] border border-r-[5px] p-3 text-left transition duration-150 active:cursor-grabbing hover:-translate-y-0.5 hover:border-accent/70 hover:bg-panel hover:shadow-[0_6px_16px_rgba(0,0,0,.22)] ${faded ? "opacity-40" : ""} ${marked ? "border-accent bg-accent/15 shadow-[inset_0_0_0_1px_hsl(var(--accent))]" : selected ? "border-accent bg-panel shadow-[inset_0_0_0_1px_rgba(245,158,11,.35)]" : "border-line bg-panel/80"}`}
      style={{ borderRightColor: priorityBorderColor(task.priority) }}
      aria-pressed={marked}
      onClick={(event) => onSelect({ ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey })}
      onDoubleClick={(event) => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey) onOpen(); }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onOpen();
        }
        if (event.key === " ") {
          event.preventDefault();
          onSelect({ ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey });
        }
      }}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragEnter={(event) => {
        if (event.dataTransfer.types.includes(STEP_MIME)) return;
        const rect = event.currentTarget.getBoundingClientRect();
        onDragOverAt(index + (event.clientY > rect.top + rect.height / 2 ? 1 : 0));
      }}
      onDragOver={(event) => {
        event.preventDefault();
        if (event.dataTransfer.types.includes(STEP_MIME)) return;
        const rect = event.currentTarget.getBoundingClientRect();
        onDragOverAt(index + (event.clientY > rect.top + rect.height / 2 ? 1 : 0));
      }}
      onDrop={(event) => {
        if (event.dataTransfer.types.includes(STEP_MIME)) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        const after = event.clientY > rect.top + rect.height / 2;
        onDropAt(event.dataTransfer.getData("text/plain"), index + (after ? 1 : 0));
      }}
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5 inline-flex h-6 w-5 shrink-0 items-center justify-center text-muted opacity-70 transition group-hover:text-accent group-hover:opacity-100" aria-hidden="true">
          <GripVertical size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div className={`truncate pr-7 text-[14px] font-medium leading-5 ${task.status === "completed" ? "text-muted line-through" : ""}`}>{task.title}</div>
          {contentToPlain(task.content) && <CardContent value={task.content} />}
          <div className="mt-2 flex h-[22px] min-w-0 gap-1.5 overflow-hidden">
            <Badge tone={priorityTone(task.priority)}>{task.priority}</Badge>
            {type && <Badge>{type.name}</Badge>}
            {task.dueAtUtc && <Badge>{formatZoned(task.dueAtUtc, timezone, "MMM d")}</Badge>}
          </div>
        </div>
      </div>
      {!!linked.length && (
        <span className="absolute right-3 top-3 inline-flex h-6 w-6 items-center justify-center rounded-[8px] border border-line bg-surface text-accent" title="Linked to time period" aria-label="Linked to time period">
          <CalendarClock size={13} />
        </span>
      )}
    </div>
  );
}

const CARD_CONTENT_HEIGHT = 132;

/** The content on a card, formatted as it was written. A long one fades out at the foot. */
function CardContent({ value }: { value: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => setCut(box.scrollHeight > box.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [value]);
  return (
    // Only to look at: a press, a link or a checkbox on it belongs to the card.
    <div ref={ref} className="pointer-events-none mt-1.5 overflow-hidden" inert style={{ maxHeight: CARD_CONTENT_HEIGHT, maskImage: cut ? "linear-gradient(to bottom, #000 70%, transparent)" : undefined }}>
      <RichTextView value={value} className="text-[12px] text-muted" />
    </div>
  );
}

function DropGap({ active }: { active: boolean }) {
  return <div className={`transition-all duration-150 ${active ? "h-5" : "h-0"}`}><div className={`h-full rounded-[10px] border border-dashed border-accent bg-accent/10 transition-opacity ${active ? "opacity-100" : "opacity-0"}`} /></div>;
}

function BoardSkeleton() {
  return (
    <div className="flex h-full gap-3" aria-busy="true" aria-label="Loading tasks">
      {[3, 2, 4, 1].map((cards, column) => (
        <div key={column} className="flex w-[292px] shrink-0 flex-col gap-2 rounded-[12px] border border-line bg-surface/70 p-3">
          <div className="skeleton mb-2 h-6 w-1/2" />
          {Array.from({ length: cards }, (_, index) => <div key={index} className="skeleton h-[96px] w-full" />)}
        </div>
      ))}
    </div>
  );
}

function TaskDetailPanel({ task, loading, steps, taskTypes, periods, timezone, onMove, onUnlinkPeriod, onEdit, onDelete, onClose }: { task: Task | null; loading: boolean; steps: BoardStep[]; taskTypes: TaskType[]; periods: TimePeriod[]; timezone: string; onMove: (task: Task, columnID: string) => void; onUnlinkPeriod: (task: Task, periodID: string) => void; onEdit: (task: Task) => void; onDelete: (task: Task) => void; onClose: () => void }) {
  const type = taskTypes.find((item) => item.id === task?.typeId);
  const linked = task?.linkedPeriodIds.map((id) => periods.find((period) => basePeriodID(period.id) === id)).filter((period): period is TimePeriod => Boolean(period)) ?? [];
  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="text-[16px] font-semibold">Task details</h2>
        <button className="focus-ring rounded-[9px] p-1.5 text-muted hover:bg-surface hover:text-ink" onClick={onClose} aria-label="Hide details" title="Hide details"><X size={16} /></button>
      </div>
      {loading ? (
        <div className="space-y-3" aria-hidden="true">
          <div className="skeleton h-6 w-2/3" />
          <div className="skeleton h-4 w-1/2" />
          <div className="skeleton h-24 w-full" />
          <div className="skeleton h-16 w-full" />
        </div>
      ) : !task ? <p className="anim-fade rounded-[12px] border border-dashed border-line p-4 text-center text-[13px] text-muted">No task selected</p> : (
        <div key={task.id} className="anim-fade">
          <div className="rounded-[12px] border border-line bg-surface p-4">
            <div className="mb-3 flex items-center gap-2">
              <Badge tone={priorityTone(task.priority)}>{task.priority}</Badge>
              <Badge>{task.status}</Badge>
            </div>
            <h3 className="break-words text-[18px] font-semibold leading-6">{task.title}</h3>
            {contentToPlain(task.content) && <RichTextView value={task.content} className="scroll-smooth-ui mt-3 max-h-72 overflow-auto rounded-[10px] border border-line bg-panel p-3 text-[13px] text-muted" />}
            <label className="mt-4 block text-[13px] font-medium text-muted">
              <span className="mb-1 block">Column</span>
              <select className="input" value={stepForTask(task, steps, dayBounds(timezone))} onChange={(event) => onMove(task, event.target.value)}>
                {visibleSteps(steps).map((step) => <option key={step.id} value={step.id}>{step.label}</option>)}
              </select>
            </label>
            <dl className="mt-4 space-y-3 text-[13px]">
              <Detail label="Type" value={type?.name ?? "No type"} />
              <Detail label="Due" value={task.dueAtUtc ? formatZoned(task.dueAtUtc, timezone, "EEE, MMM d, h:mm a") : "No due date"} />
              <Detail label="Created" value={formatZoned(task.createdAtUtc, timezone, "MMM d, h:mm a")} />
              <Detail label="Linked periods" value={linked.length ? `${linked.length} period${linked.length === 1 ? "" : "s"}` : "None"} />
            </dl>
          </div>
          {!!linked.length && (
            <div className="mt-4">
              <h3 className="mb-2 text-[13px] font-semibold uppercase text-muted">Linked time periods</h3>
              <div className="space-y-2">
                {linked.map((period) => <div key={period.id} className="rounded-[10px] border border-line p-3" style={{ borderLeft: `4px solid ${period.color}` }}>
                  <div className="flex min-w-0 items-center gap-2 font-medium">
                    <CalendarClock size={14} className="shrink-0 text-accent" />
                    <span className="truncate">{compactPeriodLabel(period, timezone)}</span>
                    <button className="focus-ring ml-auto inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-muted hover:bg-urgent/10 hover:text-urgent" onClick={() => onUnlinkPeriod(task, basePeriodID(period.id))} aria-label={`Remove ${period.title}`}>
                      <X size={14} />
                    </button>
                  </div>
                  <div className="text-[12px] text-muted">{formatZoned(period.startAtUtc, timezone, "MMM d, h:mm a")} - {formatZoned(period.endAtUtc, timezone, "h:mm a")}</div>
                </div>)}
              </div>
            </div>
          )}
          <div className="mt-4 flex gap-2">
            <button className="focus-ring inline-flex items-center gap-2 rounded-[10px] bg-accent px-3 py-2 font-semibold text-surface" onClick={() => onEdit(task)}><Edit3 size={15} /> Edit</button>
            <button className="focus-ring inline-flex items-center gap-2 rounded-[10px] border border-urgent/30 px-3 py-2 text-urgent hover:bg-urgent/10" onClick={() => onDelete(task)}><Trash2 size={15} /> Delete</button>
          </div>
        </div>
      )}
    </>
  );
}

function dayBounds(timezone: string): DayBounds {
  const bounds = zonedDayBoundsUtc(zonedNow(timezone), timezone);
  return { now: Date.now(), todayStart: Date.parse(bounds.startUtc), tomorrowStart: Date.parse(bounds.endUtc) + 1 };
}

async function moveTaskToColumn(task: Task, columnID: string, steps: BoardStep[], timezone: string) {
  const bounds = dayBounds(timezone);
  if (stepForTask(task, steps, bounds) === columnID) return;
  const target = steps.find((step) => step.id === columnID);
  if (!target) return;
  if (columnID === "done") {
    // Keep the step so reopening the task returns it there.
    await completeTask(task.id, true);
    return;
  }
  if (task.status === "completed") await completeTask(task.id, false);
  // Moving a card only changes its column. The due date and linked periods are the user's to set.
  const visible = new Set(visibleSteps(steps).map((step) => step.id));
  const reopened: Task = { ...task, status: "open", stepId: null };
  if (smartStepFor(reopened, visible, bounds) === columnID) {
    // The automatic rules already put it in the target: drop any hand placement.
    if (task.stepId) await updateTaskPayload(task, { stepId: "" });
    return;
  }
  await updateTaskPayload(task, { stepId: columnID });
}

function updateTaskPayload(task: Task, patch: Partial<TaskSavePayload>) {
  return updateTask({
    id: task.id,
    title: patch.title ?? task.title,
    content: patch.content !== undefined ? patch.content : task.content,
    priority: patch.priority ?? task.priority,
    typeId: patch.typeId !== undefined ? patch.typeId : task.typeId,
    dueAtUtc: patch.dueAtUtc !== undefined ? patch.dueAtUtc : task.dueAtUtc,
    ...(patch.stepId !== undefined ? { stepId: patch.stepId } : {}),
    linkedPeriodIds: patch.linkedPeriodIds ?? task.linkedPeriodIds,
    recurrenceRule: patch.recurrenceRule !== undefined ? patch.recurrenceRule : task.recurrenceRule,
    recurrenceEditScope: patch.recurrenceEditScope ?? "series"
  });
}

function filterTasks(tasks: Task[], query: string) {
  return query ? new Fuse(tasks, { keys: ["title", "priority"], threshold: 0.35 }).search(query).map((result) => result.item) : tasks;
}

function buildColumns(tasks: Task[], steps: BoardStep[], boardOrder: BoardOrder, timezone: string, movedTo: Record<string, string> = {}): Column[] {
  const bounds = dayBounds(timezone);
  const grouped = new Map<string, Task[]>();
  for (const task of tasks) {
    const stepID = movedTo[task.id] ?? stepForTask(task, steps, bounds);
    grouped.set(stepID, [...(grouped.get(stepID) ?? []), task]);
  }
  return visibleSteps(steps).map((step) => ({
    id: step.id,
    label: step.label,
    hint: step.hint,
    color: step.color,
    kind: step.kind,
    tasks: applyColumnOrder(grouped.get(step.id) ?? [], boardOrder[step.id])
  }));
}

function applyColumnOrder(tasks: Task[], order: string[] | undefined) {
  if (!order?.length) return [...tasks].sort(compareTasksByDate);
  const ranks = new Map(order.map((id, index) => [id, index]));
  return [...tasks].sort((a, b) => {
    const rankA = ranks.get(a.id);
    const rankB = ranks.get(b.id);
    if (rankA !== undefined || rankB !== undefined) return (rankA ?? Number.MAX_SAFE_INTEGER) - (rankB ?? Number.MAX_SAFE_INTEGER);
    return compareTasksByDate(a, b);
  });
}

function compareTasksByDate(a: Task, b: Task) {
  const dueA = a.dueAtUtc ? Date.parse(a.dueAtUtc) : Number.MAX_SAFE_INTEGER;
  const dueB = b.dueAtUtc ? Date.parse(b.dueAtUtc) : Number.MAX_SAFE_INTEGER;
  if (dueA !== dueB) return dueA - dueB;
  return Date.parse(a.createdAtUtc) - Date.parse(b.createdAtUtc);
}

function Badge({ children, tone }: { children: ReactNode; tone?: string }) {
  return <span className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-medium leading-4 ${tone ?? "bg-surface text-muted"}`}>{children}</span>;
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-4 border-t border-line pt-3"><dt className="text-muted">{label}</dt><dd className="text-right text-ink">{value}</dd></div>;
}

function priorityTone(priority: Task["priority"]) {
  if (priority === "urgent") return "bg-urgent/10 text-urgent";
  if (priority === "high") return "bg-orange-500/15 text-orange-300";
  if (priority === "medium") return "bg-current/10 text-current";
  if (priority === "low") return "bg-green-500/10 text-green-300";
  return "bg-surface text-muted";
}

function priorityBorderColor(priority: Task["priority"]) {
  if (priority === "urgent") return "hsl(var(--urgent))";
  if (priority === "high") return "#fb923c";
  if (priority === "medium") return "hsl(var(--current))";
  if (priority === "low") return "#22c55e";
  return "hsl(var(--line))";
}

function compactPeriodLabel(period: TimePeriod, timezone: string) {
  const words = period.title.trim().split(/\s+/).slice(0, 4).join(" ");
  return `${formatZoned(period.startAtUtc, timezone, "h:mm a")} ${words}`;
}

function basePeriodID(id: string) {
  return id.split("#occ#")[0];
}
