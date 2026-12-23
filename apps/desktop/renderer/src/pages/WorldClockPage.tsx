import * as Popover from "@radix-ui/react-popover";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlarmClock, ArrowUpToLine, CalendarDays, Check, ChevronLeft, ChevronRight, Copy, GripVertical, Moon, MoreHorizontal, Pencil, Sparkles, Sun, Trash2 } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useNavigate } from "react-router-dom";
import type { Snapshot, WorldClock } from "@shared/contracts";
import { addDays, isZone, momentOf, wallClock, zoneOffset } from "../../../electron/src/alarmTime";
import { CalendarPopover } from "@/components/DateTimeFields";
import { PlaceSearch } from "@/components/PlaceSearch";
import { PageHeader } from "@/components/PageHeader";
import { getSnapshot, updateSettings } from "@/lib/api";
import { messageOf, toast } from "@/lib/toast";
import { useNow } from "@/lib/useNow";
import { hourIn, skyAt } from "@/lib/sky";
import { bestTime, clockText, dayText, differenceText, firstClocks, hourKind, localZone, offsetText, placeOfZone, shortZone, type HourKind, type Place } from "@/lib/worldClock";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const STEP = HOUR / 4;
/** The columns of every row: who, the hours, the menu. */
const COLUMNS = "grid grid-cols-[minmax(240px,280px)_minmax(0,1fr)_32px] items-center gap-3";
const nameOf = (clock: WorldClock) => clock.label || placeOfZone(clock.zone);
const newId = () => `clock-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const say = ({ clock, half }: { clock: string; half: string }) => (half ? `${clock} ${half}` : clock);

export function WorldClockPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const now = useNow();
  const { data } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const hours24 = data?.settings.timeFormat === "24h";
  const stored = data?.settings.worldClocks;
  const clocks = useMemo(() => (stored?.length ? stored : firstClocks()).filter((clock) => isZone(clock.zone)), [stored]);
  // The moment being looked at; null follows the time as it passes.
  const [picked, setPicked] = useState<number | null>(null);
  const at = picked ?? now;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const home = clocks[0];
  const homeZone = home?.zone ?? localZone();
  const day = wallClock(at, homeZone).date;
  const start = useMemo(() => momentOf(day, "00:00", homeZone), [day, homeZone]);
  const fraction = Math.min(1, Math.max(0, (at - start) / DAY));
  const best = useMemo(() => bestTime(clocks, now), [clocks, now]);

  const save = useMutation({
    mutationFn: (next: WorldClock[]) => updateSettings({ worldClocks: next }),
    onMutate: async (next) => {
      await qc.cancelQueries({ queryKey: ["snapshot"] });
      const previous = qc.getQueryData<Snapshot>(["snapshot"]);
      qc.setQueryData<Snapshot>(["snapshot"], (current) => current ? { ...current, settings: { ...current.settings, worldClocks: next } } : current);
      return { previous };
    },
    onError: (failure, _next, context) => {
      if (context?.previous) qc.setQueryData(["snapshot"], context.previous);
      toast(messageOf(failure), "error");
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["snapshot"] })
  });
  /** The list as it is now, also from something pressed later, like Undo. */
  const current = () => qc.getQueryData<Snapshot>(["snapshot"])?.settings.worldClocks ?? clocks;

  function add(place: Place) {
    if (clocks.some((clock) => clock.zone === place.zone && nameOf(clock) === place.name)) return toast(`${place.name} is already here`);
    save.mutate([...clocks, { id: newId(), zone: place.zone, label: place.name }]);
  }
  function remove(clock: WorldClock) {
    const index = clocks.indexOf(clock);
    save.mutate(clocks.filter((one) => one.id !== clock.id));
    toast(`${nameOf(clock)} removed`, "ok", { label: "Undo", run: () => {
      const list = current();
      if (!list.some((one) => one.id === clock.id)) save.mutate([...list.slice(0, index), clock, ...list.slice(index)]);
    } });
  }
  function moveBefore(id: string, before: string) {
    const clock = clocks.find((one) => one.id === id);
    if (!clock || id === before) return;
    const from = clocks.indexOf(clock);
    const to = clocks.findIndex((one) => one.id === before);
    const rest = clocks.filter((one) => one.id !== id);
    // Dropped on a row further down it goes under that row, further up it goes above.
    const index = rest.findIndex((one) => one.id === before) + (from < to ? 1 : 0);
    save.mutate([...rest.slice(0, index), clock, ...rest.slice(index)]);
  }
  function rename(clock: WorldClock, label: string) {
    setRenaming(null);
    if (label.trim() && label.trim() !== nameOf(clock)) save.mutate(clocks.map((one) => (one.id === clock.id ? { ...one, label: label.trim().slice(0, 60) } : one)));
  }
  function showTime(time: string, place: Place | null) {
    const zone = place?.zone ?? homeZone;
    setPicked(momentOf(wallClock(at, zone).date, time, zone));
  }
  const goToDay = (date: string) => { if (date) setPicked(momentOf(date, wallClock(at, homeZone).time, homeZone)); };

  function setAlarm(clock: WorldClock) {
    const { date, time } = wallClock(at, clock.zone);
    navigate(`/alarms?${new URLSearchParams({ time, zone: clock.zone, ...(at > Date.now() ? { date } : {}) })}`);
  }
  function copy() {
    const text = clocks.map((clock) => `${say(clockText(at, clock.zone, hours24))} ${nameOf(clock)} (${shortZone(clock.zone, at)}), ${dayText(wallClock(at, clock.zone).date)}`).join("\n");
    void navigator.clipboard.writeText(text).then(() => setCopied(true)).catch(() => toast("The times could not be copied", "error"));
  }
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const stripRef = useRef<HTMLDivElement>(null);
  const pickAt = (clientX: number) => {
    const box = stripRef.current?.getBoundingClientRect();
    if (!box?.width) return;
    const step = Math.round(((clientX - box.left) / box.width) * (DAY / STEP));
    setPicked(start + Math.min(DAY / STEP - 1, Math.max(0, step)) * STEP);
  };
  const onStripDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    pickAt(event.clientX);
    // Followed on the whole window, so the pointer may leave the row while it drags.
    const move = (next: PointerEvent) => (next.buttons & 1 ? pickAt(next.clientX) : stop());
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };
  function onCursorKey(event: KeyboardEvent) {
    const size = event.shiftKey ? HOUR : STEP;
    const step = { ArrowLeft: -size, ArrowRight: size, ArrowDown: -size, ArrowUp: size, PageUp: DAY, PageDown: -DAY }[event.key];
    if (event.key === "Home" || event.key === "Escape") { event.preventDefault(); return setPicked(null); }
    if (!step) return;
    event.preventDefault();
    const from = step > 0 ? Math.floor(at / STEP) * STEP : Math.ceil(at / STEP) * STEP;
    setPicked(from + step);
  }

  const bestHere = best && best.from >= start && best.from < start + DAY ? { left: (best.from - start) / DAY, width: Math.min(1 - (best.from - start) / DAY, HOUR / DAY) } : null;
  const nowHere = picked !== null && now >= start && now < start + DAY ? (now - start) / DAY : null;
  const homeText = say(clockText(at, homeZone, hours24));
  if (!data) return <div className="p-5"><PageHeader title="World clock" /></div>;
  return (
    <div className="scroll-smooth-ui h-full overflow-auto p-5">
      <PageHeader title="World clock">
        <button type="button" className="focus-ring inline-flex h-10 items-center gap-2 rounded-[10px] border border-line px-3 text-[13px] transition hover:bg-surface" onClick={copy}>{copied ? <Check size={15} className="text-accent" /> : <Copy size={15} />} {copied ? "Copied" : "Copy times"}</button>
      </PageHeader>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <PlaceSearch className="min-w-[260px] flex-1" label="Add a city or show a time" placeholder="City, time zone, or 3pm" hours24={hours24} home={home ? nameOf(home) : ""} onPick={add} onTime={showTime} />
        <div className="flex h-10 items-center rounded-[10px] border border-line bg-surface">
          <button type="button" className="focus-ring grid h-full w-9 place-items-center rounded-l-[10px] text-muted hover:text-ink" onClick={() => goToDay(addDays(day, -1))} aria-label="Day before" title="Day before"><ChevronLeft size={16} /></button>
          <CalendarPopover value={day} onChange={goToDay} align="center">
            <button type="button" className="focus-ring inline-flex h-full min-w-[128px] items-center justify-center gap-2 px-1 text-[14px] font-medium tabular-nums"><CalendarDays size={15} className="text-muted" /> {dayText(day)}</button>
          </CalendarPopover>
          <button type="button" className="focus-ring grid h-full w-9 place-items-center rounded-r-[10px] text-muted hover:text-ink" onClick={() => goToDay(addDays(day, 1))} aria-label="Day after" title="Day after"><ChevronRight size={16} /></button>
        </div>
        <button type="button" className={`focus-ring inline-flex h-10 items-center gap-2 rounded-[10px] border px-3.5 text-[14px] font-medium transition ${picked === null ? "border-white/40 bg-white/20" : "border-line hover:bg-white/10"}`} aria-pressed={picked === null} onClick={() => setPicked(null)}><span className={`h-2 w-2 rounded-full ${picked === null ? "bg-[#7ee7c7]" : "bg-muted"}`} /> Now</button>
      </div>

      {best && (
        <button type="button" className={`anim-fade focus-ring mb-4 flex w-full flex-wrap items-center gap-x-8 gap-y-3 rounded-[20px] border bg-panel px-5 py-4 text-left transition ${picked === best.from ? "!border-white/45" : "border-line hover:!border-white/35"}`} onClick={() => setPicked(best.from)}>
          <span className="shrink-0">
            <span className="flex items-center gap-1.5 text-[12px] font-medium text-[#7ee7c7]"><Sparkles size={13} /> Best time · {best.works} of {best.total} at work</span>
            <span className="mt-1 block text-[22px] font-semibold leading-7 tabular-nums">{say(clockText(best.from, homeZone, hours24))} – {say(clockText(best.to, homeZone, hours24))}</span>
            <span className="block text-[12px] text-muted">{dayText(wallClock(best.from, homeZone).date)}</span>
          </span>
          <span className="flex min-w-[260px] flex-1 flex-wrap gap-1.5">
            {clocks.map((clock) => {
              const works = !best.outside.includes(clock.id);
              return (
                <span key={clock.id} className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[12px] tabular-nums ${works ? "border-white/20 bg-white/[0.12] text-ink" : "border-white/[0.08] text-muted"}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${works ? "bg-[#7ee7c7]" : "bg-white/25"}`} />
                  <span className="max-w-[120px] truncate">{nameOf(clock)}</span> {say(clockText(best.from, clock.zone, hours24))}
                </span>
              );
            })}
          </span>
        </button>
      )}

      <div className="relative rounded-[20px] border border-line bg-panel px-3 pb-3 pt-9 shadow-panel">
        {clocks.map((clock, index) => (
          <div
            key={clock.id}
            className={`${COLUMNS} group/row rounded-[12px] py-1.5 transition ${dragging === clock.id ? "opacity-40" : ""} ${over === clock.id && dragging !== clock.id ? "bg-white/10" : ""}`}
            onDragOver={(event) => { if (dragging) { event.preventDefault(); setOver(clock.id); } }}
            onDrop={(event) => { event.preventDefault(); if (dragging) moveBefore(dragging, clock.id); setDragging(null); setOver(null); }}
          >
            <Who
              clock={clock}
              at={at}
              home={index === 0}
              homeZone={homeZone}
              hours24={hours24}
              renaming={renaming === clock.id}
              onRename={(label) => rename(clock, label)}
              onRenameStart={() => setRenaming(clock.id)}
              onRenameStop={() => setRenaming(null)}
              onDragStart={() => setDragging(clock.id)}
              onDragEnd={() => { setDragging(null); setOver(null); }}
            />
            <div ref={index === 0 ? stripRef : undefined} className="cursor-ew-resize touch-none select-none" onPointerDown={onStripDown}>
              <Strip zone={clock.zone} start={start} hours24={hours24} />
            </div>
            <RowMenu home={index === 0} last={clocks.length === 1} onHome={() => save.mutate([clock, ...clocks.filter((one) => one.id !== clock.id)])} onRename={() => setRenaming(clock.id)} onAlarm={() => setAlarm(clock)} onRemove={() => remove(clock)} />
          </div>
        ))}

        {/* One line through every row, at the moment being looked at. */}
        {clocks.length > 0 && (
          <div className={`${COLUMNS} pointer-events-none absolute inset-x-3 bottom-3 top-0 !items-stretch`}>
            <span />
            <div className="relative">
              {bestHere && <div className="absolute bottom-0 top-9 rounded-[12px] border border-white/55 bg-white/[0.14] shadow-[0_0_24px_rgba(126,231,199,.28)]" style={{ left: `${bestHere.left * 100}%`, width: `${bestHere.width * 100}%` }} />}
              {nowHere !== null && <div className="absolute bottom-0 top-9 w-px border-l border-dashed border-ink/50" style={{ left: `${nowHere * 100}%` }} />}
              <div className="absolute bottom-0 top-2 w-0" style={{ left: `${fraction * 100}%` }}>
                <div className="absolute -left-px bottom-0 top-5 w-0.5 rounded-full bg-ink shadow-[0_0_0_1px_hsl(var(--panel))]" />
                <div
                  className="focus-ring pointer-events-auto absolute top-0 cursor-ew-resize touch-none select-none whitespace-nowrap rounded-full bg-ink px-2.5 py-0.5 text-[12px] font-semibold tabular-nums text-panel shadow-[0_2px_8px_rgba(0,0,0,.4)]"
                  style={{ transform: `translateX(${-fraction * 100}%)` }}
                  role="slider"
                  tabIndex={0}
                  aria-label={`Time in ${nameOf(home)}`}
                  aria-valuemin={0}
                  aria-valuemax={1439}
                  aria-valuenow={Math.round(fraction * 1440)}
                  aria-valuetext={`${homeText}, ${dayText(day)}`}
                  onPointerDown={onStripDown}
                  onKeyDown={onCursorKey}
                >
                  {homeText}
                </div>
              </div>
            </div>
            <span />
          </div>
        )}
      </div>

      <div className="mt-3 flex justify-end gap-4 px-2 text-[12px] text-muted">
        {(["work", "day", "night"] as const).map((kind) => <span key={kind} className="inline-flex items-center gap-1.5"><span className={`h-3 w-3 rounded-[4px] ${CELL[kind]}`} /> {{ work: "Working", day: "Awake", night: "Asleep" }[kind]}</span>)}
      </div>
    </div>
  );
}

