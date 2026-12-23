import * as Dialog from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import { ChevronDown, ChevronUp, Globe, LoaderCircle, Monitor, Play, Square, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ALARM_SOUNDS, nextRing, untilText, wallClock, type Alarm, type AlarmSound } from "../../../electron/src/alarmTime";
import { DateField } from "@/components/DateTimeFields";
import { PlaceSearch } from "@/components/PlaceSearch";
import { Choices, Kbd, Switch } from "@/components/ui";
import { playAlarm, SOUND_NAMES } from "@/lib/alarmSound";
import { useNow } from "@/lib/useNow";
import { clockText, dayName, placeOfZone, shortZone } from "@/lib/worldClock";

export type AlarmDraft = Pick<Alarm, "time" | "label" | "days" | "date" | "zone" | "sound" | "volume" | "gradual" | "snoozeMinutes"> & { id?: string };

export const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const REPEATS = { once: [], daily: [0, 1, 2, 3, 4, 5, 6], weekdays: [1, 2, 3, 4, 5], weekends: [0, 6] } as const;
type Repeat = keyof typeof REPEATS;
const repeatOf = (days: number[]) => (Object.keys(REPEATS) as Repeat[]).find((name) => REPEATS[name].join() === [...days].sort().join());

type Props = {
  /** What to edit; null keeps the editor closed. */
  draft: AlarmDraft | null;
  hours24: boolean;
  saving: boolean;
  error: string;
  onSave: (draft: AlarmDraft) => void;
  onClose: () => void;
};

