import * as Popover from "@radix-ui/react-popover";
import { addDays, addMonths, format, startOfMonth } from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Minus, Plus, X } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { durationLabel } from "@/lib/timeline";
import { dateOfKey, minutesOf, monthGrid, parseTimeText, timeLabel, timeOfMinutes, timeOptions } from "@/lib/pickers";

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
const POPOVER = "anim-popover z-[80] rounded-[14px] border border-line bg-panel shadow-[0_18px_44px_rgba(0,0,0,.5)] outline-none";

type CalendarProps = {
  /** yyyy-MM-dd, or "" for no date. */
  value: string;
  onChange: (value: string) => void;
  /** Days before this one cannot be picked. */
  min?: string;
  clearable?: boolean;
  align?: "start" | "center" | "end";
  /** The button that opens the calendar. */
  children: ReactNode;
};

/** A month calendar in a popover, opened by whatever is passed as children. */
export function CalendarPopover({ value, onChange, min, clearable, align = "start", children }: CalendarProps) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => startOfMonth(dateOfKey(value) ?? new Date()));
  const gridRef = useRef<HTMLDivElement>(null);
  const todayKey = format(new Date(), "yyyy-MM-dd");
  const days = useMemo(() => monthGrid(month), [month]);
  const monthKey = format(month, "yyyy-MM");

  function show(next: boolean) {
    // Each time it opens it starts on the month of the chosen date.
    if (next) setMonth(startOfMonth(dateOfKey(value) ?? dateOfKey(min ?? "") ?? new Date()));
    setOpen(next);
  }

  function pick(key: string) {
    onChange(key);
    setOpen(false);
  }

  function focusDay(key: string) {
    const date = dateOfKey(key);
    if (!date) return;
    if (format(date, "yyyy-MM") !== monthKey) setMonth(startOfMonth(date));
    requestAnimationFrame(() => gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${key}"]`)?.focus());
  }

  function onGridKey(event: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    const current = dateOfKey((document.activeElement as HTMLElement | null)?.dataset.day ?? "");
    if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      const moved = addMonths(current ?? month, event.key === "PageUp" ? -1 : 1);
      return current ? focusDay(format(moved, "yyyy-MM-dd")) : setMonth(startOfMonth(moved));
    }
    if (!step || !current) return;
    event.preventDefault();
    focusDay(format(addDays(current, step), "yyyy-MM-dd"));
  }

  return (
    <Popover.Root open={open} onOpenChange={show}>
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align={align}
          sideOffset={6}
          collisionPadding={12}
          className={`${POPOVER} w-[272px] p-3`}
          onOpenAutoFocus={(event) => {
            // Start on the chosen day (or today) so the arrow keys work at once.
            event.preventDefault();
            const start = gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${value}"]`) ?? gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${todayKey}"]`) ?? gridRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)");
            start?.focus();
          }}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <button type="button" className="focus-ring rounded-[8px] p-1.5 text-muted hover:bg-surface hover:text-ink" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month"><ChevronLeft size={16} /></button>
            <div key={monthKey} className="anim-fade text-[13px] font-semibold" aria-live="polite">{format(month, "MMMM yyyy")}</div>
            <button type="button" className="focus-ring rounded-[8px] p-1.5 text-muted hover:bg-surface hover:text-ink" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month"><ChevronRight size={16} /></button>
          </div>
          <div className="grid grid-cols-7 text-center text-[11px] font-medium text-muted" aria-hidden="true">
            {WEEKDAYS.map((day, index) => <span key={index} className="py-1">{day}</span>)}
          </div>
          <div key={monthKey} ref={gridRef} className="anim-fade grid grid-cols-7 gap-y-0.5" role="grid" aria-label={format(month, "MMMM yyyy")} onKeyDown={onGridKey}>
            {days.map((key) => {
              const date = dateOfKey(key)!;
              const chosen = key === value;
              const outside = key.slice(0, 7) !== monthKey;
              const today = key === todayKey;
              return (
                <button
                  key={key}
                  type="button"
                  data-day={key}
                  disabled={Boolean(min && key < min)}
                  tabIndex={chosen || (!value && today) ? 0 : -1}
                  aria-label={format(date, "EEEE, MMMM d, yyyy")}
                  aria-pressed={chosen}
                  className={`focus-ring mx-auto flex h-[34px] w-[34px] items-center justify-center rounded-full text-[13px] tabular-nums disabled:pointer-events-none disabled:opacity-25 ${chosen ? "bg-accent font-semibold text-surface" : today ? "font-semibold text-accent ring-1 ring-inset ring-accent/60 hover:bg-accent/15" : outside ? "text-muted/50 hover:bg-surface" : "hover:bg-surface"}`}
                  onClick={() => pick(key)}
                >
                  {date.getDate()}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
            <button type="button" className="focus-ring rounded-[8px] px-2.5 py-1 text-[12px] font-medium text-accent hover:bg-accent/10 disabled:opacity-40" disabled={Boolean(min && todayKey < min)} onClick={() => pick(todayKey)}>Today</button>
            {clearable && value && <button type="button" className="focus-ring rounded-[8px] px-2.5 py-1 text-[12px] text-muted hover:bg-surface hover:text-ink" onClick={() => pick("")}>Clear</button>}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

type DateFieldProps = Omit<CalendarProps, "children"> & {
  label: string;
  placeholder?: string;
  invalid?: boolean;
  disabled?: boolean;
  /** date-fns pattern for the chosen date. */
  display?: string;
  className?: string;
};

/** A form field that shows a date and opens the calendar. */
export function DateField({ label, placeholder = "Pick a date", invalid, disabled, display = "EEE, MMM d, yyyy", className, ...calendar }: DateFieldProps) {
  const date = dateOfKey(calendar.value);
  return (
    <div className={`relative ${className ?? ""}`}>
      <CalendarPopover {...calendar}>
        <button type="button" className="input flex items-center gap-2 text-left" style={calendar.clearable && date ? { paddingRight: 32 } : undefined} aria-label={date ? `${label}: ${format(date, "EEEE, MMMM d, yyyy")}` : label} aria-invalid={invalid || undefined} disabled={disabled}>
          <CalendarDays size={15} className="shrink-0 text-muted" />
          <span className={`min-w-0 flex-1 truncate ${date ? "text-ink" : "font-normal text-muted"}`}>{date ? format(date, display) : placeholder}</span>
        </button>
      </CalendarPopover>
      {calendar.clearable && date && !disabled && (
        <button type="button" className="focus-ring absolute right-1.5 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-[6px] text-muted hover:bg-panel hover:text-ink" onClick={() => calendar.onChange("")} aria-label={`Clear ${label.toLowerCase()}`} title="Clear">
          <X size={13} />
        </button>
      )}
    </div>
  );
}

type TimeFieldProps = {
  /** HH:mm, or "" for no time. */
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  invalid?: boolean;
  disabled?: boolean;
  /** Minutes between the times in the list. */
  step?: number;
  /** A start time (HH:mm): the list then begins after it and shows how long each choice makes it. */
  after?: string | null;
  allowEmpty?: boolean;
  className?: string;
  inputClassName?: string;
};

/** A time you can type ("930", "9:30 pm") or pick from a list. */
export function TimeField({ value, onChange, label, placeholder = "Time", invalid, disabled, step = 15, after, allowEmpty, className, inputClassName }: TimeFieldProps) {
  const [open, setOpen] = useState(false);
  // What is being typed; null while the field just shows its value.
  const [text, setText] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const options = useMemo(() => timeOptions(step, after), [step, after]);
  const typed = text !== null ? parseTimeText(text) : null;
  const marked = typed ?? value;
  const startMinutes = after ? minutesOf(after) : null;

  // Bring the chosen time (or the nearest one) into view when the list opens or the typing changes.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const list = listRef.current;
      if (!list) return;
      const target = minutesOf(marked) ?? minutesOf(format(new Date(), "HH:mm")) ?? 540;
      const nearest = [...list.querySelectorAll<HTMLElement>("[data-time]")].reduce<HTMLElement | null>((best, item) => {
        const gap = Math.abs((minutesOf(item.dataset.time ?? "") ?? 0) - target);
        return !best || gap < Math.abs((minutesOf(best.dataset.time ?? "") ?? 0) - target) ? item : best;
      }, null);
      if (nearest) list.scrollTop = nearest.offsetTop - list.clientHeight / 2 + nearest.clientHeight / 2;
    });
    return () => cancelAnimationFrame(frame);
  }, [open, marked]);

  function commit() {
    if (text === null) return;
    const parsed = parseTimeText(text);
    if (parsed) onChange(parsed);
    else if (allowEmpty && !text.trim()) onChange("");
    setText(null);
  }

  function choose(time: string) {
    onChange(time);
    setText(null);
    setOpen(false);
  }

  function nudge(direction: 1 | -1) {
    const from = minutesOf(marked);
    const next = from === null ? minutesOf(options[0] ?? "09:00") ?? 540 : (direction > 0 ? Math.floor(from / step) + 1 : Math.ceil(from / step) - 1) * step;
    onChange(timeOfMinutes(next));
    setText(null);
  }

  return (
    <Popover.Root open={open && !disabled} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        <div className={`relative ${className ?? ""}`}>
          <Clock3 size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            ref={inputRef}
            className={`input ${inputClassName ?? ""}`}
            style={{ paddingLeft: 36 }}
            value={text ?? timeLabel(value)}
            placeholder={placeholder}
            aria-label={label}
            aria-invalid={invalid || undefined}
            aria-haspopup="listbox"
            aria-expanded={open}
            role="combobox"
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            onFocus={(event) => { event.currentTarget.select(); setOpen(true); }}
            onClick={() => setOpen(true)}
            onChange={(event) => { setText(event.target.value); setOpen(true); }}
            onBlur={() => { commit(); setOpen(false); }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                // Take what was typed; a second Enter then reaches the form.
                if (text === null && !open) return;
                event.preventDefault();
                event.stopPropagation();
                commit();
                setOpen(false);
              } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                nudge(event.key === "ArrowDown" ? 1 : -1);
                setOpen(true);
              } else if (event.key === "Escape" && (open || text !== null)) {
                event.stopPropagation();
                setText(null);
                setOpen(false);
              }
            }}
          />
        </div>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className={`${POPOVER} p-1`}
          style={{ minWidth: "var(--radix-popover-trigger-width)" }}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => { if (event.target === inputRef.current) event.preventDefault(); }}
          // A dialog underneath stops the wheel outside itself; this list is outside it.
          onMouseDown={(event) => event.preventDefault()}
          onWheel={(event) => event.stopPropagation()}
          onTouchMove={(event) => event.stopPropagation()}
        >
          <div ref={listRef} className="thin-scroll relative max-h-[232px] overflow-y-auto overscroll-contain" role="listbox" aria-label={label}>
            {options.map((time) => {
              const chosen = time === marked;
              const length = startMinutes !== null ? (minutesOf(time) ?? 0) - startMinutes : null;
              return (
                <button
                  key={time}
                  type="button"
                  role="option"
                  aria-selected={chosen}
                  data-time={time}
                  tabIndex={-1}
                  className={`flex w-full items-center justify-between gap-4 whitespace-nowrap rounded-[8px] px-2.5 py-1.5 text-left text-[13px] tabular-nums ${chosen ? "bg-accent font-semibold text-surface" : "hover:bg-surface"}`}
                  // Keeps the focus in the field, so picking does not look like leaving it.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(time)}
                >
                  {timeLabel(time)}
                  {length !== null && <span className={`text-[12px] font-normal ${chosen ? "text-surface/80" : "text-muted"}`}>{durationLabel(length)}</span>}
                </button>
              );
            })}
            {!options.length && <div className="px-2.5 py-2 text-[13px] text-muted">No later times today</div>}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A small whole number with minus and plus buttons; it can also be typed. */
export function Stepper({ value, onChange, min = 1, max = 99, label }: { value: number; onChange: (value: number) => void; min?: number; max?: number; label: string }) {
  const clamp = (next: number) => Math.max(min, Math.min(max, Math.round(next) || min));
  return (
    <div className="inline-flex h-[34px] shrink-0 items-stretch overflow-hidden rounded-[10px] border border-line bg-surface focus-within:border-accent" role="group" aria-label={label}>
      <button type="button" className="px-2 text-muted hover:bg-panel hover:text-ink disabled:opacity-30" disabled={value <= min} onClick={() => onChange(clamp(value - 1))} aria-label={`Less: ${label}`}><Minus size={13} /></button>
      <input
        className="w-9 bg-transparent text-center text-[13px] font-semibold tabular-nums text-ink outline-none"
        inputMode="numeric"
        value={value}
        aria-label={label}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => onChange(clamp(Number(event.target.value.replace(/\D/g, ""))))}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            onChange(clamp(value + (event.key === "ArrowUp" ? 1 : -1)));
          }
        }}
      />
      <button type="button" className="px-2 text-muted hover:bg-panel hover:text-ink disabled:opacity-30" disabled={value >= max} onClick={() => onChange(clamp(value + 1))} aria-label={`More: ${label}`}><Plus size={13} /></button>
    </div>
  );
}
