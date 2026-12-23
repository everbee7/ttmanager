import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { canShowInFolder, clearData, createTaskType, deleteTaskType, getSnapshot, restoreDataFile, saveDataFile, showInFolder, updateSettings, updateTaskType } from "@/lib/api";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { AppSettings, DataTransferResult, Snapshot, TaskType } from "@shared/contracts";
import { timezones } from "@/lib/timezones";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { LockSettings } from "@/components/AppLock";
import { UpdateSettings } from "@/components/UpdateSettings";
import { TimeField } from "@/components/DateTimeFields";
import { Choices, SettingCard, SettingRow, SettingSwitch } from "@/components/ui";
import { Bell, CheckCircle2, Database, DatabaseBackup, FileJson, FileSpreadsheet, FolderOpen, History, Lock, Monitor, Moon, Palette, Plus, RefreshCw, SlidersHorizontal, Sun, Tags, Trash2, TriangleAlert, X } from "lucide-react";

const SECTIONS = [
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "appearance", label: "Appearance and time", icon: Palette },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "types", label: "Task types", icon: Tags },
  { id: "lock", label: "App lock", icon: Lock },
  { id: "updates", label: "Version and updates", icon: RefreshCw },
  { id: "data", label: "Data", icon: Database }
];

export function SettingsPage() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const [newTypeName, setNewTypeName] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const save = useMutation({
    mutationFn: updateSettings,
    // A setting changes at once; one that could not be saved goes back.
    onMutate: async (change: Partial<AppSettings>) => {
      await qc.cancelQueries({ queryKey: ["snapshot"] });
      const before = qc.getQueryData<Snapshot>(["snapshot"]);
      if (before) qc.setQueryData<Snapshot>(["snapshot"], { ...before, settings: { ...before.settings, ...change } });
      return { before };
    },
    onError: (_error, _change, context) => { if (context?.before) qc.setQueryData(["snapshot"], context.before); },
    onSettled: () => { if (qc.isMutating() === 1) void qc.invalidateQueries({ queryKey: ["snapshot"] }); }
  });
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
  const [params, setParams] = useSearchParams();
  const sections = SECTIONS.filter((item) => (item.id !== "lock" || window.tt?.lock) && (item.id !== "updates" || window.tt?.updates));
  const section = sections.find((item) => item.id === params.get("section")) ?? sections[0];
  return (
    <div className="flex h-full min-h-0">
      <nav aria-label="Settings" className="scroll-smooth-ui w-[220px] shrink-0 overflow-auto border-r border-line p-4">
        <h1 className="mb-4 px-2 text-[22px] font-semibold">Settings</h1>
        <div className="space-y-1">
          {sections.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className={`focus-ring flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left text-[13px] transition ${section.id === id ? "bg-surface font-medium text-ink" : "text-muted hover:bg-surface/60 hover:text-ink"}`}
              aria-current={section.id === id ? "page" : undefined}
              onClick={() => setParams({ section: id }, { replace: true })}
            >
              <Icon size={16} className={`shrink-0 ${section.id === id ? "text-accent" : ""}`} />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>
      </nav>
      <div className="scroll-smooth-ui min-w-0 flex-1 overflow-auto p-6">
        <div key={section.id} className="anim-fade max-w-[720px] space-y-5">
          <div className="flex min-h-8 items-center justify-between gap-3">
            <h2 className="text-[18px] font-semibold">{section.label}</h2>
            {save.isError && <span className="text-[12px] text-urgent" role="alert" title={save.error.message}>Not saved</span>}
          </div>

          {section.id === "general" && (
            <>
              <SettingCard title="App">
                <SettingSwitch label="Start with Windows" checked={!!settings?.startWithWindows} onChange={(value) => save.mutate({ startWithWindows: value })} />
                <SettingSwitch label="Minimize to tray" checked={settings?.minimizeToTray !== false} onChange={(value) => save.mutate({ minimizeToTray: value })} />
                <SettingSwitch label="Close button hides to tray" checked={settings?.closeToTray !== false} onChange={(value) => save.mutate({ closeToTray: value })} />
              </SettingCard>
              <SettingCard title="Menu">
                <SettingSwitch label="Weekly plan" checked={!!settings?.showWeeklyPlan} onChange={(value) => save.mutate({ showWeeklyPlan: value })} />
              </SettingCard>
            </>
          )}

          {section.id === "appearance" && (
            <>
              <SettingCard title="Look">
                <SettingRow label="Theme">
                  <Choices label="Theme" value={settings?.theme} onChange={(theme) => save.mutate({ theme })} options={[
                    { value: "system", label: <><Monitor size={14} /> System</> },
                    { value: "light", label: <><Sun size={14} /> Light</> },
                    { value: "dark", label: <><Moon size={14} /> Dark</> }
                  ]} />
                </SettingRow>
              </SettingCard>
              <SettingCard title="Time">
                <SettingRow label="Timezone">
                  <select className="input !w-[240px]" aria-label="Timezone" value={settings?.defaultTimezone ?? ""} onChange={(event) => save.mutate({ defaultTimezone: event.target.value })}>
                    {(settings && !timezones.includes(settings.defaultTimezone) ? [settings.defaultTimezone, ...timezones] : timezones).map((timezone) => <option key={timezone} value={timezone}>{timezone}</option>)}
                  </select>
                </SettingRow>
                <SettingRow label="Clock">
                  <Choices label="Clock" value={settings?.timeFormat} onChange={(timeFormat) => save.mutate({ timeFormat })} options={[{ value: "12h", label: "12-hour" }, { value: "24h", label: "24-hour" }]} />
                </SettingRow>
                <SettingRow label="Timeline step">
                  <Choices label="Timeline step" value={settings?.snapIntervalMinutes} onChange={(snapIntervalMinutes) => save.mutate({ snapIntervalMinutes })} options={([5, 10, 15, 30, 60] as const).map((value) => ({ value, label: `${value} min` }))} />
                </SettingRow>
              </SettingCard>
            </>
          )}

          {section.id === "notifications" && (
            <>
              <SettingCard title="Alerts">
                <SettingSwitch label="Notifications" checked={settings?.notificationsEnabled !== false} onChange={(value) => save.mutate({ notificationsEnabled: value })} />
                {settings?.notificationsEnabled !== false && <SettingSwitch label="Start of a time period" checked={settings?.periodNotifications !== false} onChange={(value) => save.mutate({ periodNotifications: value })} />}
                {settings?.notificationsEnabled !== false && <SettingSwitch label="Task reminders" checked={settings?.taskNotifications !== false} onChange={(value) => save.mutate({ taskNotifications: value })} />}
                <SettingRow label="Snooze">
                  <Choices label="Snooze" value={settings?.defaultSnoozeMinutes} onChange={(defaultSnoozeMinutes) => save.mutate({ defaultSnoozeMinutes })} options={[5, 10, 15, 30, 60].map((value) => ({ value, label: `${value} min` }))} />
                </SettingRow>
              </SettingCard>
              <SettingCard title="Quiet hours">
                <SettingSwitch label="Quiet hours" checked={!!settings?.quietHoursEnabled} onChange={(value) => save.mutate({ quietHoursEnabled: value })} />
                {settings?.quietHoursEnabled && (
                  <>
                    <SettingRow label="From"><TimeField className="w-[150px]" label="Quiet start" step={30} value={settings.quietHoursStart} onChange={(quietHoursStart) => save.mutate({ quietHoursStart })} /></SettingRow>
                    <SettingRow label="Until"><TimeField className="w-[150px]" label="Quiet end" step={30} value={settings.quietHoursEnd} onChange={(quietHoursEnd) => save.mutate({ quietHoursEnd })} /></SettingRow>
                  </>
                )}
              </SettingCard>
            </>
          )}

          {section.id === "types" && (
            <>
              <SettingCard>
                {(data?.taskTypes ?? []).map((type) => <TaskTypeRow key={type.id} type={type} onSave={(payload) => saveType.mutate(payload)} onDelete={(id) => removeType.mutate(id)} />)}
                <form className="flex gap-2 p-3" onSubmit={(event) => {
                  event.preventDefault();
                  if (newTypeName.trim()) addType.mutate({ name: newTypeName.trim(), color: "#2563eb", icon: "tag" });
                }}>
                  <input className="input" value={newTypeName} onChange={(event) => setNewTypeName(event.target.value)} placeholder="New task type" aria-label="New task type" />
                  <button className="focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-[10px] bg-accent px-3 py-2 text-[13px] font-semibold text-surface disabled:opacity-50" disabled={!newTypeName.trim() || addType.isPending}><Plus size={15} /> Add</button>
                </form>
              </SettingCard>
              {(addType.isError || saveType.isError || removeType.isError) && <p className="text-[13px] text-urgent" role="alert">Task type change failed. Check for duplicate names.</p>}
            </>
          )}

          {section.id === "lock" && <SettingCard><div className="p-4"><LockSettings /></div></SettingCard>}
          {section.id === "updates" && <UpdateSettings />}

          {section.id === "data" && (
            <>
              <SettingCard>
                <SettingRow label="Backup">
                  <DataButton icon={History} label="Restore" action="restore" mutation={transferMutation} disabled={!canShowInFolder()} />
                  <DataButton icon={DatabaseBackup} label="Back up" primary action="backup" mutation={transferMutation} />
                </SettingRow>
                <SettingRow label="Export">
                  <DataButton icon={FileJson} label="JSON" action="json" mutation={transferMutation} />
                  <DataButton icon={FileSpreadsheet} label="CSV" action="csv" mutation={transferMutation} />
                </SettingRow>
              </SettingCard>
              {transfer && <TransferStatus action={transfer.action} result={transfer.result} onDismiss={() => setTransfer(null)} />}
              <SettingCard>
                <SettingRow label={clearMutation.isSuccess ? "Data cleared" : clearMutation.isError ? <span className="text-urgent">{(clearMutation.error as Error).message}</span> : "Delete all data"}>
                  <button className="focus-ring inline-flex items-center gap-2 rounded-[10px] border border-urgent/40 px-3 py-2 text-[13px] text-urgent hover:bg-urgent/10" onClick={() => setConfirmClear(true)}><Trash2 size={15} /> Delete...</button>
                </SettingRow>
              </SettingCard>
            </>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={confirmClear}
        title="Delete all tasks, periods, reminders and history?"
        detail="Settings and task types are kept."
        choices={[{ label: "Delete everything", tone: "danger", onPick: () => { setConfirmClear(false); clearMutation.mutate(); } }]}
        onCancel={() => setConfirmClear(false)}
        careful
      />
    </div>
  );
}

function TaskTypeRow({ type, onSave, onDelete }: { type: TaskType; onSave: (type: TaskType) => void; onDelete: (id: string) => void }) {
  const [draft, setDraft] = useState(type);
  return (
    <div className="grid grid-cols-[28px_minmax(0,1fr)_84px_36px] items-center gap-2 px-4 py-2">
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
    <div className={`flex items-center gap-2 rounded-[10px] px-3 py-2 text-[13px] ${failed ? "bg-urgent/10" : "bg-green-500/10"}`} role={failed ? "alert" : "status"}>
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
