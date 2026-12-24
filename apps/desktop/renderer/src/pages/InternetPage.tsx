import { Copy, Trash2, Wifi, WifiOff } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import type { NetDay, NetDetails, NetSample, NetState } from "@shared/contracts";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { PageHeader } from "@/components/PageHeader";
import { Choices, DesktopOnlyNotice, OptionsPopover, Panel, Switch, SwitchRow } from "@/components/ui";
import { toast } from "@/lib/toast";
import { availability, percentText, spanText, useNet } from "@/lib/useNet";

type View = "live" | "log" | "stats";
const time = (at: number, seconds = false) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: seconds ? "2-digit" : undefined });
const EMPTY: NetDetails = { samples: [], outages: [], days: [] };

export function InternetPage() {
  const bridge = window.tt?.net;
  const state = useNet();
  const [params, setParams] = useSearchParams();
  const asked = params.get("view");
  const view: View = asked === "log" || asked === "stats" ? asked : "live";
  const [details, setDetails] = useState<NetDetails>(EMPTY);
  const [clearing, setClearing] = useState(false);
  const load = useCallback(() => { void bridge?.details().then(setDetails).catch(() => undefined); }, [bridge]);
  // Every check brings a new state, and with it new details.
  useEffect(load, [load, state]);
  const set = (patch: Parameters<NonNullable<typeof bridge>["set"]>[0]) => void bridge?.set(patch);

  return (
    <div className="h-full overflow-auto p-5">
      <PageHeader title="Internet">
        {state && (
          <>
            <Choices label="View" value={view} onChange={(next) => setParams({ view: next }, { replace: true })} options={[{ value: "live", label: "Live" }, { value: "log", label: "Log" }, { value: "stats", label: "Stats" }]} />
            <OptionsPopover label="Options">
              <div className="mb-1.5 text-[12px] text-muted">Check every</div>
              <Choices label="Check every" value={state.settings.everySeconds} onChange={(everySeconds) => set({ everySeconds })} options={[2, 5, 10, 30].map((value) => ({ value, label: `${value} s` }))} />
              <div className="mt-2">
                <SwitchRow label="Show my IP address" checked={state.settings.showIp} onChange={(showIp) => set({ showIp })} />
                <SwitchRow label="Tell me when it drops" checked={state.settings.alert} onChange={(alert) => set({ alert })} />
              </div>
              <button type="button" className="focus-ring mt-1 flex w-full items-center gap-2 rounded-[8px] px-2 py-2 text-[13px] text-urgent hover:bg-urgent/10" onClick={() => setClearing(true)}><Trash2 size={14} /> Clear history</button>
            </OptionsPopover>
            <Switch label="Watch the connection" checked={state.settings.enabled} onChange={(enabled) => set({ enabled })} />
          </>
        )}
      </PageHeader>
      {!bridge && <DesktopOnlyNotice />}
      {state && (
        <div className="max-w-[1160px] space-y-4">
          {view === "live" && <><Tiles state={state} /><Live samples={details.samples} every={state.settings.everySeconds} /></>}
          {view === "log" && <Log details={details} />}
          {view === "stats" && <Stats days={details.days} slowMs={state.slowMs} />}
        </div>
      )}
      <ConfirmDialog open={clearing} careful title="Clear the connection history?" choices={[{ label: "Clear", tone: "danger", onPick: () => { setClearing(false); void bridge?.clear().then(load); } }]} onCancel={() => setClearing(false)} />
    </div>
  );
}

function Tile({ name, children }: { name: string; children: ReactNode }) {
  return <div className="min-w-0 rounded-[14px] border border-line bg-panel px-4 py-3 shadow-panel"><div className="text-[12px] text-muted">{name}</div><div className="mt-1 truncate text-[20px] font-semibold">{children}</div></div>;
}

