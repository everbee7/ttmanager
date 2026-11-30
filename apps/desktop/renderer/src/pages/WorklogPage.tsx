import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Lock, Moon, Power, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { WorklogStatus } from "@shared/contracts";
import { deleteActivity, getSnapshot, hasDesktopRuntime, listActivity, updateSettings } from "@/lib/api";
import { formatZoned, zonedNow } from "@/lib/datetime";
import { buildDays, clip, dailyTotals, hourScale, mergeIntervals, totalMs, type DayBucket, type Interval } from "@/lib/worklog";
import { DesktopOnlyNotice, Panel, ToggleRow, formatHours } from "@/components/ui";

const RANGES = [7, 14, 30] as const;
const IDLE_OPTIONS = [3, 5, 10, 15, 20, 30];

export function WorklogPage() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const settings = data?.settings;
  const timezone = settings?.defaultTimezone ?? "America/Denver";
  const desktop = hasDesktopRuntime();
  const [range, setRange] = useState<(typeof RANGES)[number]>(7);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [status, setStatus] = useState<WorklogStatus | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const days = useMemo(() => buildDays(zonedNow(timezone), range, timezone), [timezone, range, Math.floor(now / 60_000)]);
  const fromUtc = new Date(days[0].startMs).toISOString();
  const toUtc = new Date(days[days.length - 1].endMs).toISOString();
  const sessionsQuery = useQuery({ queryKey: ["activity", fromUtc, toUtc], queryFn: () => listActivity(fromUtc, toUtc), refetchInterval: 60_000 });
  const saveSettings = useMutation({ mutationFn: updateSettings, onSuccess: () => qc.invalidateQueries({ queryKey: ["snapshot"] }) });
  const remove = useMutation({ mutationFn: deleteActivity, onSuccess: () => qc.invalidateQueries({ queryKey: ["activity"] }) });

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    const load = () => {
      setNow(Date.now());
      window.tt?.worklog.status().then((next) => { if (alive) setStatus(next); }).catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, 5000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [desktop]);

  const saved: Interval[] = useMemo(() => (sessionsQuery.data ?? []).map((item) => ({ id: item.id, startMs: Date.parse(item.startUtc), endMs: Date.parse(item.endUtc) })), [sessionsQuery.data]);
  const live: Interval | null = status?.sessionStartUtc && status.lastInputUtc ? { startMs: Date.parse(status.sessionStartUtc), endMs: Date.parse(status.lastInputUtc) } : null;
  const intervals = useMemo(() => (live ? [...saved, live] : saved), [saved, live?.startMs, live?.endMs]);
  const totals = useMemo(() => dailyTotals(intervals, days), [intervals, days]);
  const today = totals[totals.length - 1];
  const selected = totals.find((day) => day.key === selectedKey) ?? today;
  const rangeTotal = totals.reduce((sum, day) => sum + day.totalMs, 0);
  const workedDays = totals.filter((day) => day.totalMs >= 60_000).length;

  return (
    <div className="h-full overflow-auto p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold">Work log</h1>
          <p className="mt-1 text-[13px] text-muted">Hours you actively worked on this PC. Locked, asleep, and idle time ({settings?.activityIdleMinutes ?? 10}+ minutes without input) is not counted.</p>
        </div>
        <div className="flex shrink-0 rounded-[10px] border border-line bg-surface p-0.5" role="group" aria-label="Date range">
          {RANGES.map((value) => (
            <button key={value} className={`focus-ring rounded-[8px] px-3 py-1.5 text-[13px] ${range === value ? "bg-accent font-semibold text-surface" : "text-muted hover:text-ink"}`} aria-pressed={range === value} onClick={() => { setRange(value); setSelectedKey(null); }}>
              {value} days
            </button>
          ))}
        </div>
      </div>

      {!desktop && <div className="mt-4"><DesktopOnlyNotice feature="Work tracking" /></div>}

      <div className="mt-5 grid grid-cols-4 gap-3">
        <LiveTile status={status} desktop={desktop} timezone={timezone} />
        <StatTile label="Today" value={formatHours(today.totalMs)} />
        <StatTile label={`Last ${range} days`} value={formatHours(rangeTotal)} />
        <StatTile label="Average per worked day" value={workedDays ? formatHours(rangeTotal / workedDays) : "0m"} hint={`${workedDays} day${workedDays === 1 ? "" : "s"} with activity`} />
      </div>

      <div className="mt-4 grid grid-cols-[minmax(0,1fr)_300px] gap-4">
        <Panel title="Hours per day" description="Click a bar to see that day's sessions.">
          {sessionsQuery.isLoading ? <div className="h-[240px] animate-pulse rounded-[10px] bg-surface" /> : <DailyChart totals={totals} selectedKey={selected.key} onSelect={setSelectedKey} />}
          {sessionsQuery.error && <p className="mt-2 text-[12px] text-urgent">Couldn't load the work log: {sessionsQuery.error.message}</p>}
        </Panel>
        <Panel title="Tracking">
          <ToggleRow label="Log working hours" hint="Runs in the background while TT Manager is open (including in the tray)." checked={settings?.activityTrackingEnabled !== false} onChange={(value) => saveSettings.mutate({ activityTrackingEnabled: value })} />
          <label className="block text-[13px] text-muted" htmlFor="idle-minutes">Stop counting after no input for</label>
          <select id="idle-minutes" className="input mt-1" value={settings?.activityIdleMinutes ?? 10} onChange={(event) => saveSettings.mutate({ activityIdleMinutes: Number(event.target.value) })}>
            {IDLE_OPTIONS.map((minutes) => <option key={minutes} value={minutes}>{minutes} minutes</option>)}
          </select>
          <p className="mt-2 text-[12px] leading-5 text-muted">When you come back, the idle stretch is left out: the session ends at your last keyboard or mouse input.</p>
        </Panel>
      </div>

      <Panel className="mt-4" title={formatZoned(new Date(selected.startMs), timezone, "EEEE, MMM d")} description={`${formatHours(selected.totalMs)} active`}>
        <DayTimeline day={selected} intervals={mergeIntervals(intervals)} timezone={timezone} />
        <SessionList day={selected} saved={saved} timezone={timezone} onDelete={(id) => remove.mutate(id)} deleting={remove.isPending} />
      </Panel>
    </div>
  );
}