type WhoProps = { clock: WorldClock; at: number; home: boolean; homeZone: string; hours24: boolean; renaming: boolean; onRename: (label: string) => void; onRenameStart: () => void; onRenameStop: () => void; onDragStart: () => void; onDragEnd: () => void };

function Who({ clock, at, home, homeZone, hours24, renaming, onRename, onRenameStart, onRenameStop, onDragStart, onDragEnd }: WhoProps) {
  const time = clockText(at, clock.zone, hours24);
  const { date } = wallClock(at, clock.zone);
  const otherDay = date !== wallClock(at, homeZone).date;
  const offset = zoneOffset(at, clock.zone);
  const night = skyAt(hourIn(at, clock.zone)).body === "moon";
  return (
    <div
      className="flex min-w-0 cursor-grab items-center gap-2 active:cursor-grabbing"
      draggable={!renaming}
      onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("application/x-ttmanager-clock", clock.id); onDragStart(); }}
      onDragEnd={onDragEnd}
    >
      <GripVertical size={14} className="-ml-1 shrink-0 text-muted opacity-0 transition group-hover/row:opacity-70" aria-hidden="true" />
      {night ? <Moon size={16} className="shrink-0 text-[#a5b4fc]" aria-label="Night" /> : <Sun size={16} className="shrink-0 text-[#fde9b0]" aria-label="Day" />}
      <div className="min-w-0 flex-1">
        {renaming ? (
          <input className="input h-7 py-0" defaultValue={nameOf(clock)} maxLength={60} autoFocus aria-label="Name" onFocus={(event) => event.currentTarget.select()} onBlur={(event) => onRename(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") onRename(event.currentTarget.value); if (event.key === "Escape") onRenameStop(); }} />
        ) : <div className="truncate text-[14px] font-semibold leading-5" title={clock.zone} onDoubleClick={onRenameStart}>{nameOf(clock)}</div>}
        <div className="truncate text-[12px] text-muted" title={offsetText(offset)}>{shortZone(clock.zone, at)} · {home ? offsetText(offset) : differenceText(offset - zoneOffset(at, homeZone))}</div>
      </div>
      <div className="shrink-0 text-right">
        <div className="text-[24px] font-semibold leading-7 tabular-nums">{time.clock}{time.half && <span className="ml-1 text-[12px] font-medium text-muted">{time.half}</span>}</div>
        <div className={`text-[12px] tabular-nums ${otherDay ? "font-medium text-[#c4b5fd]" : "text-muted"}`}>{dayText(date)}</div>
      </div>
    </div>
  );
}

