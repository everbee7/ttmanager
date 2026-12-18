import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { canShowInFolder, clearData, createTaskType, deleteTaskType, getSnapshot, restoreDataFile, saveDataFile, showInFolder, updateSettings, updateTaskType } from "@/lib/api";
import { useEffect, useState } from "react";
import type { AppSettings, DataTransferResult, TaskType } from "@shared/contracts";
import { timezones } from "@/lib/timezones";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { LockSettings } from "@/components/AppLock";
import { UpdateSettings } from "@/components/UpdateSettings";
import { TimeField } from "@/components/DateTimeFields";
import { CheckCircle2, DatabaseBackup, FileJson, FileSpreadsheet, FolderOpen, History, Trash2, TriangleAlert, X } from "lucide-react";

export function SettingsPage() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const [newTypeName, setNewTypeName] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const save = useMutation({ mutationFn: updateSettings, onSuccess: () => qc.invalidateQueries({ queryKey: ["snapshot"] }) });
  const addType = useMutation({ mutationFn: createTaskType, onSuccess: () => { setNewTypeName(""); qc.invalidateQueries({ queryKey: ["snapshot"] }); } });
  const saveType = useMutation({ mutationFn: updateTaskType, onSuccess: () => qc.invalidateQueries({ queryKey: ["snapshot"] }) });
  const removeType = useMutation({ mutationFn: deleteTaskType, onSuccess: () => qc.invalidateQueries({ queryKey: ["snapshot"] }) });
  const [transfer, setTransfer] = useState<{ action: DataAction; result: DataTransferResult } | null>(null);
  const transferMutation = useMutation({
    mutationFn: (action: DataAction) => (action === "restore" ? restoreDataFile() : saveDataFile(action)),
    onSuccess: (result, action) => {
      setTransfer(result.status === "canceled" ? null : { action, result });
      if (result.status === "restored") qc.invalidateQueries();
    },
    onError: (error, action) => setTransfer({ action, result: { status: "error", message: error instanceof Error ? error.message : "Something went wrong." } })
  });
  const clearMutation = useMutation({ mutationFn: clearData, onSuccess: () => qc.invalidateQueries({ queryKey: ["snapshot"] }) });
  const settings = data?.settings;
  const [timeDraft, setTimeDraft] = useState<Pick<AppSettings, "defaultTimezone" | "snapIntervalMinutes" | "timeFormat">>({
    defaultTimezone: "America/Denver",
    snapIntervalMinutes: 15,
    timeFormat: "12h"
  });
  useEffect(() => {
    if (!settings) return;
    setTimeDraft({
      defaultTimezone: settings.defaultTimezone,
      snapIntervalMinutes: settings.snapIntervalMinutes,
      timeFormat: settings.timeFormat
    });
  }, [settings?.defaultTimezone, settings?.snapIntervalMinutes, settings?.timeFormat]);
  const timeChanged = Boolean(settings && (
    timeDraft.defaultTimezone !== settings.defaultTimezone ||
    timeDraft.snapIntervalMinutes !== settings.snapIntervalMinutes ||
    timeDraft.timeFormat !== settings.timeFormat
  ));
  return (
    <div className="h-full overflow-auto p-5">
      <h1 className="text-[26px] font-semibold">Settings</h1>
      <div className="mt-5 grid grid-cols-2 gap-4">
        <Panel title="General">
          <Toggle label="Start with Windows" checked={!!settings?.startWithWindows} onChange={(value) => save.mutate({ startWithWindows: value })} />
          <Toggle label="Minimize to tray" checked={settings?.minimizeToTray !== false} onChange={(value) => save.mutate({ minimizeToTray: value })} />
          <Toggle label="Close button hides to tray" checked={settings?.closeToTray !== false} onChange={(value) => save.mutate({ closeToTray: value })} />
        </Panel>
        <Panel title="Appearance">
          <label className="block text-[13px] text-muted">Theme</label>
          <select className="input mt-1" value={settings?.theme ?? "system"} onChange={(e) => save.mutate({ theme: e.target.value as "light" | "dark" | "system" })}>
            <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
          </select>
        </Panel>
        <Panel title="Time">
          <label className="block text-[13px] text-muted">Default timezone</label>
          <select className="input mt-1" value={timeDraft.defaultTimezone} onChange={(e) => setTimeDraft({ ...timeDraft, defaultTimezone: e.target.value })}>
            {timezones.map((timezone) => <option key={timezone} value={timezone}>{timezone}</option>)}
          </select>
          <label className="mt-3 block text-[13px] text-muted">Snap interval</label>
          <select className="input mt-1" value={timeDraft.snapIntervalMinutes} onChange={(e) => setTimeDraft({ ...timeDraft, snapIntervalMinutes: Number(e.target.value) as 5 | 10 | 15 | 30 | 60 })}>
            {[5, 10, 15, 30, 60].map((value) => <option key={value} value={value}>{value} minutes</option>)}
          </select>
          <label className="mt-3 block text-[13px] text-muted">Format</label>
          <select className="input mt-1" value={timeDraft.timeFormat} onChange={(e) => setTimeDraft({ ...timeDraft, timeFormat: e.target.value as "12h" | "24h" })}>
            <option value="12h">12-hour time</option>
            <option value="24h">24-hour time</option>
          </select>
          <div className="mt-4 flex items-center gap-3">
            <button
              className="focus-ring rounded-[10px] bg-accent px-4 py-2 text-[13px] font-semibold text-surface disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!timeChanged || save.isPending}
              onClick={() => save.mutate(timeDraft)}
            >
              Save time settings
            </button>
            {save.isPending && <span className="text-[12px] text-muted">Saving...</span>}
            {timeChanged && !save.isPending && <span className="text-[12px] text-current">Unsaved changes</span>}
          </div>
        </Panel>
        <Panel title="Notifications">
          <Toggle label="Enable notifications" checked={settings?.notificationsEnabled !== false} onChange={(value) => save.mutate({ notificationsEnabled: value })} />
          <Toggle label="Period-start notifications" checked={settings?.periodNotifications !== false} onChange={(value) => save.mutate({ periodNotifications: value })} />
          <Toggle label="Task reminders" checked={settings?.taskNotifications !== false} onChange={(value) => save.mutate({ taskNotifications: value })} />
          <Toggle label="Quiet hours" checked={!!settings?.quietHoursEnabled} onChange={(value) => save.mutate({ quietHoursEnabled: value })} />
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-[13px] text-muted">Quiet start<TimeField className="mt-1" label="Quiet start" step={30} value={settings?.quietHoursStart ?? "22:00"} onChange={(quietHoursStart) => save.mutate({ quietHoursStart })} /></label>
            <label className="block text-[13px] text-muted">Quiet end<TimeField className="mt-1" label="Quiet end" step={30} value={settings?.quietHoursEnd ?? "07:00"} onChange={(quietHoursEnd) => save.mutate({ quietHoursEnd })} /></label>
          </div>
          <label className="mt-3 block text-[13px] text-muted">Default snooze</label>
          <select className="input mt-1" value={settings?.defaultSnoozeMinutes ?? 15} onChange={(event) => save.mutate({ defaultSnoozeMinutes: Number(event.target.value) })}>
            {[5, 10, 15, 30, 60].map((value) => <option key={value} value={value}>{value} minutes</option>)}
          </select>
        </Panel>
        <Panel title="Task Types">
          <div className="space-y-2">
            {(data?.taskTypes ?? []).map((type) => <TaskTypeRow key={type.id} type={type} onSave={(payload) => saveType.mutate(payload)} onDelete={(id) => removeType.mutate(id)} />)}
          </div>
          <form className="mt-3 flex gap-2" onSubmit={(event) => {
            event.preventDefault();
            if (newTypeName.trim()) addType.mutate({ name: newTypeName.trim(), color: "#2563eb", icon: "tag" });
          }}>
            <input className="input" value={newTypeName} onChange={(event) => setNewTypeName(event.target.value)} placeholder="New task type" />
            <button className="rounded-[10px] bg-ink px-3 py-2 text-white">Add</button>
          </form>
          {(addType.isError || saveType.isError || removeType.isError) && <p className="mt-3 text-[13px] text-urgent">Task type change failed. Check for duplicate names.</p>}
        </Panel>
        {window.tt?.lock && <Panel title="App lock"><LockSettings /></Panel>}
        {window.tt?.updates && <Panel title="Version and updates"><UpdateSettings /></Panel>}
        <Panel title="Data">
          <div className="flex flex-wrap gap-2">
            <DataButton icon={DatabaseBackup} label="Back up" primary action="backup" mutation={transferMutation} />
            <DataButton icon={History} label="Restore" action="restore" mutation={transferMutation} disabled={!canShowInFolder()} />
            <DataButton icon={FileJson} label="Export JSON" action="json" mutation={transferMutation} />
            <DataButton icon={FileSpreadsheet} label="Export CSV" action="csv" mutation={transferMutation} />
          </div>
          {transfer && <TransferStatus action={transfer.action} result={transfer.result} onDismiss={() => setTransfer(null)} />}
          <div className="mt-5 flex items-center justify-between gap-3 border-t border-line pt-4">
            <span className="text-[13px]">{clearMutation.isSuccess ? "Data cleared" : clearMutation.isError ? <span className="text-urgent">{(clearMutation.error as Error).message}</span> : "Format data"}</span>
            <button className="focus-ring rounded-[10px] border border-urgent/40 px-3 py-1.5 text-[13px] text-urgent hover:bg-urgent/10" onClick={() => setConfirmClear(true)}>Format...</button>
          </div>
        </Panel>
      </div>
      <ConfirmDialog
        open={confirmClear}
        title="Delete all tasks, periods, reminders and history?"
        detail="Settings and task types are kept."
        choices={[{ label: "Delete everything", tone: "danger", onPick: () => { setConfirmClear(false); clearMutation.mutate(); } }]}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="rounded-[14px] border border-line bg-panel p-4 shadow-panel"><h2 className="mb-4 text-[16px] font-semibold">{title}</h2>{children}</section>;
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="mb-3 flex items-center justify-between gap-3 rounded-[12px] border border-line bg-surface px-3 py-2 text-[14px]">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        className={`focus-ring relative h-6 w-11 shrink-0 rounded-full border transition ${checked ? "border-accent bg-accent" : "border-line bg-panel"}`}
        onClick={() => onChange(!checked)}
      >
        <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-ink shadow-sm transition-transform ${checked ? "translate-x-5" : "translate-x-0"}`} />
      </button>
    </label>
  );
}

function TaskTypeRow({ type, onSave, onDelete }: { type: TaskType; onSave: (type: TaskType) => void; onDelete: (id: string) => void }) {
  const [draft, setDraft] = useState(type);
  return (
    <div className="grid grid-cols-[28px_minmax(0,1fr)_84px_36px] items-center gap-2 rounded-[12px] border border-line p-2">
      <input aria-label={`${type.name} color`} type="color" className="h-7 w-7 rounded border border-line bg-surface p-0.5" value={draft.color} onChange={(event) => {
        const next = { ...draft, color: event.target.value };
        setDraft(next);
        onSave(next);
      }} />
      <input className="min-w-0 bg-transparent text-[13px] outline-none" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} onBlur={() => onSave(draft)} />
      <input className="min-w-0 rounded-[8px] border border-line bg-surface px-2 py-1 text-[12px] outline-none" value={draft.icon} onChange={(event) => setDraft({ ...draft, icon: event.target.value })} onBlur={() => onSave(draft)} />
      <button className="focus-ring inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-urgent hover:bg-urgent/10" onClick={() => onDelete(type.id)} aria-label={`Delete ${type.name}`}>
        <Trash2 size={15} />
      </button>
    </div>
  );
}

type DataAction = "backup" | "json" | "csv" | "restore";
type TransferMutation = { isPending: boolean; variables?: DataAction; mutate: (action: DataAction) => void };

const ACTION_DONE: Record<DataAction, string> = {
  backup: "Backup saved",
  json: "Exported",
  csv: "Exported",
  restore: "Restored"
};

function DataButton({ icon: Icon, label, action, primary, disabled, mutation }: { icon: typeof FileJson; label: string; action: DataAction; primary?: boolean; disabled?: boolean; mutation: TransferMutation }) {
  const busy = mutation.isPending && mutation.variables === action;
  return (
    <button
      className={`focus-ring inline-flex items-center gap-2 rounded-[10px] px-3 py-2 text-[13px] font-medium transition disabled:opacity-50 ${primary ? "bg-accent text-surface hover:opacity-90" : "border border-line hover:bg-surface"}`}
      onClick={() => mutation.mutate(action)}
      disabled={disabled || mutation.isPending}
    >
      {busy ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Icon size={15} />}
      {label}
    </button>
  );
}

function TransferStatus({ action, result, onDismiss }: { action: DataAction; result: DataTransferResult; onDismiss: () => void }) {
  if (result.status === "canceled") return null;
  const failed = result.status === "error";
  const file = result.status === "saved" || result.status === "restored" ? result.path : "";
  const reveal = result.status === "saved" ? result.path : result.status === "restored" ? result.safetyBackupPath : "";
  return (
    <div className={`mt-3 flex items-center gap-2 rounded-[10px] px-3 py-2 text-[13px] ${failed ? "bg-urgent/10" : "bg-green-500/10"}`} role={failed ? "alert" : "status"}>
      {failed ? <TriangleAlert size={15} className="shrink-0 text-urgent" /> : <CheckCircle2 size={15} className="shrink-0 text-green-400" />}
      <span className="shrink-0 font-medium">{failed ? "Failed" : ACTION_DONE[action]}</span>
      <span className="min-w-0 flex-1 truncate text-muted" title={failed ? result.message : file}>{failed ? result.message : file.split(/[\\/]/).pop()}</span>
      {reveal && canShowInFolder() && (
        <button className="focus-ring inline-flex shrink-0 items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[12px] text-muted hover:bg-surface hover:text-ink" onClick={() => void showInFolder(reveal)} title={result.status === "restored" ? "Show the backup of your previous data" : reveal}>
          <FolderOpen size={13} /> {result.status === "restored" ? "Previous data" : "Show"}
        </button>
      )}
      <button className="focus-ring inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-muted hover:bg-surface hover:text-ink" onClick={onDismiss} aria-label="Dismiss"><X size={13} /></button>
    </div>
  );
}
