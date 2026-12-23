import * as Popover from "@radix-ui/react-popover";
import { useQuery } from "@tanstack/react-query";
import { AlarmClock, AlarmClockOff, BellOff, Copy, Globe, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { isZone, untilText, wallClock, type Alarm, type AlarmView } from "../../../electron/src/alarmTime";
import { AlarmEditor, DAY_LETTERS, DAY_NAMES, type AlarmDraft } from "@/components/AlarmEditor";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { DesktopOnlyNotice, PageHeader, Switch } from "@/components/ui";
import { getSnapshot } from "@/lib/api";
import { messageOf, toast } from "@/lib/toast";
import { nextAlarm, useAlarms } from "@/lib/useAlarms";
import { useNow } from "@/lib/useNow";
import { clockText, dayName, localZone, placeOfZone, shortZone } from "@/lib/worldClock";

const LAST_KEY = "ttmanager.alarm.last";
type Taste = Pick<Alarm, "sound" | "volume" | "gradual" | "snoozeMinutes">;

/** A new alarm starts with the sound of the one saved last. */
function lastTaste(): Taste {
  const usual: Taste = { sound: "chime", volume: 70, gradual: true, snoozeMinutes: 10 };
  try {
    return { ...usual, ...(JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}") as Partial<Taste>) };
  } catch {
    return usual;
  }
}

const draftOf = ({ id, time, label, days, date, zone, sound, volume, gradual, snoozeMinutes }: AlarmView): AlarmDraft => ({ id, time, label, days, date, zone, sound, volume, gradual, snoozeMinutes });

export function AlarmsPage() {
  const bridge = window.tt?.alarms;
  const alarms = useAlarms();
  useNow(5000);
  const now = Date.now();
  const { data } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const hours24 = data?.settings.timeFormat === "24h";
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState<AlarmDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [pendingDelete, setPendingDelete] = useState<AlarmView | null>(null);

  function edit(next: AlarmDraft) {
    setError("");
    setDraft(next);
  }
  function add(over: Partial<AlarmDraft> = {}) {
    edit({ time: "07:00", label: "", days: [], date: "", zone: "", ...lastTaste(), ...over });
  }

  // Opened from the command palette, or from the world clock with a time in a zone.
  useEffect(() => {
    if (!params.has("add") && !params.has("time")) return;
    const time = params.get("time") ?? "";
    const zone = params.get("zone") ?? "";
    add({
      ...(/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? { time } : {}),
      date: params.get("date") ?? "",
      zone: zone && zone !== localZone() && isZone(zone) ? zone : ""
    });
    setParams({}, { replace: true });
  }, [params, setParams]);

  async function act(work: Promise<unknown> | undefined) {
    try {
      await work;
      return true;
    } catch (failure) {
      toast(messageOf(failure), "error");
      return false;
    }
  }

  async function save(next: AlarmDraft) {
    setSaving(true);
    setError("");
    try {
      const list = await bridge?.save({ ...next, enabled: true });
      const { sound, volume, gradual, snoozeMinutes } = next;
      localStorage.setItem(LAST_KEY, JSON.stringify({ sound, volume, gradual, snoozeMinutes }));
      setDraft(null);
      const saved = next.id ? list?.find((alarm) => alarm.id === next.id) : list?.[list.length - 1];
      toast(saved?.nextMs ? `Rings ${untilText(saved.nextMs - Date.now())}` : "Saved");
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setSaving(false);
    }
  }

  const sorted = [...(alarms ?? [])].sort((a, b) => a.time.localeCompare(b.time) || a.label.localeCompare(b.label));
  const next = nextAlarm(alarms);
  return (
    <div className="scroll-smooth-ui h-full overflow-auto p-6">
      <PageHeader title="Alarms">
        {bridge && <button type="button" className="focus-ring inline-flex items-center gap-1.5 rounded-[10px] bg-accent px-3 py-2 font-semibold text-surface hover:brightness-110" onClick={() => add()}><Plus size={16} /> Add alarm</button>}
      </PageHeader>
      {!bridge && <DesktopOnlyNotice />}

      {next?.nextMs && (
        <button type="button" className="anim-fade focus-ring mb-5 flex w-full items-center gap-5 rounded-[18px] border border-accent/35 bg-gradient-to-r from-accent/20 via-accent/5 to-transparent p-5 text-left transition hover:border-accent/70" onClick={() => edit(draftOf(next))}>
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-accent text-surface"><AlarmClock size={27} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[26px] font-semibold leading-tight tabular-nums">{untilText(next.nextMs - now)}</span>
            <span className="block truncate text-[14px] text-muted">{[dayName(wallClock(next.nextMs, "").date, wallClock(now, "").date), Object.values(clockText(next.nextMs, "", hours24)).filter(Boolean).join(" "), next.label].filter(Boolean).join(" · ")}</span>
          </span>
        </button>
      )}

      {bridge && alarms && !alarms.length && (
        <div className="anim-fade flex flex-col items-center gap-4 rounded-[18px] border border-dashed border-line py-20">
          <AlarmClockOff size={40} className="text-muted" />
          <div className="text-[15px] text-muted">No alarms</div>
          <button type="button" className="focus-ring inline-flex items-center gap-1.5 rounded-[10px] bg-accent px-4 py-2 font-semibold text-surface hover:brightness-110" onClick={() => add()}><Plus size={16} /> Add alarm</button>
        </div>
      )}

      <div className="grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-3">
        {sorted.map((alarm) => (
          <AlarmCard
            key={alarm.id}
            alarm={alarm}
            now={now}
            hours24={hours24}
            onEdit={() => edit(draftOf(alarm))}
            onEnable={(enabled) => void act(bridge?.enable(alarm.id, enabled))}
            onSkip={(skip) => void act(bridge?.skip(alarm.id, skip))}
            onCopy={() => edit({ ...draftOf(alarm), id: undefined })}
            onDelete={() => setPendingDelete(alarm)}
          />
        ))}
      </div>

      <AlarmEditor draft={draft} hours24={hours24} saving={saving} error={error} onSave={(value) => void save(value)} onClose={() => setDraft(null)} />
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete this alarm?"
        detail={pendingDelete ? [timeText(pendingDelete.time, hours24), pendingDelete.label].filter(Boolean).join(" · ") : undefined}
        choices={[{ label: "Delete", tone: "danger", onPick: () => { if (pendingDelete) void act(bridge?.remove(pendingDelete.id)); setPendingDelete(null); } }]}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}

const atNoZone = (time: string) => Date.parse(`2026-01-01T${time}:00Z`);
const timeText = (time: string, hours24: boolean) => Object.values(clockText(atNoZone(time), "UTC", hours24)).filter(Boolean).join(" ");

type CardProps = { alarm: AlarmView; now: number; hours24: boolean; onEdit: () => void; onEnable: (enabled: boolean) => void; onSkip: (skip: boolean) => void; onCopy: () => void; onDelete: () => void };

function AlarmCard({ alarm, now, hours24, onEdit, onEnable, onSkip, onCopy, onDelete }: CardProps) {
  const { clock, half } = clockText(atNoZone(alarm.time), "UTC", hours24);
  const live = alarm.nextMs !== null;
  const today = wallClock(now, "").date;
  const here = alarm.nextMs === null ? null : clockText(alarm.nextMs, "", hours24);
  const state = !live ? "Off"
    : alarm.snoozeUntilMs ? `Snoozed · ${untilText(alarm.nextMs! - now)}`
    : untilText(alarm.nextMs! - now);
  return (
    <div className={`group relative rounded-[16px] border bg-panel p-4 shadow-panel transition hover:border-accent/50 ${live ? "border-line" : "border-line/70"}`}>
      <button type="button" className="focus-ring absolute inset-0 rounded-[16px]" onClick={onEdit} aria-label={`Edit the alarm at ${clock} ${half}`} />
      <div className="pointer-events-none relative">
        <div className="flex items-start justify-between gap-3">
          <div className={`text-[42px] font-semibold leading-none tabular-nums transition ${live ? "" : "text-muted/70"}`}>{clock}<span className="ml-1.5 text-[17px] font-medium text-muted">{half}</span></div>
          <span className="pointer-events-auto mt-1.5"><Switch label={alarm.enabled ? "Turn off" : "Turn on"} checked={live} onChange={onEnable} /></span>
        </div>
        <div className={`mt-2 h-5 truncate text-[14px] font-medium ${live ? "" : "text-muted"}`}>{alarm.label}</div>
        <div className="mt-2.5 flex h-6 items-center gap-1">
          {alarm.days.length ? DAY_LETTERS.map((letter, day) => {
            const on = alarm.days.includes(day);
            return <span key={day} className={`grid h-6 w-6 place-items-center rounded-full text-[11px] font-semibold ${on ? (live ? "bg-accent/20 text-accent" : "bg-line/60 text-muted") : "text-muted/45"}`} title={on ? DAY_NAMES[day] : undefined}>{letter}</span>;
          }) : <span className="text-[13px] text-muted">{live ? dayName(wallClock(alarm.nextMs!, "").date, today) : "Once"}</span>}
        </div>
        <div className="mt-3 flex items-center gap-2 border-t border-line pt-2.5 text-[12px] text-muted">
          <span className={`tabular-nums ${live ? "text-ink" : ""}`}>{state}</span>
          {live && alarm.skipDate && <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5"><BellOff size={11} /> {dayName(alarm.skipDate, wallClock(now, alarm.zone).date)} skipped</span>}
          {alarm.zone && <span className="inline-flex min-w-0 items-center gap-1"><Globe size={12} className="shrink-0" /><span className="truncate">{placeOfZone(alarm.zone)} {shortZone(alarm.zone, now)}{here ? ` · ${here.clock} ${here.half} here` : ""}</span></span>}
          <span className="flex-1" />
          <CardMenu alarm={alarm} live={live} onEdit={onEdit} onSkip={onSkip} onCopy={onCopy} onDelete={onDelete} />
        </div>
      </div>
    </div>
  );
}

const item = "focus-ring flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[13px] hover:bg-surface";

function CardMenu({ alarm, live, onEdit, onSkip, onCopy, onDelete }: { alarm: AlarmView; live: boolean } & Pick<CardProps, "onEdit" | "onSkip" | "onCopy" | "onDelete">) {
  const [open, setOpen] = useState(false);
  const run = (action: () => void) => () => { setOpen(false); action(); };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" className="focus-ring pointer-events-auto grid h-7 w-7 shrink-0 place-items-center rounded-[8px] hover:bg-surface hover:text-ink" aria-label="More" title="More"><MoreHorizontal size={16} /></button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className="anim-popover z-50 w-[200px] rounded-[12px] border border-line bg-panel p-1.5 shadow-panel">
          <button type="button" className={item} onClick={run(onEdit)}><Pencil size={14} /> Edit</button>
          {live && alarm.days.length > 0 && <button type="button" className={item} onClick={run(() => onSkip(!alarm.skipDate))}><BellOff size={14} /> {alarm.skipDate ? "Undo skip" : "Skip next"}</button>}
          <button type="button" className={item} onClick={run(onCopy)}><Copy size={14} /> Duplicate</button>
          <div className="my-1 border-t border-line" />
          <button type="button" className={`${item} text-urgent hover:bg-urgent/10`} onClick={run(onDelete)}><Trash2 size={14} /> Delete</button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
