import { contextBridge, ipcRenderer, webUtils } from "electron";

type ApiRequest =
  | { type: "snapshot" }
  | { type: "task.create"; payload: unknown }
  | { type: "task.update"; payload: unknown }
  | { type: "task.complete"; payload: { id: string; completed: boolean } }
  | { type: "task.delete"; payload: { id: string } }
  | { type: "tasks.delete" | "tasks.restore"; payload: { ids: string[] } }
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
  | { type: "activity.delete"; payload: { id: string } }
  | { type: "plan.list"; payload: { from?: string; to?: string } }
  | { type: "plan.create"; payload: unknown }
  | { type: "plan.update"; payload: unknown }
  | { type: "plan.delete"; payload: { id: string } };
type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
type Snapshot = unknown;
type CreateTaskInput = unknown;
type CreatePeriodInput = unknown;

const invoke = <T>(request: ApiRequest): Promise<ApiResponse<T>> => ipcRenderer.invoke("api:request", request);

function subscribe<T>(channel: string, handler: (value: T) => void) {
  const listener = (_event: Electron.IpcRendererEvent, value: T) => handler(value);
  ipcRenderer.on(channel, listener);
  return () => { ipcRenderer.removeListener(channel, listener); };
}

contextBridge.exposeInMainWorld("tt", {
  snapshot: () => invoke<Snapshot>({ type: "snapshot" }),
  createTask: (payload: CreateTaskInput) => invoke({ type: "task.create", payload }),
  updateTask: (payload: unknown) => invoke({ type: "task.update", payload }),
  completeTask: (id: string, completed: boolean) => invoke({ type: "task.complete", payload: { id, completed } }),
  deleteTasks: (ids: string[]) => invoke({ type: "tasks.delete", payload: { ids } }),
  restoreTasks: (ids: string[]) => invoke({ type: "tasks.restore", payload: { ids } }),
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
  plans: {
    list: (from?: string, to?: string) => invoke({ type: "plan.list", payload: { from, to } }),
    create: (payload: unknown) => invoke({ type: "plan.create", payload }),
    update: (payload: unknown) => invoke({ type: "plan.update", payload }),
    remove: (id: string) => invoke({ type: "plan.delete", payload: { id } })
  },
  settingsChanged: () => ipcRenderer.invoke("settings:changed"),
  reminders: {
    status: () => ipcRenderer.invoke("reminders:status"),
    test: (id: string) => ipcRenderer.invoke("reminders:test", id),
    restart: (id: string) => ipcRenderer.invoke("reminders:restart", id),
    hold: (id: string, held: boolean) => ipcRenderer.invoke("reminders:hold", id, held)
  },
  alarms: {
    list: () => ipcRenderer.invoke("alarms:list"),
    save: (alarm: unknown) => ipcRenderer.invoke("alarms:save", alarm),
    remove: (id: string) => ipcRenderer.invoke("alarms:remove", id),
    enable: (id: string, enabled: boolean) => ipcRenderer.invoke("alarms:enable", id, enabled),
    skip: (id: string, skip: boolean) => ipcRenderer.invoke("alarms:skip", id, skip),
    onChange: (handler: (alarms: unknown) => void) => subscribe("alarms:changed", handler),
    // For the ringing window.
    ringing: () => ipcRenderer.invoke("alarms:ringing"),
    stop: (id: string) => ipcRenderer.invoke("alarms:stop", id),
    snooze: (id: string, minutes: number) => ipcRenderer.invoke("alarms:snooze", id, minutes),
    onRing: (handler: (ringing: unknown) => void) => subscribe("alarms:ring", handler)
  },
  worklog: {
    status: () => ipcRenderer.invoke("worklog:status")
  },
  windowTools: {
    state: () => ipcRenderer.invoke("windowTools:state"),
    pause: (paused: boolean) => ipcRenderer.invoke("windowTools:pause", paused)
  },
  colors: {
    list: () => ipcRenderer.invoke("colors:list"),
    add: (color: string) => ipcRenderer.invoke("colors:add", color),
    remove: (color: string) => ipcRenderer.invoke("colors:remove", color),
    clear: () => ipcRenderer.invoke("colors:clear"),
    pick: () => ipcRenderer.invoke("colors:pick"),
    onChange: (handler: (colors: string[]) => void) => subscribe("colors:changed", handler)
  },
  // The bridges below are for the app's own tool windows; the main process ignores them from anywhere else.
  overlay: {
    ready: () => ipcRenderer.invoke("overlay:ready"),
    shown: (session: number) => ipcRenderer.send("overlay:shown", session),
    result: (session: number, result: unknown) => ipcRenderer.send("overlay:result", session, result),
    onFrame: (handler: (frame: unknown) => void) => subscribe("overlay:frame", handler),
    onClear: (handler: () => void) => subscribe("overlay:clear", handler)
  },
  sticker: {
    get: () => ipcRenderer.invoke("sticker:get"),
    drag: (phase: "start" | "move" | "end") => ipcRenderer.send("sticker:drag", phase),
    zoom: (steps: number) => ipcRenderer.send("sticker:zoom", steps),
    opacity: (steps: number) => ipcRenderer.send("sticker:opacity", steps),
    menu: () => ipcRenderer.send("sticker:menu"),
    close: () => ipcRenderer.send("sticker:close")
  },
  clips: {
    list: () => ipcRenderer.invoke("clips:list"),
    choose: (id: string) => ipcRenderer.invoke("clips:choose", id),
    remove: (id: string) => ipcRenderer.send("clips:remove", id),
    clear: () => ipcRenderer.send("clips:clear"),
    close: () => ipcRenderer.send("clips:close"),
    onOpen: (handler: () => void) => subscribe("clips:open", handler),
    onChange: (handler: () => void) => subscribe("clips:changed", handler)
  },
  notes: {
    list: (trashed = false) => ipcRenderer.invoke("notes:list", trashed),
    get: (id: string) => ipcRenderer.invoke("notes:get", id),
    create: (input: unknown) => ipcRenderer.invoke("notes:create", input),
    update: (id: string, patch: unknown) => ipcRenderer.invoke("notes:update", id, patch),
    remove: (id: string) => ipcRenderer.invoke("notes:remove", id),
    restore: (id: string) => ipcRenderer.invoke("notes:restore", id),
    purge: (id: string) => ipcRenderer.invoke("notes:purge", id),
    emptyTrash: () => ipcRenderer.invoke("notes:emptyTrash"),
    discardIfEmpty: (id: string) => ipcRenderer.invoke("notes:discardIfEmpty", id),
    closeSticky: (id: string) => ipcRenderer.invoke("notes:closeSticky", id),
    showSticky: (id: string) => ipcRenderer.invoke("notes:showSticky", id),
    openMenu: (anchor: { x: number; y: number }) => ipcRenderer.invoke("notes:openMenu", anchor),
    menuSize: (height: number) => ipcRenderer.invoke("notes:menuSize", height),
    menuDone: (action?: string) => ipcRenderer.invoke("notes:menuDone", action),
    arrange: (layout: string) => ipcRenderer.invoke("notes:arrange", layout),
    putBack: () => ipcRenderer.invoke("notes:putBack"),
    canPutBack: () => ipcRenderer.invoke("notes:canPutBack"),
    onCommand: (handler: (command: unknown) => void) => subscribe("notes:command", handler),
    openInApp: (id: string) => ipcRenderer.invoke("notes:openInApp", id),
    labels: () => ipcRenderer.invoke("notes:labels"),
    saveLabel: (label: unknown) => ipcRenderer.invoke("notes:saveLabel", label),
    deleteLabel: (id: string) => ipcRenderer.invoke("notes:deleteLabel", id),
    desktop: () => ipcRenderer.invoke("notes:desktop"),
    setHidden: (hidden: boolean) => ipcRenderer.invoke("notes:setHidden", hidden),
    onDesktop: (handler: (state: unknown) => void) => subscribe("notes:desktop", handler),
    dragStart: () => ipcRenderer.invoke("notes:dragStart"),
    dragEnd: () => ipcRenderer.invoke("notes:dragEnd"),
    front: () => ipcRenderer.invoke("notes:front"),
    onChange: (handler: (change: { id?: string }) => void) => subscribe("notes:changed", handler)
  },
  media: {
    get: () => ipcRenderer.invoke("media:get"),
    update: (patch: unknown) => ipcRenderer.invoke("media:update", patch),
    onChange: (handler: (settings: unknown) => void) => subscribe("media:changed", handler)
  },
  recorder: {
    state: () => ipcRenderer.invoke("rec:state"),
    start: (kind: "screen" | "audio") => ipcRenderer.invoke("rec:start", kind),
    command: (command: string) => ipcRenderer.invoke("rec:command", command),
    files: () => ipcRenderer.invoke("rec:files"),
    folder: () => ipcRenderer.invoke("rec:folder"),
    chooseFolder: () => ipcRenderer.invoke("rec:chooseFolder"),
    open: (file: string) => ipcRenderer.invoke("rec:open", file),
    reveal: (file: string) => ipcRenderer.invoke("rec:reveal", file),
    rename: (file: string, name: string) => ipcRenderer.invoke("rec:rename", file, name),
    remove: (file: string) => ipcRenderer.invoke("rec:delete", file),
    onState: (handler: (state: unknown) => void) => subscribe("rec:state", handler),
    onFiles: (handler: () => void) => subscribe("rec:files", handler),
    // For the recording bar only.
    job: () => ipcRenderer.invoke("rec:job"),
    event: (event: unknown) => ipcRenderer.send("rec:event", event),
    chunk: (chunk: Uint8Array, position: number) => ipcRenderer.send("rec:chunk", chunk, position),
    finish: (format: string) => ipcRenderer.invoke("rec:finish", format),
    abort: () => ipcRenderer.send("rec:abort"),
    restart: () => ipcRenderer.send("rec:restart"),
    close: () => ipcRenderer.send("rec:close"),
    barSize: (width: number) => ipcRenderer.send("rec:barSize", width),
    edit: (file: string) => ipcRenderer.send("rec:edit", file),
    onCommand: (handler: (command: string) => void) => subscribe("rec:command", handler)
  },
  updates: {
    status: () => ipcRenderer.invoke("updates:status"),
    check: () => ipcRenderer.invoke("updates:check"),
    download: () => ipcRenderer.invoke("updates:download"),
    install: () => ipcRenderer.invoke("updates:install"),
    set: (patch: unknown) => ipcRenderer.invoke("updates:set", patch),
    chooseFolder: () => ipcRenderer.invoke("updates:chooseFolder"),
    onStatus: (handler: (status: unknown) => void) => subscribe("updates:status", handler)
  },
  lock: {
    state: () => ipcRenderer.invoke("lock:state"),
    lock: () => ipcRenderer.invoke("lock:lock"),
    unlock: (pin: string) => ipcRenderer.invoke("lock:unlock", pin),
    setPin: (current: string, next: string) => ipcRenderer.invoke("lock:setPin", current, next),
    removePin: (current: string) => ipcRenderer.invoke("lock:removePin", current),
    onState: (handler: (state: unknown) => void) => subscribe("lock:state", handler),
    onAsk: (handler: () => void) => subscribe("lock:ask", handler)
  },
  otp: {
    list: () => ipcRenderer.invoke("otp:list"),
    addText: (text: string) => ipcRenderer.invoke("otp:addText", text),
    add: (account: unknown) => ipcRenderer.invoke("otp:add", account),
    update: (id: string, patch: unknown) => ipcRenderer.invoke("otp:update", id, patch),
    remove: (id: string) => ipcRenderer.invoke("otp:remove", id),
    order: (ids: string[]) => ipcRenderer.invoke("otp:order", ids),
    copy: (id: string) => ipcRenderer.invoke("otp:copy", id),
    next: (id: string) => ipcRenderer.invoke("otp:next", id),
    link: (id: string, pin: string) => ipcRenderer.invoke("otp:link", id, pin),
    backup: (password: string, pin: string) => ipcRenderer.invoke("otp:backup", password, pin),
    importFile: () => ipcRenderer.invoke("otp:import"),
    unlockImport: (password: string) => ipcRenderer.invoke("otp:unlockImport", password),
    onChange: (handler: () => void) => subscribe("otp:changed", handler)
  },
  qr: {
    scan: () => ipcRenderer.invoke("qr:scan"),
    copy: (png: Uint8Array) => ipcRenderer.invoke("qr:copy", png),
    save: (kind: "png" | "svg", data: Uint8Array) => ipcRenderer.invoke("qr:save", kind, data)
  },
  ai: {
    state: () => ipcRenderer.invoke("ai:state"),
    set: (patch: unknown) => ipcRenderer.invoke("ai:set", patch),
    test: () => ipcRenderer.invoke("ai:test"),
    rewrite: (run: string, tool: string, text: string, options: unknown) => ipcRenderer.invoke("ai:rewrite", run, tool, text, options),
    stop: (run: string) => ipcRenderer.invoke("ai:stop", run),
    saveAssistant: (assistant: unknown) => ipcRenderer.invoke("ai:saveAssistant", assistant),
    removeAssistant: (id: string) => ipcRenderer.invoke("ai:removeAssistant", id),
    chats: () => ipcRenderer.invoke("ai:chats"),
    chat: (id: string) => ipcRenderer.invoke("ai:chat", id),
    ask: (id: string | null, text: string, assistantId: string) => ipcRenderer.invoke("ai:ask", id, text, assistantId),
    answer: (run: string, id: string) => ipcRenderer.invoke("ai:answer", run, id),
    renameChat: (id: string, title: string) => ipcRenderer.invoke("ai:renameChat", id, title),
    removeChat: (id: string) => ipcRenderer.invoke("ai:removeChat", id),
    onDelta: (handler: (piece: unknown) => void) => subscribe("ai:delta", handler),
    onChanged: (handler: (state: unknown) => void) => subscribe("ai:changed", handler),
    onChats: (handler: (chats: unknown) => void) => subscribe("ai:chatsChanged", handler)
  },
  net: {
    state: () => ipcRenderer.invoke("net:state"),
    details: () => ipcRenderer.invoke("net:details"),
    set: (patch: unknown) => ipcRenderer.invoke("net:set", patch),
    clear: () => ipcRenderer.invoke("net:clear"),
    copyIp: () => ipcRenderer.invoke("net:copyIp"),
    onChange: (handler: (state: unknown) => void) => subscribe("net:changed", handler)
  },
  veditor: {
    choose: () => ipcRenderer.invoke("ved:choose"),
    open: (file: string) => ipcRenderer.invoke("ved:open", file),
    /** The place on disk of a file dropped onto the page. */
    pathOf: (file: File) => webUtils.getPathForFile(file),
    read: (file: string, offset: number, length: number) => ipcRenderer.invoke("ved:read", file, offset, length),
    close: (file: string) => ipcRenderer.invoke("ved:close", file),
    begin: (file: string) => ipcRenderer.invoke("ved:begin", file),
    chunk: (chunk: Uint8Array, position: number) => ipcRenderer.send("ved:chunk", chunk, position),
    finish: () => ipcRenderer.invoke("ved:finish"),
    cancel: () => ipcRenderer.invoke("ved:cancel"),
    reveal: (file: string) => ipcRenderer.invoke("ved:reveal", file)
  },
  transcriber: {
    state: () => ipcRenderer.invoke("stt:state"),
    start: () => ipcRenderer.invoke("stt:start"),
    stop: () => ipcRenderer.invoke("stt:stop"),
    pause: (paused: boolean) => ipcRenderer.invoke("stt:pause", paused),
    transcribeFile: (file: string) => ipcRenderer.invoke("stt:file", file),
    cancelFile: () => ipcRenderer.invoke("stt:cancelFile"),
    list: (query?: string) => ipcRenderer.invoke("stt:list", query ?? ""),
    get: (id: string) => ipcRenderer.invoke("stt:get", id),
    rename: (id: string, title: string) => ipcRenderer.invoke("stt:rename", id, title),
    remove: (id: string) => ipcRenderer.invoke("stt:delete", id),
    exportText: (id: string) => ipcRenderer.invoke("stt:export", id),
    liveCaptions: () => ipcRenderer.invoke("stt:liveCaptions"),
    onState: (handler: (state: unknown) => void) => subscribe("stt:state", handler),
    onChange: (handler: (change: { id?: string }) => void) => subscribe("stt:changed", handler),
    // For the hidden window that listens to the microphone.
    listenReady: () => ipcRenderer.invoke("stt:listenReady"),
    audio: (samples: Float32Array) => ipcRenderer.send("stt:audio", samples),
    listenError: (message: string) => ipcRenderer.send("stt:listenError", message),
    fileAudio: (result: unknown) => ipcRenderer.send("stt:fileAudio", result),
    onListen: (handler: (command: unknown) => void) => subscribe("stt:listen", handler),
    // For the captions panel.
    captionsReady: () => ipcRenderer.invoke("stt:captionsReady"),
    captionAction: (action: string) => ipcRenderer.send("stt:captionAction", action),
    onCaption: (handler: (event: unknown) => void) => subscribe("stt:caption", handler)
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