/** The dialog that makes or changes an alarm. Enter saves, Esc cancels. */
export function AlarmEditor({ draft, ...rest }: Props) {
  // Still filled while it fades out.
  const last = useRef<AlarmDraft | null>(null);
  if (draft) last.current = draft;
  const dirty = useRef(false);
  return (
    <Dialog.Root open={Boolean(draft)} onOpenChange={(open) => { if (!open) rest.onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="anim-dialog fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100vh-32px)] w-[480px] max-w-[calc(100vw-40px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[18px] border border-line bg-panel shadow-[0_24px_60px_rgba(0,0,0,.45)]"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.querySelector<HTMLInputElement>("[data-hours]")?.focus();
          }}
          // A stray click outside does not throw changes away.
          onInteractOutside={(event) => { if (dirty.current) event.preventDefault(); }}
        >
          {last.current && <Form key={last.current.id ?? "new"} start={last.current} dirtyRef={dirty} {...rest} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Form({ start, dirtyRef, hours24, saving, error, onSave, onClose }: Omit<Props, "draft"> & { start: AlarmDraft; dirtyRef: { current: boolean } }) {
  const [draft, setDraft] = useState(start);
  useNow(5000);
  const now = Date.now();
  const [playing, setPlaying] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);
  const change = (patch: Partial<AlarmDraft>) => setDraft((current) => ({ ...current, ...patch }));
  dirtyRef.current = JSON.stringify(draft) !== JSON.stringify(start);

  const next = nextRing({ ...draft, skipDate: "" }, now);
  const today = wallClock(now, "").date;
  const zoneToday = wallClock(now, draft.zone).date;
  const nextText = next === null ? "That time has passed" : `Rings ${untilText(next - now)}`;
  const nextDay = next === null ? "" : dayName(wallClock(next, "").date, today);
  const here = next === null ? null : clockText(next, "", hours24);

  function hush() {
    stopRef.current?.();
    stopRef.current = null;
    setPlaying(false);
  }
  function preview(sound: AlarmSound, volume: number) {
    hush();
    stopRef.current = playAlarm(sound, volume, { rounds: 2 });
    setPlaying(true);
  }
  useEffect(() => () => stopRef.current?.(), []);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(hush, 5200);
    return () => window.clearTimeout(timer);
  }, [playing, draft.sound]);

  function toggleDay(day: number) {
    const days = draft.days.includes(day) ? draft.days.filter((one) => one !== day) : [...draft.days, day].sort();
    change({ days, date: "" });
  }

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (next !== null && !saving) onSave(draft);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        if (event.repeat) return event.preventDefault();
        // After a click on one of the choices Enter still saves; the space bar presses the choice.
        const target = event.target as HTMLElement;
        if (!target.matches("[aria-pressed], [role=switch]")) return;
        event.preventDefault();
        event.currentTarget.requestSubmit();
      }}
    >
      <div className="flex items-center justify-between px-5 pb-1 pt-4">
        <Dialog.Title className="text-[16px] font-semibold">{start.id ? "Edit alarm" : "New alarm"}</Dialog.Title>
        <button type="button" className="focus-ring rounded-[9px] p-1.5 text-muted transition hover:bg-surface hover:text-ink" onClick={onClose} aria-label="Close"><X size={16} /></button>
      </div>

      <div className="thin-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-4">
        <div className="rounded-[14px] bg-surface px-4 pb-3 pt-2 text-center">
          <TimeDial value={draft.time} hours24={hours24} onChange={(time) => change({ time })} />
          <div className={`mt-1 text-[13px] tabular-nums ${next === null ? "text-urgent" : "text-muted"}`} aria-live="polite">
            <span className={next === null ? "" : "font-medium text-accent"}>{nextText}</span>
            {nextDay && <> · {nextDay}</>}
            {draft.zone && here && <> · {here.clock} {here.half} here</>}
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="flex"><Choices label="Repeat" value={repeatOf(draft.days)} onChange={(repeat) => change({ days: [...REPEATS[repeat]], date: "" })} options={[{ value: "once", label: "Once" }, { value: "daily", label: "Every day" }, { value: "weekdays", label: "Weekdays" }, { value: "weekends", label: "Weekends" }]} /></div>
          <div className="flex items-center gap-1.5" role="group" aria-label="Days">
            {DAY_LETTERS.map((letter, day) => {
              const on = draft.days.includes(day);
              return <button key={day} type="button" className={`focus-ring h-9 flex-1 rounded-full border text-[13px] font-medium transition ${on ? "border-accent bg-accent/20 text-accent" : "border-line text-muted hover:border-muted hover:text-ink"}`} aria-label={DAY_NAMES[day]} aria-pressed={on} title={DAY_NAMES[day]} onClick={() => toggleDay(day)}>{letter}</button>;
            })}
          </div>
          {!draft.days.length && <DateField label="Date" placeholder={next === null ? "Pick a date" : dayName(wallClock(next, draft.zone).date, zoneToday)} clearable min={zoneToday} value={draft.date} onChange={(date) => change({ date })} />}
        </div>

        <input className="input" value={draft.label} maxLength={120} placeholder="Label" aria-label="Label" onChange={(event) => change({ label: event.target.value })} />

        <div className="space-y-3 rounded-[14px] border border-line p-3">
          <div className="flex items-center gap-2">
            <div className="flex min-w-0 flex-1 flex-wrap gap-1.5" role="group" aria-label="Sound">
              {ALARM_SOUNDS.map((sound) => (
                <button key={sound} type="button" className={`focus-ring rounded-full border px-2.5 py-1 text-[12px] transition ${draft.sound === sound ? "border-accent bg-accent/15 font-semibold text-accent" : "border-line text-muted hover:border-muted hover:text-ink"}`} aria-pressed={draft.sound === sound} onClick={() => { change({ sound }); preview(sound, draft.volume); }}>{SOUND_NAMES[sound]}</button>
              ))}
            </div>
            <button type="button" className="focus-ring grid h-8 w-8 shrink-0 place-items-center rounded-full border border-line text-muted transition hover:bg-surface hover:text-ink" onClick={() => (playing ? hush() : preview(draft.sound, draft.volume))} aria-label={playing ? "Stop the sound" : "Play the sound"} title={playing ? "Stop" : "Play"}>{playing ? <Square size={12} fill="currentColor" /> : <Play size={13} fill="currentColor" />}</button>
          </div>
          <Row label="Volume">
            <input type="range" className="w-[170px] accent-[hsl(var(--accent))]" min={5} max={100} step={5} value={draft.volume} aria-label="Volume" onChange={(event) => change({ volume: Number(event.target.value) })} onPointerUp={(event) => preview(draft.sound, Number(event.currentTarget.value))} />
            <span className="w-9 text-right text-[12px] tabular-nums text-muted">{draft.volume}%</span>
          </Row>
          <Row label="Start quietly"><Switch label="Start quietly" checked={draft.gradual} onChange={(gradual) => change({ gradual })} /></Row>
          <Row label="Snooze">
            <Choices label="Snooze" value={draft.snoozeMinutes} onChange={(snoozeMinutes) => change({ snoozeMinutes })} options={[{ value: 0, label: "Off" }, ...[5, 10, 15, 30].map((value) => ({ value, label: value }))]} />
            <span className="w-6 text-[12px] text-muted">min</span>
          </Row>
          <Row label="Time zone"><ZoneField zone={draft.zone} hours24={hours24} onChange={(zone) => change({ zone, date: "" })} /></Row>
        </div>
      </div>

      <div className="flex items-center gap-2 border-t border-line px-5 py-3.5">
        <span className="min-w-0 flex-1 text-[13px] text-urgent" role={error ? "alert" : undefined}>{error}</span>
        <button type="button" className="focus-ring inline-flex items-center gap-2 rounded-[10px] px-3.5 py-2 text-[13px] text-muted transition hover:bg-surface hover:text-ink" onClick={onClose}>Cancel <Kbd>Esc</Kbd></button>
        <button type="submit" className="focus-ring inline-flex min-w-[96px] items-center justify-center gap-2 rounded-[10px] bg-accent px-3.5 py-2 text-[13px] font-semibold text-surface transition hover:brightness-110 disabled:opacity-50" disabled={next === null || saving}>{saving ? <LoaderCircle size={15} className="anim-spin" /> : <>Save <Kbd dark>Enter</Kbd></>}</button>
      </div>
    </form>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex min-h-8 items-center justify-between gap-3 text-[13px]"><span className="text-muted">{label}</span><div className="flex items-center gap-2">{children}</div></div>;
}