function Tiles({ state }: { state: NetState }) {
  const offline = state.status === "offline";
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <Tile name={state.since && (offline || state.status === "online") ? `Since ${time(state.since)}` : "Status"}>
        <span className="inline-flex items-center gap-2">{offline || state.status === "off" ? <WifiOff size={18} className={offline ? "text-red-400" : "text-muted"} /> : <Wifi size={18} className={state.status === "online" ? "text-emerald-400" : "text-muted"} />}{{ off: "Off", checking: "Checking", online: "Online", offline: "Offline" }[state.status]}</span>
      </Tile>
      <Tile name="Latency">{state.ms === null ? "–" : `${state.ms} ms`}</Tile>
      <Tile name="Disconnects today">{state.today.drops}</Tile>
      <Tile name="Availability today">{percentText(availability(state.today))}</Tile>
      <Tile name="Downtime today">{spanText(state.today.downMs)}</Tile>
      {state.settings.showIp && (
        <Tile name={state.country ? `Your IP · ${state.country}` : "Your IP"}>
          {state.ip ? <button type="button" className="focus-ring inline-flex max-w-full items-center gap-2 rounded-[6px] text-[16px] hover:text-accent" title={state.ip} onClick={() => void window.tt?.net?.copyIp().then((done) => { if (done) toast("IP address copied"); })}><span className="truncate">{state.ip}</span><Copy size={14} className="shrink-0 text-muted" /></button> : "–"}
        </Tile>
      )}
    </div>
  );
}

/** The width of an element, for charts that draw in real pixels. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const watch = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
}

/** A round number at or above the highest value, that divides by four. */
const roundTop = (value: number) => [40, 80, 100, 200, 400, 600, 800, 1000, 2000, 4000].find((step) => step >= value) ?? Math.ceil(value / 4000) * 4000;
const PLOT = { height: 240, left: 44, right: 12, top: 12, bottom: 26 };