function LiveTile({ status, desktop, timezone }: { status: WorklogStatus | null; desktop: boolean; timezone: string }) {
  const state = desktop ? status?.state ?? "off" : "off";
  const config = {
    active: { label: "Working", icon: Activity, tone: "text-green-400", hint: status?.sessionStartUtc ? `Since ${formatZoned(status.sessionStartUtc, timezone, "h:mm a")}` : "Session starting" },
    idle: { label: "Idle", icon: Moon, tone: "text-current", hint: "No input recently, not counting" },
    locked: { label: "Locked", icon: Lock, tone: "text-muted", hint: "Screen locked, not counting" },
    off: { label: desktop ? "Tracking off" : "Not tracking", icon: Power, tone: "text-muted", hint: desktop ? "Turn on logging to start" : "Desktop app only" }
  }[state];
  return (
    <div className="rounded-[14px] border border-line bg-panel p-4 shadow-panel">
      <div className="text-[12px] text-muted">Right now</div>
      <div className={`mt-1 flex items-center gap-2 text-[20px] font-semibold ${config.tone}`}>
        <config.icon size={18} /> <span>{config.label}</span>
      </div>
      <div className="mt-1 text-[12px] text-muted">{config.hint}</div>
    </div>
  );
}

function StatTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-[14px] border border-line bg-panel p-4 shadow-panel">
      <div className="text-[12px] text-muted">{label}</div>
      <div className="mt-1 text-[24px] font-semibold tabular-nums leading-8">{value}</div>
      {hint && <div className="text-[12px] text-muted">{hint}</div>}
    </div>
  );
}

const CHART_H = 240;
const AXIS_W = 40;
const LABEL_H = 22;

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

