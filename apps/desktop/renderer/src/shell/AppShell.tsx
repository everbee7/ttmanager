import { Link, Outlet, useLocation } from "react-router-dom";
import { Activity, AlarmClock, CalendarDays, CalendarRange, ListTodo, CheckSquare, Clapperboard, LayoutDashboard, Menu, Settings, Wrench, StickyNote, Search, Timer as TimerIcon, type LucideIcon, Sparkles } from "lucide-react";
import { motion } from "framer-motion";
import { useIsMutating, useQuery } from "@tanstack/react-query";
import { getSnapshot } from "@/lib/api";
import { useUiStore } from "@/store/uiStore";
import { useNavigate } from "react-router-dom";
import { useEffect, useState } from "react";
import { CommandPalette } from "@/components/CommandPalette";
import { Toaster } from "@/components/Toaster";
import { useTimer } from "@/lib/useTimer";
import { nextAlarm, useAlarms } from "@/lib/useAlarms";
import { HUBS, hubOf, lastTab, rememberTab } from "@/lib/hubs";
import { useNow } from "@/lib/useNow";
import { clockText } from "@/lib/worldClock";
import { formatClock } from "@/components/ui";
import { LockButton, LockScreen, useAppLock } from "@/components/AppLock";
import { BrandMark } from "@/components/Brand";
import { NetBar } from "@/components/NetBar";
import { UpdateButton } from "@/components/UpdateButton";
import { SkyStrip, TopClock, useSky } from "./Sky";
import { ResizeHandle, useStoredWidth } from "@/components/ResizeHandle";

const SIDEBAR = { width: 232, min: 190, max: 380 };

/** A page, or a hub of pages that opens on the tab it was left on. */
const nav: ({ label: string; icon: LucideIcon } & ({ to: string; hub?: undefined } | { hub: string; to?: undefined }))[] = [
  { to: "/", label: "Today", icon: LayoutDashboard },
  { to: "/plan", label: "Weekly plan", icon: ListTodo },
  { to: "/timeline", label: "Timeline", icon: CalendarRange },
  { to: "/tasks", label: "Tasks", icon: CheckSquare },
  { to: "/calendar", label: "Calendar", icon: CalendarDays },
  { to: "/notes", label: "Notes", icon: StickyNote },
  { hub: "clock", label: "Clock", icon: AlarmClock },
  { hub: "studio", label: "Studio", icon: Clapperboard },
  { hub: "ai", label: "AI", icon: Sparkles },
  { to: "/worklog", label: "Work log", icon: Activity },
  { hub: "tools", label: "Tools", icon: Wrench },
  { to: "/settings", label: "Settings", icon: Settings }
];

