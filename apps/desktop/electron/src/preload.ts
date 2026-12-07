import { contextBridge, ipcRenderer } from "electron";

type ApiRequest =
  | { type: "snapshot" }
  | { type: "task.create"; payload: unknown }
  | { type: "task.update"; payload: unknown }
  | { type: "task.complete"; payload: { id: string; completed: boolean } }
  | { type: "task.delete"; payload: { id: string } }
  | { type: "taskType.create"; payload: unknown }
  | { type: "taskType.update"; payload: unknown }
  | { type: "taskType.delete"; payload: { id: string } }
  | { type: "period.create"; payload: unknown }
  | { type: "period.update"; payload: unknown }
  | { type: "period.complete"; payload: { id: string } }
  | { type: "period.skip"; payload: { id: string } }
  | { type: "period.delete"; payload: { id: string; scope?: "this" | "following" | "series" } }
  | { type: "link.create"; payload: { taskId: string; periodId: string } }
  | { type: "link.delete"; payload: { taskId: string; periodId: string } }
  | { type: "settings.update"; payload: unknown }
  | { type: "data.export"; payload: { format: "json" | "csv" } }
  | { type: "data.backup"; payload: Record<string, never> }
  | { type: "data.restore"; payload: { path: string } }
  | { type: "data.clear"; payload: Record<string, never> }
  | { type: "reminders.snooze"; payload: { id: string; minutes: number } }
  | { type: "templates.list" }
  | { type: "templates.save"; payload: { name: string; date: string } }
  | { type: "templates.apply"; payload: { templateId: string; date: string } }
  | { type: "settings.get" }
  | { type: "activity.list"; payload: { fromUtc: string; toUtc: string } }
  | { type: "activity.delete"; payload: { id: string } };
type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
type Snapshot = unknown;
type CreateTaskInput = unknown;
type CreatePeriodInput = unknown;

const invoke = <T>(request: ApiRequest): Promise<ApiResponse<T>> => ipcRenderer.invoke("api:request", request);

contextBridge.exposeInMainWorld("tt", {
  snapshot: () => invoke<Snapshot>({ type: "snapshot" }),
  createTask: (payload: CreateTaskInput) => invoke({ type: "task.create", payload }),
  updateTask: (payload: unknown) => invoke({ type: "task.update", payload }),
  completeTask: (id: string, completed: boolean) => invoke({ type: "task.complete", payload: { id, completed } }),
  deleteTask: (id: string) => invoke({ type: "task.delete", payload: { id } }),
  createTaskType: (payload: unknown) => invoke({ type: "taskType.create", payload }),
  updateTaskType: (payload: unknown) => invoke({ type: "taskType.update", payload }),
  deleteTaskType: (id: string) => invoke({ type: "taskType.delete", payload: { id } }),
  createPeriod: (payload: CreatePeriodInput) => invoke({ type: "period.create", payload }),
  updatePeriod: (payload: unknown) => invoke({ type: "period.update", payload }),
  completePeriod: (id: string) => invoke({ type: "period.complete", payload: { id } }),
  skipPeriod: (id: string) => invoke({ type: "period.skip", payload: { id } }),
  deletePeriod: (id: string, scope?: "this" | "following" | "series") => invoke({ type: "period.delete", payload: { id, scope } }),
  linkTaskPeriod: (taskId: string, periodId: string) => invoke({ type: "link.create", payload: { taskId, periodId } }),
  unlinkTaskPeriod: (taskId: string, periodId: string) => invoke({ type: "link.delete", payload: { taskId, periodId } }),
  updateSettings: (payload: unknown) => invoke({ type: "settings.update", payload }),
  clearData: () => invoke({ type: "data.clear", payload: {} }),
  data: {
    exportTo: (format: "json" | "csv") => ipcRenderer.invoke("data:export", format),
    backupTo: () => ipcRenderer.invoke("data:backup"),
    restoreFrom: () => ipcRenderer.invoke("data:restore"),
    showInFolder: (path: string) => ipcRenderer.invoke("data:showInFolder", path)
  },
  listTemplates: () => invoke({ type: "templates.list" }),
  saveTemplate: (name: string, date: string) => invoke({ type: "templates.save", payload: { name, date } }),
  applyTemplate: (templateId: string, date: string) => invoke({ type: "templates.apply", payload: { templateId, date } }),
  getSettings: () => invoke({ type: "settings.get" }),
  listActivity: (fromUtc: string, toUtc: string) => invoke({ type: "activity.list", payload: { fromUtc, toUtc } }),
  deleteActivity: (id: string) => invoke({ type: "activity.delete", payload: { id } }),
  settingsChanged: () => ipcRenderer.invoke("settings:changed"),
  reminders: {
    status: () => ipcRenderer.invoke("reminders:status"),
    test: (id: string) => ipcRenderer.invoke("reminders:test", id),
    restart: (id: string) => ipcRenderer.invoke("reminders:restart", id)
  },
  worklog: {
    status: () => ipcRenderer.invoke("worklog:status")
  },
  windowTools: {
    state: () => ipcRenderer.invoke("windowTools:state"),
    pause: (paused: boolean) => ipcRenderer.invoke("windowTools:pause", paused)
  },
  timer: {
    get: () => ipcRenderer.invoke("timer:get"),
    start: (durationMs: number, label: string) => ipcRenderer.invoke("timer:start", { durationMs, label }),
    pause: () => ipcRenderer.invoke("timer:pause"),
    resume: () => ipcRenderer.invoke("timer:resume"),
    reset: () => ipcRenderer.invoke("timer:reset"),
    add: (ms: number) => ipcRenderer.invoke("timer:add", ms),
    onChange: (handler: (state: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: unknown) => handler(state);
      ipcRenderer.on("timer:state", listener);
      return () => ipcRenderer.removeListener("timer:state", listener);
    }
  },
  onNavigate: (handler: (path: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, path: string) => handler(path);
    ipcRenderer.on("app:navigate", listener);
    return () => ipcRenderer.removeListener("app:navigate", listener);
  },
  window: {
    minimize: () => ipcRenderer.send("window:minimize"),
    close: () => ipcRenderer.send("window:close")
  }
});