function DailyChart({ totals, selectedKey, onSelect }: { totals: Array<DayBucket & { totalMs: number }>; selectedKey: string; onSelect: (key: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const [containerRef, width] = useElementWidth<HTMLDivElement>();
  const { topHours, ticks } = hourScale(Math.max(...totals.map((day) => day.totalMs)));
  const plotH = CHART_H - LABEL_H;
  const y = (hours: number) => plotH - (hours / topHours) * (plotH - 8);
  const count = totals.length;
  const slot = width > AXIS_W ? (width - AXIS_W) / count : 0;
  const barW = Math.max(4, Math.min(28, slot * 0.6));
  const labelEvery = slot < 26 ? 5 : slot < 44 ? 2 : 1;
  const hovered = hover === null ? null : totals[hover];
  return (
    <div ref={containerRef} className="relative">
      {width > 0 && (
        <svg width={width} height={CHART_H} role="img" aria-label="Active hours per day" className="block">
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={AXIS_W} x2={width} y1={y(tick)} y2={y(tick)} stroke="hsl(var(--line))" strokeWidth={1} strokeDasharray={tick === 0 ? undefined : "3 4"} opacity={tick === 0 ? 1 : 0.6} />
              <text x={AXIS_W - 8} y={y(tick) + 4} textAnchor="end" fontSize="11" fill="hsl(var(--muted))">{tick}h</text>
            </g>
          ))}
          {totals.map((day, index) => {
            const x = AXIS_W + index * slot + (slot - barW) / 2;
            const top = y(day.totalMs / 3_600_000);
            const height = Math.max(0, plotH - top);
            const selected = day.key === selectedKey;
            const showLabel = (count - 1 - index) % labelEvery === 0;
            return (
              <g key={day.key}>
                {height > 0.5 && <path d={roundedTopBar(x, top, barW, height, Math.min(4, height))} fill="hsl(var(--accent))" opacity={selected || hover === index ? 1 : 0.7} />}
                {selected && <rect x={x - 2} y={plotH + 3} width={barW + 4} height={2} rx={1} fill="hsl(var(--accent))" />}
                {showLabel && (
                  <text x={x + barW / 2} y={CHART_H - 4} textAnchor="middle" fontSize="11" fill={selected ? "hsl(var(--ink))" : "hsl(var(--muted))"}>{slot >= 44 ? formatDayShort(day.date) : day.date.getDate()}</text>
                )}
                <rect
                  x={AXIS_W + index * slot}
                  y={0}
                  width={slot}
                  height={CHART_H}
                  fill="transparent"
                  className="cursor-pointer"
                  onMouseEnter={() => setHover(index)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => onSelect(day.key)}
                >
                  <title>{`${formatDayLong(day.date)}: ${formatHours(day.totalMs)}`}</title>
                </rect>
              </g>
            );
          })}
        </svg>
      )}
      {hovered && hover !== null && (
        <div
          className="pointer-events-none absolute top-1 whitespace-nowrap rounded-[8px] border border-line bg-surface px-2.5 py-1.5 text-[12px] shadow-panel"
          style={{ left: Math.min(Math.max(0, AXIS_W + hover * slot + slot / 2 - 60), Math.max(0, width - 130)) }}
        >
          <div className="text-muted">{formatDayLong(hovered.date)}</div>
          <div className="font-semibold tabular-nums text-ink">{formatHours(hovered.totalMs)}</div>
        </div>
      )}
      <details className="mt-2 text-[12px] text-muted">
        <summary className="cursor-pointer select-none hover:text-ink">Show as table</summary>
        <table className="mt-2 w-full max-w-sm text-left">
          <thead><tr><th className="py-1 font-medium">Day</th><th className="py-1 text-right font-medium">Active</th></tr></thead>
          <tbody>
            {[...totals].reverse().map((day) => <tr key={day.key} className="border-t border-line"><td className="py-1 text-ink">{formatDayLong(day.date)}</td><td className="py-1 text-right tabular-nums text-ink">{formatHours(day.totalMs)}</td></tr>)}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function roundedTopBar(x: number, y: number, w: number, h: number, r: number) {
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

function formatDayShort(date: Date) {
  return date.toLocaleDateString([], { weekday: "short" });
}

function formatDayLong(date: Date) {
  return date.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

function DayTimeline({ day, intervals, timezone }: { day: DayBucket; intervals: Interval[]; timezone: string }) {
  const span = day.endMs - day.startMs;
  const blocks = clip(intervals, day.startMs, day.endMs);
  return (
    <div>
      <div className="relative h-9 overflow-hidden rounded-[8px] border border-line bg-surface" role="img" aria-label="Active periods during the day">
        {[3, 6, 9, 12, 15, 18, 21].map((hour) => <div key={hour} className="absolute inset-y-0 w-px bg-line/70" style={{ left: `${(hour / 24) * 100}%` }} />)}
        {blocks.map((block) => (
          <div
            key={`${block.startMs}`}
            className="absolute inset-y-1.5 rounded-[3px] bg-accent"
            style={{ left: `${((block.startMs - day.startMs) / span) * 100}%`, width: `max(2px, ${((block.endMs - block.startMs) / span) * 100}%)` }}
            title={`${formatZoned(new Date(block.startMs), timezone, "h:mm a")} - ${formatZoned(new Date(block.endMs), timezone, "h:mm a")} (${formatHours(block.endMs - block.startMs)})`}
          />
        ))}
      </div>
      <div className="relative mt-1 h-4 text-[11px] text-muted">
        {[0, 6, 12, 18].map((hour) => <span key={hour} className="absolute" style={{ left: `${(hour / 24) * 100}%` }}>{hour === 0 ? "12 AM" : hour === 12 ? "12 PM" : hour < 12 ? `${hour} AM` : `${hour - 12} PM`}</span>)}
      </div>
    </div>
  );
}

function SessionList({ day, saved, timezone, onDelete, deleting }: { day: DayBucket; saved: Interval[]; timezone: string; onDelete: (id: string) => void; deleting: boolean }) {
  const sessions = saved.filter((item) => item.endMs > day.startMs && item.startMs < day.endMs).sort((a, b) => b.startMs - a.startMs);
  if (!sessions.length) return <p className="mt-4 text-[13px] text-muted">No logged activity on this day.</p>;
  return (
    <div className="mt-4">
      <h3 className="mb-2 text-[12px] font-semibold uppercase text-muted">Sessions</h3>
      <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
        {sessions.map((session) => {
          const visible = clip([session], day.startMs, day.endMs);
          return (
            <div key={session.id} className="group flex items-center justify-between gap-2 rounded-[10px] border border-line bg-surface px-3 py-2 text-[13px]">
              <div className="min-w-0">
                <div className="tabular-nums text-ink">{formatZoned(new Date(session.startMs), timezone, "h:mm a")} - {formatZoned(new Date(session.endMs), timezone, "h:mm a")}</div>
                <div className="text-[12px] text-muted">{formatHours(totalMs(visible))}</div>
              </div>
              <button className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-muted opacity-0 transition hover:bg-urgent/10 hover:text-urgent focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-40" disabled={deleting} onClick={() => { if (session.id && window.confirm("Remove this session from the work log?")) onDelete(session.id); }} aria-label="Remove session" title="Remove session">
                <Trash2 size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