const CELL: Record<HourKind, string> = {
  night: "bg-black/[0.12] text-white/40",
  day: "bg-white/[0.09] text-white/75",
  work: "bg-gradient-to-b from-[#b9c6ff]/50 to-[#8fa2ff]/35 text-white"
};

/** A day of a zone, hour by hour, lined up with the day of the clock at the top. */
const Strip = memo(function Strip({ zone, start, hours24 }: { zone: string; start: number; hours24: boolean }) {
  const cells = useMemo(() => Array.from({ length: 24 }, (_, index) => {
    const at = start + index * HOUR;
    const { time, date } = wallClock(at, zone);
    const hour = Number(time.slice(0, 2));
    return { hour, minutes: time.slice(3), date, kind: hourKind(at, zone), fresh: hour === 0 };
  }), [zone, start]);
  return (
    <div className="flex h-[44px] overflow-hidden rounded-[13px] shadow-[inset_0_0_0_1px_rgba(255,255,255,.12)]" aria-hidden="true">
      {cells.map(({ hour, minutes, date, kind, fresh }, index) => {
        return (
          <div key={index} className={`relative flex min-w-0 flex-1 flex-col items-center justify-center leading-none tabular-nums ${fresh && index ? "border-l border-white/40" : ""} ${CELL[kind]}`}>
            {fresh && index > 0 ? (
              <><span className="text-[9px] font-semibold uppercase">{dayText(date).slice(0, 3)}</span><span className="mt-0.5 text-[12px] font-semibold">{Number(date.slice(8))}</span></>
            ) : (
              <><span className="text-[12px] font-semibold">{hours24 ? hour : hour % 12 || 12}</span><span className="mt-0.5 h-[9px] text-[9px] opacity-75">{minutes !== "00" ? `:${minutes}` : hours24 ? "" : hour < 12 ? "am" : "pm"}</span></>
            )}
          </div>
        );
      })}
    </div>
  );
});

