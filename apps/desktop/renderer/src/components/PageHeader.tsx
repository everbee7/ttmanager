import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { formatClock } from "@/components/ui";
import { getSnapshot } from "@/lib/api";
import { hubOf } from "@/lib/hubs";
import { formatElapsed } from "@/lib/recorderEngine";
import { nextAlarm, useAlarms } from "@/lib/useAlarms";
import { useNow } from "@/lib/useNow";
import { useRecorderState } from "@/lib/useRecorderState";
import { useTimer } from "@/lib/useTimer";
import { clockText } from "@/lib/worldClock";

/** The top of a page: its title, or the tabs of the hub it belongs to, and what can be done. */
export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  const hub = hubOf(useLocation().pathname);
  return (
    <div className="mb-5 flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      {hub ? <><h1 className="sr-only">{title}</h1><HubTabs /></> : <h1 className="text-[26px] font-semibold">{title}</h1>}
      {children && <div className="flex items-center gap-2">{children}</div>}
    </div>
  );
}

const LIVE: Record<string, () => ReactNode> = { "/alarms": AlarmBadge, "/timer": TimerBadge, "/reminders": ReminderBadge, "/record": RecordBadge };

/** The pages of a hub side by side, each with what is going on in it. */
export function HubTabs() {
  const hub = hubOf(useLocation().pathname);
  if (!hub) return null;
  return (
    <nav className="hub-tabs flex shrink-0 rounded-[14px] border border-line bg-panel p-1" aria-label={hub.label}>
      {hub.tabs.map((tab) => {
        const Badge = LIVE[tab.to];
        return (
          <NavLink key={tab.to} to={tab.to} className={({ isActive }) => `focus-ring inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-[10px] px-3.5 text-[14px] transition ${isActive ? "bg-white/[0.16] font-semibold text-ink shadow-[inset_0_1px_0_rgba(255,255,255,.18)]" : "text-muted hover:text-ink"}`}>
            {tab.label}{Badge && <Badge />}
          </NavLink>
        );
      })}
    </nav>
  );
}

const badge = "text-[12px] font-medium tabular-nums text-accent";

function AlarmBadge() {
  const { data } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const next = nextAlarm(useAlarms());
  const now = useNow();
  if (!next?.nextMs || next.nextMs - now > 86_400_000) return null;
  const { clock, half } = clockText(next.nextMs, "", data?.settings.timeFormat === "24h");
  return <span className={badge}>{clock} {half}</span>;
}

function TimerBadge() {
  const { state, remainingMs } = useTimer();
  if (!state || state.status === "idle") return null;
  return <span className={badge}>{state.status === "finished" ? "Done" : formatClock(remainingMs)}</span>;
}

function ReminderBadge() {
  const { data } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const on = data?.settings.intervalReminders.filter((reminder) => reminder.enabled).length ?? 0;
  return on ? <span className={badge} title={`${on} on`}>{on}</span> : null;
}

function RecordBadge() {
  const { status, elapsedMs } = useRecorderState();
  if (status !== "recording" && status !== "paused") return null;
  return <span className="inline-flex items-center gap-1.5 text-[12px] font-medium tabular-nums text-red-400"><span className={`h-2 w-2 rounded-full ${status === "recording" ? "rec-dot bg-red-500" : "bg-amber-400"}`} />{formatElapsed(elapsedMs)}</span>;
}