function Live({ samples, every }: { samples: NetSample[]; every: number }) {
  const [minutes, setMinutes] = useState(10);
  const [ref, width] = useWidth();
  const [pointer, setPointer] = useState<number | null>(null);
  const end = samples.at(-1)?.at ?? Date.now();
  const start = end - minutes * 60_000;
  const shown = samples.filter((sample) => sample.at >= start);
  const answers = shown.flatMap((sample) => (sample.ms === null ? [] : [sample.ms]));
  const top = roundTop(Math.max(40, ...answers));
  const inner = Math.max(1, width - PLOT.left - PLOT.right), tall = PLOT.height - PLOT.top - PLOT.bottom;
  const x = (at: number) => PLOT.left + ((at - start) / (end - start)) * inner;
  const y = (ms: number) => PLOT.top + tall * (1 - ms / top);
  // The line breaks where no answer came, and where nobody asked.
  const gap = Math.max(60_000, every * 4000);
  let line = "";
  shown.forEach((sample, index) => {
    if (sample.ms === null) return;
    const before = shown[index - 1];
    line += `${before && before.ms !== null && sample.at - before.at <= gap ? "L" : "M"}${x(sample.at).toFixed(1)} ${y(sample.ms).toFixed(1)}`;
  });
  const lost: { from: number; to: number }[] = [];
  shown.forEach((sample, index) => {
    if (sample.ms !== null) return;
    const last = lost.at(-1);
    const next = shown[index + 1];
    const to = next && next.at - sample.at <= gap ? next.at : sample.at;
    if (last && last.to === sample.at) last.to = to;
    else lost.push({ from: sample.at, to });
  });
  const near = pointer === null || !shown.length ? null : shown.reduce((best, sample) => (Math.abs(x(sample.at) - pointer) < Math.abs(x(best.at) - pointer) ? sample : best));
  const average = answers.length ? Math.round(answers.reduce((sum, value) => sum + value, 0) / answers.length) : null;
  return (
    <Panel title="Latency" actions={<Choices label="Time shown" value={minutes} onChange={setMinutes} options={[5, 10, 30, 60].map((value) => ({ value, label: `${value} min` }))} />}>
      <div ref={ref} className="relative" onPointerMove={(event) => setPointer(event.clientX - event.currentTarget.getBoundingClientRect().left)} onPointerLeave={() => setPointer(null)}>
        <svg width={width} height={PLOT.height} className="block" role="img" aria-label={average === null ? "No answers yet" : `Average ${average} ms over ${minutes} minutes`}>
          {[0, 0.25, 0.5, 0.75, 1].map((part) => (
            <g key={part}>
              <line x1={PLOT.left} x2={width - PLOT.right} y1={y(top * part)} y2={y(top * part)} stroke="rgb(255 255 255 / .08)" />
              <text x={PLOT.left - 8} y={y(top * part) + 4} textAnchor="end" className="fill-muted text-[11px] tabular-nums">{top * part}</text>
            </g>
          ))}
          {[0, 0.25, 0.5, 0.75, 1].map((part) => <text key={part} x={PLOT.left + inner * part} y={PLOT.height - 6} textAnchor={part === 0 ? "start" : part === 1 ? "end" : "middle"} className="fill-muted text-[11px] tabular-nums">{time(start + (end - start) * part)}</text>)}
          {lost.map((part) => <rect key={part.from} x={x(part.from)} y={PLOT.top} width={Math.max(3, x(part.to) - x(part.from))} height={tall} fill="rgb(248 113 113 / .28)" />)}
          <path d={line} fill="none" stroke="hsl(var(--accent))" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {near && <line x1={x(near.at)} x2={x(near.at)} y1={PLOT.top} y2={PLOT.top + tall} stroke="rgb(255 255 255 / .3)" />}
          {near?.ms != null && <circle cx={x(near.at)} cy={y(near.ms)} r={4.5} fill="hsl(var(--accent))" stroke="hsl(var(--panel))" strokeWidth={2} />}
        </svg>
        {near && <Tip x={x(near.at)} width={width}><b className="tabular-nums">{near.ms === null ? "No answer" : `${near.ms} ms`}</b><span className="text-muted">{time(near.at, true)}</span></Tip>}
      </div>
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-1 text-[13px]">
        {([["Average", average], ["Best", answers.length ? Math.min(...answers) : null], ["Worst", answers.length ? Math.max(...answers) : null]] as const).map(([name, value]) => <div key={name} className="flex gap-2"><dt className="text-muted">{name}</dt><dd className="font-medium tabular-nums">{value === null ? "–" : `${value} ms`}</dd></div>)}
        <div className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-[3px] bg-red-400/60" /><dt className="text-muted">No answer</dt><dd className="font-medium tabular-nums">{shown.length - answers.length}</dd></div>
      </dl>
    </Panel>
  );
}

function Tip({ x, width, children }: { x: number; width: number; children: ReactNode }) {
  const left = x > width - 170;
  return <div className="glass-solid pointer-events-none absolute top-3 z-10 flex flex-col gap-0.5 whitespace-nowrap rounded-[10px] border border-line px-3 py-2 text-[12px]" style={left ? { right: width - x + 10 } : { left: x + 10 }}>{children}</div>;
}

