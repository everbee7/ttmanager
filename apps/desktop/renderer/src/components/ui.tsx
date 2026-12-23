import * as Popover from "@radix-ui/react-popover";
import { AlertCircle, MonitorX, PanelRightClose, PanelRightOpen, RotateCw, Settings2 } from "lucide-react";
import type { ReactNode } from "react";

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-5 flex min-h-10 items-center justify-between gap-4">
      <h1 className="text-[26px] font-semibold">{title}</h1>
      {children && <div className="flex items-center gap-2">{children}</div>}
    </div>
  );
}

export function Panel({ title, actions, children, className }: { title?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-[14px] border border-line bg-panel p-4 shadow-panel ${className ?? ""}`}>
      {(title || actions) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title && <h2 className="text-[15px] font-semibold">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (value: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      className={`focus-ring relative h-6 w-11 shrink-0 rounded-full border transition disabled:opacity-50 ${checked ? "border-accent bg-accent" : "border-line bg-panel"}`}
      onClick={() => onChange(!checked)}
    >
      <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-ink shadow-sm transition-transform ${checked ? "translate-x-5" : "translate-x-0"}`} />
    </button>
  );
}

/** A labelled switch on one line. */
export function SwitchRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5 text-[13px]">
      <span>{label}</span>
      <Switch label={label} checked={checked} onChange={onChange} />
    </div>
  );
}

/** A key on the keyboard, shown on the button it presses. */
export function Kbd({ children, dark }: { children: ReactNode; dark?: boolean }) {
  return <kbd className={`rounded-[5px] border px-1.5 py-px font-sans text-[10px] font-medium leading-4 ${dark ? "border-black/30 bg-black/10" : "border-[currentColor] opacity-60"}`} aria-hidden="true">{children}</kbd>;
}

/** One setting: its name at the left, its control at the right. */
export function SettingRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-[52px] items-center justify-between gap-6 px-4 py-2 text-[14px]">
      <span className="min-w-0">{label}</span>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

/** A setting that is on or off. */
export function SettingSwitch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <SettingRow label={label}><Switch label={label} checked={checked} onChange={onChange} /></SettingRow>;
}

/** Rows of settings that belong together, in one card. */
export function SettingCard({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section>
      {title && <h3 className="mb-2 px-1 text-[13px] font-semibold text-muted">{title}</h3>}
      <div className="divide-y divide-line overflow-hidden rounded-[14px] border border-line bg-panel shadow-panel">{children}</div>
    </section>
  );
}

/** A few choices side by side, one of them picked. */
export function Choices<T extends string | number>({ label, options, value, onChange }: { label: string; options: { value: T; label: ReactNode }[]; value: T | undefined; onChange: (value: T) => void }) {
  return (
    <div className="flex rounded-[10px] border border-line bg-surface p-0.5" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" className={`focus-ring inline-flex items-center gap-1.5 rounded-[8px] px-3 py-1 text-[13px] tabular-nums transition ${value === option.value ? "bg-accent font-semibold text-surface" : "text-muted hover:text-ink"}`} aria-pressed={value === option.value} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Gear button that opens a small panel of page options. */
export function OptionsPopover({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button className="focus-ring inline-flex h-9 w-9 items-center justify-center rounded-[10px] border border-line text-muted hover:bg-surface hover:text-ink" aria-label={label} title={label}>
          <Settings2 size={16} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className="anim-popover z-50 w-[260px] rounded-[12px] border border-line bg-panel p-3 shadow-panel">
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The details panel on the right of a page. It slides away when closed and gives its room to the page. */
export function SidePanel({ open, label, children }: { open: boolean; label: string; children: ReactNode }) {
  return (
    <div className="side-panel" data-open={open} aria-hidden={!open} inert={!open}>
      <aside aria-label={label} className="scroll-smooth-ui h-full w-[360px] overflow-auto rounded-[14px] border border-line bg-panel p-4 shadow-panel">{children}</aside>
    </div>
  );
}

/** Shows or hides a page's details panel. */
export function SidePanelToggle({ open, onChange }: { open: boolean; onChange: (open: boolean) => void }) {
  const label = open ? "Hide details" : "Show details";
  return (
    <button type="button" className={`focus-ring inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-line transition hover:bg-surface hover:text-ink ${open ? "text-accent" : "text-muted"}`} aria-label={label} aria-pressed={open} title={label} onClick={() => onChange(!open)}>
      {open ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
    </button>
  );
}

/** A page could not load its data: say so and offer another try. */
export function LoadError({ title, message, retrying, onRetry }: { title: string; message: string; retrying: boolean; onRetry: () => void }) {
  return (
    <div className="anim-fade flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
      <AlertCircle size={28} className="text-urgent" />
      <div className="text-[14px] font-medium">{title}</div>
      <div className="max-w-[360px] text-[12px] text-muted">{message}</div>
      <button className="focus-ring inline-flex items-center gap-2 rounded-[10px] border border-line px-3 py-2 text-[13px] transition hover:bg-surface" onClick={onRetry} disabled={retrying}>
        <RotateCw size={14} className={retrying ? "anim-spin" : ""} /> Try again
      </button>
    </div>
  );
}

export function DesktopOnlyNotice() {
  return (
    <div className="mb-4 flex items-center gap-2 rounded-[10px] border border-line bg-surface px-3 py-2 text-[13px] text-muted">
      <MonitorX size={15} className="shrink-0" /> Desktop app only
    </div>
  );
}

export function formatClock(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (value: number) => value.toString().padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatHours(ms: number) {
  const minutes = Math.round(ms / 60_000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}
