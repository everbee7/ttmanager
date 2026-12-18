import { Download, FolderOpen, RefreshCw, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import type { UpdateStatus } from "@shared/contracts";
import { toast } from "@/lib/toast";

const KIND: Record<UpdateStatus["kind"], string> = { installed: "Installed", portable: "Portable", dev: "Development" };

/** The version of this copy, the update server it asks, and whether this computer serves updates itself. */
export function UpdateSettings() {
  const bridge = window.tt?.updates;
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [server, setServer] = useState("");

  useEffect(() => {
    if (!bridge) return;
    void bridge.status().then((first) => {
      setStatus(first);
      setServer(first.server);
      // Opening the page is a good moment to ask the server how things are.
      if (first.state === "idle" || first.state === "offline" || first.state === "current") void bridge.check().then(setStatus).catch(() => undefined);
    });
    return bridge.onStatus(setStatus);
  }, [bridge]);

  if (!bridge || !status) return null;

  const busy = status.state === "checking" || status.state === "downloading";
  const online = status.latest !== null && status.state !== "offline";
  const percent = Math.round(status.progress * 100);
  const line =
    status.state === "checking" ? "Checking"
    : status.state === "current" ? "Up to date"
    : status.state === "available" ? `Version ${status.latest} is available`
    : status.state === "downloading" ? `Downloading ${status.latest} · ${percent}%`
    : status.state === "ready" ? `Version ${status.latest} is ready`
    : status.state === "offline" ? "Can't reach the update server"
    : status.state === "error" ? status.message || "The update failed"
    : "";

  async function saveServer() {
    if (!bridge || !status || server.trim() === status.server) return;
    const next = await bridge.set({ server });
    setStatus(next);
    setServer(next.server);
  }

  async function install() {
    const problem = await bridge?.install();
    if (problem) toast(problem, "error");
  }

  return (
    <div className="space-y-3 text-[13px]">
      <div className="flex items-center gap-3 rounded-[12px] border border-line bg-surface px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="text-[15px] font-semibold tabular-nums">TT Manager {status.version}</span>
            <span className="rounded-full border border-line px-1.5 py-px text-[11px] text-muted">{KIND[status.kind]}</span>
          </div>
          <div className={`mt-0.5 truncate ${status.state === "error" || status.state === "offline" ? "text-urgent" : "text-muted"}`} role="status" title={line}>{line}</div>
          {status.state === "downloading" && (
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-panel"><div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${percent}%` }} /></div>
          )}
        </div>
        {status.state === "ready" ? (
          <button className="focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-[10px] bg-accent px-3 py-2 font-medium text-surface hover:opacity-90 disabled:opacity-50" disabled={status.kind === "dev"} onClick={() => void install()}><RotateCcw size={14} /> Restart and update</button>
        ) : status.state === "available" ? (
          <button className="focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-[10px] bg-accent px-3 py-2 font-medium text-surface hover:opacity-90 disabled:opacity-50" disabled={status.kind === "dev"} onClick={() => void bridge.download().then(setStatus)}><Download size={14} /> Update now</button>
        ) : (
          <button className="focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-[10px] border border-line px-3 py-2 font-medium hover:bg-panel disabled:opacity-50" disabled={busy} onClick={() => void bridge.check().then(setStatus)}><RefreshCw size={14} className={busy ? "animate-spin" : ""} /> Check for updates</button>
        )}
      </div>

      <div>
        <label className="mb-1 block text-muted" htmlFor="update-server">Update server</label>
        <div className="flex items-center gap-2">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${status.state === "checking" ? "bg-amber-400" : online ? "bg-emerald-400" : status.state === "idle" ? "bg-line" : "bg-red-500"}`} title={online ? `Online · has ${status.latest}` : status.state === "checking" ? "Checking" : status.state === "idle" ? "" : "Offline"} aria-hidden />
          <input
            id="update-server"
            className="input min-w-0 flex-1 py-1.5"
            value={server}
            spellCheck={false}
            onChange={(event) => setServer(event.target.value)}
            onBlur={() => void saveServer()}
            onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
          />
          <span className="w-[92px] shrink-0 truncate text-[12px] text-muted">{status.state === "checking" ? "Checking" : online ? `Online · ${status.latest}` : status.state === "idle" ? "" : "Offline"}</span>
          {status.server !== status.defaultServer && (
            <button className="focus-ring shrink-0 rounded-[8px] border border-line px-2 py-1.5 text-[12px] hover:bg-surface" onClick={() => void bridge.set({ server: status.defaultServer }).then((next) => { setStatus(next); setServer(next.server); })}>Default</button>
          )}
        </div>
      </div>

      <Switch label="Download updates automatically" checked={status.auto} onChange={(auto) => void bridge.set({ auto }).then(setStatus)} />
      <Switch label="Share updates from this computer" checked={status.serving.on} onChange={(serve) => void bridge.set({ serve }).then(setStatus)} />
      {status.serving.on && (
        <div className="rounded-[12px] border border-line bg-surface px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate" title={status.serving.folder}>{status.serving.folder || "No folder chosen"}</span>
            <button className="focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-[8px] border border-line px-2 py-1 text-[12px] hover:bg-panel" onClick={() => void bridge.chooseFolder().then(setStatus)}><FolderOpen size={13} /> Choose folder</button>
          </div>
          <div className={`mt-1 truncate text-[12px] ${status.serving.error ? "text-urgent" : "text-muted"}`}>
            {status.serving.error
              ? status.serving.error
              : !status.serving.running ? "Starting"
              : `${status.serving.version ? `Sharing ${status.serving.version}` : "Nothing to share in this folder"} · ${status.serving.addresses.join(", ") || `port ${status.serving.port}`}`}
          </div>
        </div>
      )}
    </div>
  );
}

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 rounded-[12px] border border-line bg-surface px-3 py-2 text-[14px]">
      <span>{label}</span>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`focus-ring relative h-6 w-11 shrink-0 rounded-full border transition ${checked ? "border-accent bg-accent" : "border-line bg-panel"}`} onClick={() => onChange(!checked)}>
        <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-ink shadow-sm transition-transform ${checked ? "translate-x-5" : "translate-x-0"}`} />
      </button>
    </label>
  );
}