function Log({ details }: { details: NetDetails }) {
  const groups = useMemo(() => {
    const days = new Map<string, NetDetails["outages"]>();
    for (const outage of [...details.outages].reverse()) {
      const day = new Date(outage.from).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
      days.set(day, [...(days.get(day) ?? []), outage]);
    }
    return [...days];
  }, [details.outages]);
  if (!groups.length) return <div className="flex h-[45vh] flex-col items-center justify-center gap-3 text-muted"><Wifi size={44} className="opacity-50" /><div className="text-[14px]">No disconnects</div></div>;
  return (
    <div className="max-w-[640px] space-y-5">
      {groups.map(([day, outages]) => (
        <section key={day}>
          <h2 className="mb-2 px-1 text-[13px] font-semibold text-muted">{day}</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-[14px] border border-line bg-panel shadow-panel">
            {outages.map((outage) => (
              <li key={outage.from} className="flex items-center gap-3 px-4 py-3 text-[14px]">
                <WifiOff size={16} className="shrink-0 text-red-400" />
                <span className="tabular-nums">{time(outage.from, true)} – {outage.to === null ? "now" : time(outage.to, true)}</span>
                <span className="ml-auto font-medium tabular-nums">{outage.to === null ? "Offline" : spanText(outage.to - outage.from)}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const DAYS = 30;
function Stats({ days, slowMs }: { days: NetDay[]; slowMs: number }) {
  const [near, setNear] = useState<number | null>(null);
  const all = useMemo(() => {
    const today = new Date();
    return Array.from({ length: DAYS }, (_, index) => {
      const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (DAYS - 1 - index));
      const name = date.toLocaleDateString("sv");
      return { date, day: days.find((item) => item.day === name) ?? null };
    });
  }, [days]);
  const seen = all.flatMap(({ day }) => (day ? [day] : []));
  const total = seen.reduce((sum, day) => ({ upMs: sum.upMs + day.upMs, downMs: sum.downMs + day.downMs, drops: sum.drops + day.drops, sum: sum.sum + day.sum, count: sum.count + day.count }), { upMs: 0, downMs: 0, drops: 0, sum: 0, count: 0 });
  const slowest = roundTop(Math.max(40, ...seen.map((day) => (day.count ? day.sum / day.count : 0))));
  const dateText = (date: Date) => date.toLocaleDateString([], { month: "short", day: "numeric" });
  const chart = (title: string, value: (day: NetDay) => { share: number; tone: string } | null) => (
    <Panel title={title}>
      <div className="relative flex h-[110px] items-end gap-[2px]" onPointerLeave={() => setNear(null)}>
        {all.map(({ date, day }, index) => {
          const bar = day && value(day);
          return <div key={index} className="flex h-full flex-1 items-end" onPointerEnter={() => setNear(index)}><i className={`block w-full rounded-t-[4px] transition-opacity ${bar ? bar.tone : "bg-white/10"} ${near !== null && near !== index ? "opacity-50" : ""}`} style={{ height: bar ? `${Math.max(4, bar.share * 100)}%` : 3 }} title={near === null ? dateText(date) : undefined} /></div>;
        })}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-muted"><span>{dateText(all[0].date)}</span><span>Today</span></div>
    </Panel>
  );
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile name="Availability, 30 days">{percentText(availability(total))}</Tile>
        <Tile name="Downtime">{spanText(total.downMs)}</Tile>
        <Tile name="Disconnects">{total.drops}</Tile>
        <Tile name="Average latency">{total.count ? `${Math.round(total.sum / total.count)} ms` : "–"}</Tile>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {chart("Availability", (day) => { const share = availability(day); return share === null ? null : { share, tone: share >= 0.999 ? "bg-emerald-400" : share >= 0.98 ? "bg-amber-400" : "bg-red-400" }; })}
        {chart("Average latency", (day) => (day.count ? { share: day.sum / day.count / slowest, tone: "bg-accent" } : null))}
      </div>
      <div className="overflow-hidden rounded-[14px] border border-line bg-panel shadow-panel">
        <table className="w-full text-left text-[13px] tabular-nums">
          <thead className="text-[12px] text-muted"><tr>{["Day", "Availability", "Downtime", "Disconnects", "Average", "Worst"].map((name) => <th key={name} className="px-4 py-2.5 font-medium">{name}</th>)}</tr></thead>
          <tbody className="divide-y divide-line border-t border-line">
            {[...all].reverse().map(({ date, day }, index) => day && (
              <tr key={day.day} className={near === DAYS - 1 - index ? "bg-white/[0.07]" : ""}>
                <td className="px-4 py-2">{index === 0 ? "Today" : date.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}</td>
                <td className="px-4 py-2">{percentText(availability(day))}</td><td className="px-4 py-2">{spanText(day.downMs)}</td><td className="px-4 py-2">{day.drops}</td>
                <td className="px-4 py-2">{day.count ? `${Math.round(day.sum / day.count)} ms` : "–"}</td><td className={`px-4 py-2 ${day.max >= slowMs ? "text-amber-400" : ""}`}>{day.count ? `${day.max} ms` : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
