import * as Popover from "@radix-ui/react-popover";
import { Activity, Copy, ListTree, Power, ChartColumn, Wifi, WifiOff } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { NetState } from "@shared/contracts";
import { toast } from "@/lib/toast";
import { availability, percentText, spanText, useNet } from "@/lib/useNet";

const BARS = 16;
const tone = (state: NetState) => (state.status === "offline" ? "text-red-400" : state.status !== "online" ? "text-muted" : (state.ms ?? 0) >= state.slowMs ? "text-amber-400" : "text-emerald-400");
const label = (state: NetState) => (state.status === "offline" ? "Offline" : state.status === "off" ? "Off" : state.status === "checking" ? "Checking" : `${state.ms} ms`);

/** The connection in the top bar: an icon, the last checks as small bars, and how fast the last answer came. */
export function NetBar() {
  const state = useNet();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  if (!state) return null;
  const on = state.settings.enabled;
  const Icon = state.status === "offline" || !on ? WifiOff : Wifi;
  const go = (view: string) => { setOpen(false); navigate(`/internet?view=${view}`); };
  const share = availability(state.today);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button className={`focus-ring inline-flex h-9 items-center gap-2 rounded-[10px] border px-2.5 hover:border-accent ${state.status === "offline" ? "border-red-400/60 bg-red-500/10" : "border-line"}`} aria-label={`Internet: ${label(state)}`} title="Internet">
          <Icon size={16} className={tone(state)} />
          {on && <Bars state={state} />}
          <span className={`min-w-[46px] text-right text-[12px] font-medium tabular-nums ${state.status === "offline" ? "text-red-400" : "text-muted"}`}>{label(state)}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className="anim-popover z-50 w-[280px] rounded-[14px] border border-line bg-panel shadow-panel">
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <div>
              <div className="text-[14px] font-semibold">Internet</div>
              <div className={`text-[12px] ${tone(state)}`} role="status">{state.status === "online" ? "Online" : label(state)}{(state.status === "online" || state.status === "offline") && <span className="text-muted"> · since {timeText(state.since)}</span>}</div>
            </div>
            <button type="button" className={`focus-ring grid h-10 w-10 place-items-center rounded-full border transition ${on ? "border-emerald-400/50 bg-emerald-400/15 text-emerald-400" : "border-line text-muted hover:text-ink"}`} role="switch" aria-checked={on} aria-label="Watch the connection" title={on ? "Turn off" : "Turn on"} onClick={() => void window.tt?.net?.set({ enabled: !on })}><Power size={18} /></button>
          </div>
          <dl className="space-y-2 px-4 py-3 text-[13px]">
            {state.settings.showIp && (
              <Line name="Your IP">
                {state.ip
                  ? <button type="button" className="focus-ring inline-flex max-w-[170px] items-center gap-1.5 rounded-[6px] hover:text-accent" title="Copy" onClick={() => void window.tt?.net?.copyIp().then((done) => { if (done) toast("IP address copied"); })}><span className="truncate">{state.ip}</span>{state.country && <span className="text-muted">{state.country}</span>}<Copy size={12} className="shrink-0 text-muted" /></button>
                  : "–"}
              </Line>
            )}
            <Line name="Latency">{state.ms === null ? "–" : `${state.ms} ms`}</Line>
            <Line name="Disconnects today">{state.today.drops}</Line>
            <Line name="Availability today">{percentText(share)}</Line>
            <Line name="Downtime today">{spanText(state.today.downMs)}</Line>
          </dl>
          <div className="border-t border-line p-1.5">
            {([["live", "Live monitor", Activity], ["log", "Connection log", ListTree], ["stats", "Stats", ChartColumn]] as const).map(([view, name, ViewIcon]) => (
              <button key={view} type="button" className="focus-ring flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left text-[13px] hover:bg-surface" onClick={() => go(view)}><ViewIcon size={15} className="text-muted" /> {name}</button>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const timeText = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function Line({ name, children }: { name: string; children: ReactNode }) {
  return <div className="flex items-center justify-between gap-3"><dt className="text-muted">{name}</dt><dd className="font-medium tabular-nums">{children}</dd></div>;
}

/** The last checks: taller is slower, and a full red bar is no answer. */
function Bars({ state }: { state: NetState }) {
  const samples = state.recent.slice(-BARS);
  const top = Math.max(120, ...samples.map((sample) => sample.ms ?? 0));
  return (
    <span className="flex h-4 items-end gap-px" aria-hidden="true">
      {Array.from({ length: BARS }, (_, index) => {
        const sample = samples[index - (BARS - samples.length)];
        const height = !sample ? 2 : sample.ms === null ? 16 : 3 + (sample.ms / top) * 13;
        return <i key={index} className={`w-[2px] rounded-full ${!sample ? "bg-white/15" : sample.ms === null ? "bg-red-400" : sample.ms >= state.slowMs ? "bg-amber-400" : "bg-emerald-400"}`} style={{ height }} />;
      })}
    </span>
  );
}