const item = "focus-ring flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[13px] hover:bg-surface";

function RowMenu({ home, last, onHome, onRename, onAlarm, onRemove }: { home: boolean; last: boolean; onHome: () => void; onRename: () => void; onAlarm: () => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const renameNext = useRef(false);
  const run = (action: () => void) => () => { setOpen(false); action(); };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" className="focus-ring grid h-8 w-8 place-items-center rounded-[8px] text-muted hover:bg-surface hover:text-ink" aria-label="More" title="More"><MoreHorizontal size={16} /></button>
      </Popover.Trigger>
      <Popover.Portal>
        {/* The name field keeps the focus it gets when renaming starts. */}
        <Popover.Content align="end" sideOffset={6} className="anim-popover z-50 w-[180px] rounded-[12px] border border-line bg-panel p-1.5 shadow-panel" onCloseAutoFocus={(event) => { if (renameNext.current) event.preventDefault(); renameNext.current = false; }}>
          {window.tt?.alarms && <button type="button" className={item} onClick={run(onAlarm)}><AlarmClock size={14} /> Set alarm</button>}
          {!home && <button type="button" className={item} onClick={run(onHome)}><ArrowUpToLine size={14} /> Move to top</button>}
          <button type="button" className={item} onClick={run(() => { renameNext.current = true; onRename(); })}><Pencil size={14} /> Rename</button>
          {!last && <><div className="my-1 border-t border-line" /><button type="button" className={`${item} text-urgent hover:bg-urgent/10`} onClick={run(onRemove)}><Trash2 size={14} /> Remove</button></>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
