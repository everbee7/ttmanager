import { MonitorSmartphone } from "lucide-react";
import type { ReactNode } from "react";

export function Panel({ title, description, actions, children, className }: { title: string; description?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-[14px] border border-line bg-panel p-4 shadow-panel ${className ?? ""}`}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold">{title}</h2>
          {description && <p className="mt-0.5 text-[12px] text-muted">{description}</p>}
        </div>
        {actions}
      </div>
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
      disabled={disabled}
      className={`focus-ring relative h-6 w-11 shrink-0 rounded-full border transition disabled:opacity-50 ${checked ? "border-accent bg-accent" : "border-line bg-panel"}`}
      onClick={() => onChange(!checked)}
    >
      <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-ink shadow-sm transition-transform ${checked ? "translate-x-5" : "translate-x-0"}`} />
    </button>
  );
}

export function ToggleRow({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3 rounded-[12px] border border-line bg-surface px-3 py-2">
      <div className="min-w-0">
        <div className="text-[14px]">{label}</div>
        {hint && <div className="text-[12px] text-muted">{hint}</div>}
      </div>
      <Switch label={label} checked={checked} onChange={onChange} disabled={disabled} />
    </div>
  );
}

export function DesktopOnlyNotice({ feature }: { feature: string }) {
  return (
    <div className="flex items-start gap-3 rounded-[12px] border border-current/30 bg-current/10 p-3 text-[13px]">
      <MonitorSmartphone size={16} className="mt-0.5 shrink-0 text-current" />
      <div>
        <div className="font-medium text-ink">{feature} runs in the desktop app</div>
        <div className="text-muted">You're viewing the browser development build. Settings save here, but {feature.toLowerCase()} only runs in the installed TT Manager app.</div>
      </div>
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