export function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const hub = hubOf(location.pathname);
  useEffect(() => rememberTab(location.pathname), [location.pathname]);
  const collapsed = useUiStore((state) => state.sidebarCollapsed);
  const [sidebarWidth, setSidebarWidth] = useStoredWidth("tt.sidebarWidth", SIDEBAR.width, SIDEBAR.min, SIDEBAR.max);
  const [sidebarDragging, setSidebarDragging] = useState(false);
  const setCollapsed = useUiStore((state) => state.setSidebarCollapsed);
  const commandPaletteOpen = useUiStore((state) => state.commandPaletteOpen);
  const setCommandPaletteOpen = useUiStore((state) => state.setCommandPaletteOpen);
  const { data } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot, refetchInterval: 30_000 });
  const zone = data?.settings.defaultTimezone;
  const { sky, now } = useSky(zone);
  const activeMutations = useIsMutating();
  const [showActivity, setShowActivity] = useState(false);
  const lock = useAppLock();
  const locked = !lock || lock.locked;
  const loadingLabel = !data ? "Loading" : activeMutations > 0 ? "Saving" : "";
  useEffect(() => {
    if (!loadingLabel) {
      setShowActivity(false);
      return;
    }
    const timer = window.setTimeout(() => setShowActivity(true), 180);
    return () => window.clearTimeout(timer);
  }, [loadingLabel]);
  useEffect(() => {
    const unsubscribeNavigate = window.tt?.onNavigate?.((path) => navigate(path)) ?? (() => undefined);
    const onKeyDown = (event: KeyboardEvent) => {
      if (locked) return;
      if (event.ctrlKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandPaletteOpen(true);
      }
      if (event.ctrlKey && event.key === "1") navigate("/");
      if (event.ctrlKey && event.key === "2") navigate("/timeline");
      if (event.ctrlKey && event.key === "3") navigate("/tasks");
      if (event.key === "Escape") setCommandPaletteOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      unsubscribeNavigate();
    };
  }, [navigate, setCommandPaletteOpen, locked]);
  useEffect(() => { if (locked) setCommandPaletteOpen(false); }, [locked, setCommandPaletteOpen]);
  // Locked: nothing of the app is on the page, only the lock.
  if (!lock) return <div className="sky h-full" />;
  if (lock.locked) return <LockScreen state={lock} />;
  return (
    <div className="sky flex h-full overflow-hidden text-ink">
      <motion.aside animate={{ width: collapsed ? 72 : sidebarWidth }} transition={{ duration: sidebarDragging ? 0 : 0.16 }} className="relative flex shrink-0 flex-col border-r border-line glass-bar px-3 py-3">
        {!collapsed && <ResizeHandle label="Sidebar width" width={sidebarWidth} min={SIDEBAR.min} max={SIDEBAR.max} reset={SIDEBAR.width} onChange={setSidebarWidth} onDragging={setSidebarDragging} className="absolute -right-[5px] bottom-0 top-0" />}
        <div className={`mb-4 flex shrink-0 items-center ${collapsed ? "justify-center" : "justify-between"}`}>
          {!collapsed && (
            <div className="flex min-w-0 items-center gap-2">
              <img src="logo.svg" alt="" className="h-8 w-8 shrink-0" />
              <div className="truncate text-[15px] font-semibold tracking-normal">TT Manager</div>
            </div>
          )}
          <button className="focus-ring rounded-[10px] p-2 hover:bg-surface" onClick={() => setCollapsed(!collapsed)} aria-label="Toggle sidebar">
            <Menu size={18} />
          </button>
        </div>
        <nav className="thin-scroll -mx-1.5 min-h-0 flex-1 space-y-1 overflow-y-auto overflow-x-hidden px-1.5 py-1 [@media(max-height:830px)]:space-y-0.5">
          {nav.filter((item) => item.to !== "/plan" || data?.settings.showWeeklyPlan).map((item) => {
            const target = item.to ?? lastTab(HUBS.find((one) => one.id === item.hub)!);
            const isActive = item.hub ? hub?.id === item.hub : location.pathname === item.to;
            return (
            <Link key={item.label} to={target} aria-current={isActive ? "page" : undefined} title={collapsed ? item.label : undefined} className={`focus-ring flex items-center gap-3 rounded-[12px] py-2.5 text-[14px] transition [@media(max-height:830px)]:py-[6px] ${collapsed ? "justify-center px-0" : "px-3"} ${isActive ? "bg-accent text-white shadow-sm shadow-orange-950/40" : "text-muted hover:bg-surface hover:text-ink"}`}>
              <item.icon size={18} className="shrink-0" />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </Link>
            );
          })}
        </nav>
      </motion.aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="relative flex h-14 items-center justify-between border-b border-line glass-bar px-5">
          <button className="focus-ring flex shrink-0 items-center gap-2 rounded-[12px] border border-line bg-surface px-3 py-2 text-left text-muted hover:border-accent hover:text-ink" onClick={() => setCommandPaletteOpen(true)}>
            <Search size={16} />
            <span className="w-72 text-[13px]">Search tasks, periods, tags, and notes</span>
            <kbd className="rounded border border-line px-1.5 py-0.5 text-[11px]">Ctrl K</kbd>
          </button>
          <SkyStrip sky={sky} now={now} />
          <div className="flex shrink-0 items-center gap-3">
            {zone && <TopClock now={now} zone={zone} hours24={data?.settings.timeFormat === "24h"} />}
            <UpdateButton />
            <NetBar />
            <LockButton state={lock} />
          </div>
          {showActivity && loadingLabel && <div className="progress-line anim-fade" role="progressbar" aria-label={loadingLabel} />}
        </header>
        <main className="min-h-0 flex-1 overflow-hidden">
          {/* Changing tabs within a hub keeps its place on screen. */}
          <div key={hub?.id ?? location.pathname} className="anim-page h-full">
            <Outlet />
          </div>
        </main>
        <footer className="flex h-8 items-center justify-between border-t border-line glass-bar px-5 text-[12px] text-muted">
          <span className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5">{showActivity && loadingLabel ? <><BrandMark size={13} moving /> {loadingLabel}</> : "Scheduler active"}</span>
            <FooterTimer onOpen={() => navigate("/timer")} />
            <FooterAlarm hours24={data?.settings.timeFormat === "24h"} onOpen={() => navigate("/alarms")} />
          </span>
          <span>{data ? `${data.tasks.filter((t) => t.status !== "completed").length} open tasks` : "Connecting to local service"}</span>
        </footer>
      </div>
      <CommandPalette open={commandPaletteOpen} onOpenChange={setCommandPaletteOpen} weeklyPlan={Boolean(data?.settings.showWeeklyPlan)} />
      <Toaster />
    </div>
  );
}

/** The next alarm, when it rings within a day. */
function FooterAlarm({ hours24, onOpen }: { hours24: boolean; onOpen: () => void }) {
  const next = nextAlarm(useAlarms());
  const now = useNow();
  if (!next?.nextMs || next.nextMs - now > 86_400_000) return null;
  const { clock, half } = clockText(next.nextMs, "", hours24);
  return (
    <button className="focus-ring inline-flex items-center gap-1.5 rounded-[6px] px-1.5 tabular-nums hover:text-ink" onClick={onOpen} title={next.label || "Next alarm"}>
      <AlarmClock size={12} /> {clock} {half}
    </button>
  );
}

function FooterTimer({ onOpen }: { onOpen: () => void }) {
  const { state, remainingMs } = useTimer();
  if (!state || state.status === "idle") return null;
  const text = state.status === "finished" ? "Timer done" : `${state.status === "paused" ? "Paused " : ""}${formatClock(remainingMs)}`;
  return (
    <button className={`focus-ring inline-flex items-center gap-1.5 rounded-[6px] px-1.5 tabular-nums hover:text-ink ${state.status === "finished" ? "text-current" : "text-accent"}`} onClick={onOpen} title={state.label || "Timer"}>
      <TimerIcon size={12} /> {text}
    </button>
  );
}