/** The zone an alarm keeps to. Empty: the one of this computer. */
function ZoneField({ zone, hours24, onChange }: { zone: string; hours24: boolean; onChange: (zone: string) => void }) {
  const [open, setOpen] = useState(false);
  const pick = (next: string) => { onChange(next); setOpen(false); };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" className="focus-ring inline-flex max-w-[260px] items-center gap-2 rounded-[10px] border border-line bg-surface px-3 py-1.5 transition hover:border-muted">
          {zone ? <Globe size={14} className="shrink-0 text-accent" /> : <Monitor size={14} className="shrink-0 text-muted" />}
          <span className="truncate">{zone ? `${placeOfZone(zone)} (${shortZone(zone, Date.now())})` : "This computer"}</span>
          <ChevronDown size={14} className="shrink-0 text-muted" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="end" sideOffset={6} collisionPadding={12} className="anim-popover z-[80] w-[340px] rounded-[14px] border border-line bg-panel p-2 shadow-[0_18px_44px_rgba(0,0,0,.5)] outline-none">
          <PlaceSearch inline autoFocus label="Time zone" placeholder="City or time zone" hours24={hours24} onPick={(place) => pick(place.zone)} />
          <button type="button" className={`focus-ring mt-1.5 flex w-full items-center gap-3 rounded-[9px] px-2.5 py-2 text-left text-[13px] hover:bg-surface ${zone ? "" : "text-accent"}`} onClick={() => pick("")}><Monitor size={15} /> This computer</button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const pad = (value: number) => String(value).padStart(2, "0");

/** A big clock whose hours and minutes are typed, scrolled, or moved with the arrows. */
function TimeDial({ value, hours24, onChange }: { value: string; hours24: boolean; onChange: (value: string) => void }) {
  const [hour, minute] = value.split(":").map(Number);
  const minuteRef = useRef<HTMLInputElement>(null);
  // A digit typed into the hours that belongs to the minutes: "130" is half past one.
  const [carry, setCarry] = useState<{ digit: string } | null>(null);
  const afternoon = hour >= 12;
  const set = (nextHour: number, nextMinute: number) => onChange(`${pad((nextHour + 24) % 24)}:${pad((nextMinute + 60) % 60)}`);
  return (
    <div className="flex items-center justify-center gap-1">
      <Digits data-hours label="Hours" shown={hours24 ? pad(hour) : String(hour % 12 || 12)} least={hours24 ? 0 : 1} most={hours24 ? 23 : 12} onStep={(step) => set(hour + step, minute)} onType={(typed) => set(hours24 ? typed : (typed % 12) + (afternoon ? 12 : 0), minute)} onDone={(digit) => { minuteRef.current?.focus(); if (digit) setCarry({ digit }); }} onHalf={hours24 ? undefined : (half) => set((hour % 12) + (half === "p" ? 12 : 0), minute)} />
      <span className="pb-1 text-[52px] font-semibold leading-none text-muted" aria-hidden="true">:</span>
      <Digits inputRef={minuteRef} carry={carry} label="Minutes" shown={pad(minute)} least={0} most={59} onStep={(step) => set(hour + (minute + step > 59 ? 1 : minute + step < 0 ? -1 : 0), minute + step)} onType={(typed) => set(hour, typed)} onHalf={hours24 ? undefined : (half) => set((hour % 12) + (half === "p" ? 12 : 0), minute)} />
      {!hours24 && (
        <div className="ml-3 flex flex-col gap-1" role="group" aria-label="Half of the day">
          {["AM", "PM"].map((half) => {
            const on = (half === "PM") === afternoon;
            return <button key={half} type="button" className={`focus-ring rounded-[9px] px-3 py-1.5 text-[13px] font-semibold transition ${on ? "bg-accent text-surface" : "text-muted hover:bg-panel hover:text-ink"}`} aria-pressed={on} onClick={() => set((hour % 12) + (half === "PM" ? 12 : 0), minute)}>{half}</button>;
          })}
        </div>
      )}
    </div>
  );
}

type DigitsProps = {
  label: string;
  shown: string;
  least: number;
  most: number;
  onStep: (step: 1 | -1) => void;
  onType: (value: number) => void;
  /** Nothing more can be typed here; a digit that did not fit goes on in the next field. */
  onDone?: (digit?: string) => void;
  carry?: { digit: string } | null;
  onHalf?: (half: "a" | "p") => void;
  inputRef?: React.Ref<HTMLInputElement>;
  "data-hours"?: boolean;
};

function Digits({ label, shown, least, most, onStep, onType, onDone, onHalf, inputRef, carry, ...rest }: DigitsProps) {
  // What is being typed; null while it shows its value.
  const [text, setText] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const stepRef = useRef(onStep);
  stepRef.current = onStep;
  useEffect(() => {
    const box = boxRef.current;
    // React's own wheel handler cannot keep the dialog from scrolling along.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      setText(null);
      stepRef.current(event.deltaY < 0 ? 1 : -1);
    };
    box?.addEventListener("wheel", onWheel, { passive: false });
    return () => box?.removeEventListener("wheel", onWheel);
  }, []);

  // Before the next key is read, however fast it comes.
  useLayoutEffect(() => {
    if (!carry) return;
    setText(carry.digit);
    onType(Number(carry.digit));
  }, [carry]);

  function type(raw: string) {
    let digits = raw.replace(/\D/g, "").slice(-2);
    if (digits.length === 2 && Number(digits) > most) {
      if (onDone && text !== null) {
        setText(null);
        return onDone(digits[1]);
      }
      digits = digits[1];
    }
    setText(digits);
    const number = Number(digits);
    // "0" may still become "07".
    if (!digits || number < least) return;
    onType(number);
    if (onDone && (digits.length === 2 || number * 10 > most)) { setText(null); onDone(); }
  }

  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      setText(null);
      onStep(event.key === "ArrowUp" ? 1 : -1);
    } else if (/^\d$/.test(event.key)) {
      // Taken here and not from the field, which says nothing when a digit is typed over the same one.
      event.preventDefault();
      type((text ?? "") + event.key);
    } else if (event.key === "Backspace") {
      event.preventDefault();
      setText((text ?? shown).slice(0, -1));
    } else if (event.key === ":" && onDone) {
      event.preventDefault();
      setText(null);
      onDone();
    } else if (onHalf && /^[ap]$/i.test(event.key) && !event.ctrlKey) {
      event.preventDefault();
      onHalf(event.key.toLowerCase() as "a" | "p");
    }
  }

  const arrow = "focus-ring grid h-6 w-full place-items-center rounded-[8px] text-muted opacity-60 transition hover:bg-panel hover:text-ink hover:opacity-100";
  return (
    <div ref={boxRef} className="w-[88px]">
      <button type="button" className={arrow} tabIndex={-1} onClick={() => onStep(1)} aria-label={`${label} up`}><ChevronUp size={16} /></button>
      <input
        {...rest}
        ref={inputRef}
        className="w-full rounded-[12px] bg-transparent py-1 text-center text-[56px] font-semibold leading-none tabular-nums outline-none transition selection:bg-accent/30 hover:bg-panel focus:bg-panel focus:text-accent"
        value={text ?? shown}
        inputMode="numeric"
        aria-label={label}
        autoComplete="off"
        onFocus={(event) => event.currentTarget.select()}
        onClick={(event) => event.currentTarget.select()}
        onBlur={() => setText(null)}
        onChange={(event) => type(event.target.value)}
        onKeyDown={onKey}
      />
      <button type="button" className={arrow} tabIndex={-1} onClick={() => onStep(-1)} aria-label={`${label} down`}><ChevronDown size={16} /></button>
    </div>
  );
}
