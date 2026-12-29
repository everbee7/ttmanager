import { mutedBadge, mutedIcon } from "./stateIcons";
import { Ai } from "./ai";
import { Updater } from "./updater";
import { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, nativeTheme, powerMonitor, shell } from "electron";
import path from "node:path";
import fs from "node:fs";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import { AlertWindows } from "./alerts";
import { Alarms } from "./alarms";
import { type Alarm } from "./alarmTime";
import { ActivityTracker } from "./worklog";
import { BREAK_RESET_MS, IntervalReminderScheduler, type IntervalReminder, type PresenceSnapshot } from "./intervalReminders";
import { CountdownTimer, type TimerState } from "./timer";
import { DataTransfer, stripRendererPaths } from "./dataTransfer";
import { WindowTools, type WindowToolsConfig } from "./windowTools";
import { ScreenOverlay } from "./screenOverlay";
import { Stickers } from "./stickers";
import { ClipboardHistory } from "./clipboardHistory";
import { ColorHistory } from "./colorHistory";
import { StickyNotes } from "./stickyNotes";
import { MediaSettingsStore } from "./mediaSettings";
import { DisplayMedia } from "./displayMedia";
import { Recorder } from "./recorder";
import { Transcriber } from "./transcriber";
import { VideoEditor } from "./videoEditor";
import { AppLock } from "./appLock";
import { Authenticator } from "./authenticator";
import { NetMonitor } from "./netMonitor";
import { QrTools } from "./qrTools";

type ApiRequest = { type: string; payload?: unknown };
type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
type ReminderEvent = { id: string; title: string; body: string; ownerType: string; ownerId: string; eventType: string; remindAtUtc: string };
type NotificationSettings = {
  notificationsEnabled?: boolean;
  periodNotifications?: boolean;
  taskNotifications?: boolean;
  quietHoursEnabled?: boolean;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  intervalReminders?: IntervalReminder[];
  alarms?: Alarm[];
  hideAlertsFromCapture?: boolean;
  activityTrackingEnabled?: boolean;
  activityIdleMinutes?: number;
  windowTools?: WindowToolsConfig;
};

const PRESENCE_TICK_MS = 15_000;
let appSettings: NotificationSettings = {};
let presenceTimer: NodeJS.Timeout | null = null;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let goProcess: ChildProcessWithoutNullStreams | null = null;
let apiBaseUrl = "";
let sessionToken = "";
let allowQuit = false;
let schedulerTimer: NodeJS.Timeout | null = null;
let schedulerEnabled = true;
let notificationsPaused = false;
let notificationsPausedUntil = 0;
let schedulerSessionStartUtc = new Date().toISOString();
let screenLocked = false;
let systemSuspended = false;

const alerts = new AlertWindows({
  iconPath: () => appIconPath(),
  hideFromCapture: () => appSettings.hideAlertsFromCapture !== false,
  isQuitting: () => allowQuit
});

const alarms = new Alarms({
  backend: requestBackend,
  createWindow: createToolWindow,
  isMain: (event) => isMainWindow(event),
  hideFromCapture: () => appSettings.hideAlertsFromCapture !== false,
  changed: (list) => {
    sendToMain("alarms:changed", list);
    updateTrayTooltip();
  },
  log: (message) => logMessage(message)
});

const activityTracker = new ActivityTracker(
  () => ({ enabled: appSettings.activityTrackingEnabled !== false, idleMinutes: appSettings.activityIdleMinutes ?? 10 }),
  async (session) => (await requestBackend({ type: "activity.record", payload: session })).ok,
  PRESENCE_TICK_MS
);

const screenOverlay = new ScreenOverlay(createToolWindow);
const stickers = new Stickers(createToolWindow, () => windowTools.hideFromCapture());
const clipHistory = new ClipboardHistory(requestBackend, createToolWindow, {
  enabled: () => windowTools.clipboardHistoryEnabled(),
  hideFromCapture: () => windowTools.hideFromCapture()
});
const colorHistory = new ColorHistory(() => app.getPath("userData"), (colors) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("colors:changed", colors);
});
const stickyNotes = new StickyNotes(requestBackend, createToolWindow, {
  dataDir: () => app.getPath("userData"),
  desktopChanged: (state) => {
    sendToMain("notes:desktop", state);
    createTrayMenu();
  },
  hideFromCapture: () => windowTools.hideFromCapture(),
  notifyMain: (payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("notes:changed", payload);
  },
  isMain: (event) => Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender.id === mainWindow.webContents.id),
  openInApp: (id) => {
    showMainWindow();
    mainWindow?.webContents.send("app:navigate", `/notes?id=${encodeURIComponent(id)}`);
  },
  isQuitting: () => allowQuit
});
const sendToMain = (channel: string, payload: unknown) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
};
const isMainWindow = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender.id === mainWindow.webContents.id);
const mediaSettings = new MediaSettingsStore(() => app.getPath("userData"), (settings) => {
  sendToMain("media:changed", settings);
  transcriber.onSettings(settings);
});
const displayMedia = new DisplayMedia();
const recorder = new Recorder({
  createWindow: createToolWindow,
  overlay: screenOverlay,
  displayMedia,
  settings: mediaSettings,
  notify: (channel, payload) => {
    sendToMain(channel, payload);
    if (channel === "rec:state") {
      createTrayMenu();
      stepAsideForRecording(payload as { status?: string; kind?: string | null });
    }
  },
  isMain: isMainWindow,
  mainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
  windows: async () => {
    const response = await requestBackend<{ windows: Array<{ x: number; y: number; width: number; height: number }> }>({ type: "window.rects" });
    return response.ok && Array.isArray(response.data.windows) ? response.data.windows : [];
  },
  edit: (file) => {
    showMainWindow();
    mainWindow?.webContents.send("app:navigate", `/veditor?file=${encodeURIComponent(file)}`);
  }
});
const videoEditor = new VideoEditor({
  isMain: isMainWindow,
  mainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
  recordingsFolder: () => recorder.recordingsFolder(),
  saved: (file) => recorder.adopt(file)
});
let trayListening = false;
let updateWaiting = false;
const transcriber: Transcriber = new Transcriber({
  createWindow: createToolWindow,
  backend: requestBackend,
  settings: mediaSettings,
  displayMedia,
  notify: (channel, payload) => {
    sendToMain(channel, payload);
    // The tray menu only says whether it listens.
    if (channel === "stt:state" && transcriber.isListening() !== trayListening) createTrayMenu();
  },
  isMain: isMainWindow,
  mainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
  openTranscript: (id) => {
    showMainWindow();
    mainWindow?.webContents.send("app:navigate", id ? `/transcripts?id=${encodeURIComponent(id)}` : "/transcripts");
  },
  knownFile: (file) => recorder.knownFile(file),
  modelsDir: () => path.join(app.getAppPath(), "resources", "models"),
  log: (message) => logMessage(message)
});
const appLock = new AppLock({
  dataDir: () => app.getPath("userData"),
  isMain: isMainWindow,
  changed: (state) => {
    sendToMain("lock:state", state);
    stickyNotes.setLocked(state.locked);
    createTrayMenu();
    if (!state.locked) windowTools.unlocked();
  }
});
const authenticator = new Authenticator({
  dataDir: () => app.getPath("userData"),
  isMain: isMainWindow,
  window: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
  locked: () => appLock.isLocked(),
  checkPin: (pin) => appLock.confirm(pin),
  copied: (code) => clipHistory.leaveOut(code),
  changed: () => sendToMain("otp:changed", null)
});
const ai = new Ai({ dataDir: () => app.getPath("userData"), isMain: isMainWindow, locked: () => appLock.isLocked(), send: (channel, payload) => sendToMain(channel, payload) });
let internetDown = false;
const netMonitor = new NetMonitor({
  dataDir: () => app.getPath("userData"),
  isMain: isMainWindow,
  changed: (state) => {
    sendToMain("net:changed", state);
    if ((state.status === "offline") !== internetDown) {
      internetDown = state.status === "offline";
      updateTrayTooltip();
    }
  },
  turned: (online, downMs) => {
    if (netMonitor.state().settings.alert && !notificationsPaused) windowTools.say(online ? "online" : "offline", online ? `Back online · ${formatDuration(downMs)}` : "No internet");
  }
});
new QrTools({ isMain: isMainWindow, window: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null), scan: () => void scanBehindApp() });

/** Scans what the app's own window covers: it steps aside, and comes back when the scan is over. */
async function scanBehindApp() {
  const window = mainWindow;
  if (!window || window.isDestroyed()) return;
  const covering = window.isVisible() && !window.isMinimized();
  if (covering) {
    window.hide();
    await new Promise((resolve) => setTimeout(resolve, 280));
  }
  const done = await windowTools.scanQr();
  if (!covering || window.isDestroyed()) return;
  // A page that was opened stays in front.
  if (done === "open") window.minimize();
  else showMainWindow();
}

const updater = new Updater({
  dataDir: () => app.getPath("userData"),
  publicKey: () => fs.readFileSync(path.join(app.getAppPath(), "resources", "update-public-key.pem"), "utf8"),
  isMain: isMainWindow,
  mainWindow: () => mainWindow,
  notify: (status) => {
    sendToMain("updates:status", status);
    // The tray offers the restart as soon as an update is waiting.
    if ((status.state === "ready") !== updateWaiting) {
      updateWaiting = status.state === "ready";
      createTrayMenu();
    }
  },
  quit: () => void quitApp(),
  log: (message) => logMessage(message)
});
const speech = { toggleTranscription: () => transcriber.toggle(), toggleLiveCaptions: () => transcriber.toggleLiveCaptions() };
const windowTools: WindowTools = new WindowTools(requestBackend, { overlay: screenOverlay, stickers, clips: clipHistory, colors: colorHistory, notes: stickyNotes, toggleApp: () => toggleMainWindow(), recorder, speech, locked: () => appLock.isLocked(), lock: () => appLock.lock().locked, askPin: () => { showMainWindow(); sendToMain("lock:ask", null); }, openApp: () => showMainWindow(), addOtp, showOtp: () => { showMainWindow(); sendToMain("app:navigate", "/authenticator"); } });

function addOtp(text: string) {
  const { added, already } = authenticator.addText(text);
  sendToMain("app:navigate", "/authenticator");
  if (!added) return already === 1 ? "Already in Authenticator" : "All of them are in Authenticator";
  return added === 1 ? "Added to Authenticator" : `${added} accounts added`;
}

// For driving the tools from a debugger during development; nothing in the app reads it.
if (process.env.TTMANAGER_DEBUG) Object.assign(globalThis, { __tt: { windowTools, screenOverlay, stickers, clipHistory, colorHistory, stickyNotes, recorder, mediaSettings, transcriber, updater, alarms, authenticator, netMonitor, ai } });

const intervalReminders = new IntervalReminderScheduler((reminder) => showIntervalReminder(reminder));

const countdownTimer = new CountdownTimer(
  (state) => showTimerFinished(state),
  (state) => broadcastTimer(state)
);

function traceStartup(message: string) {
  try {
    const fs = require("node:fs");
    const dir = app.isReady() ? app.getPath("userData") : path.join(process.env.APPDATA ?? process.cwd(), "ttmanager");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "startup-trace.log"), `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Startup tracing must not affect app startup.
  }
}

function logStartupError(error: unknown) {
  try {
    const message = error instanceof Error ? `${error.stack ?? error.message}` : String(error);
    require("node:fs").appendFileSync(path.join(app.getPath("userData"), "startup-error.log"), `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Logging must never become the reason startup fails.
  }
}

function logMessage(message: string) {
  try {
    require("node:fs").appendFileSync(path.join(app.getPath("userData"), "startup-error.log"), `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Ignore logging failures.
  }
}

process.on("uncaughtException", logStartupError);
process.on("unhandledRejection", logStartupError);

traceStartup("main loaded");
const gotLock = app.requestSingleInstanceLock();
traceStartup(`single instance lock: ${gotLock}`);
if (!gotLock) app.quit();

const appId = "com.local.ttmanager";
app.setAppUserModelId(appId);
app.disableHardwareAcceleration();
// Scrollbars that float over the content and fade when idle, instead of a fixed bar.
app.commandLine.appendSwitch("enable-features", "OverlayScrollbar,FluentOverlayScrollbar");

function createWindow(show = true) {
  traceStartup(`createWindow show=${show}`);
  mainWindow = new BrowserWindow({
    width: 1340,
    height: 840,
    minWidth: 1100,
    minHeight: 700,
    show,
    title: "TT Manager",
    icon: appIconPath(),
    backgroundColor: "#080a12",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true
    }
  });

  mainWindow.on("close", (event) => {
    if (!allowQuit) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
  // Links in task content open in the default browser, never inside the app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (url.startsWith("file:") || (devUrl && url.startsWith(devUrl))) return;
    event.preventDefault();
    if (/^(https?:|mailto:)/i.test(url)) void shell.openExternal(url);
  });
  mainWindow.webContents.on("did-fail-load", (_event, code, description, url) => {
    logMessage(`did-fail-load ${code} ${description} ${url}`);
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    logMessage(`render-process-gone ${JSON.stringify(details)}`);
  });
  mainWindow.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    logMessage(`renderer-console level=${level} ${sourceId}:${line} ${message}`);
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) void mainWindow.loadURL(devUrl);
  else void mainWindow.loadFile(path.join(app.getAppPath(), "apps/desktop/renderer/dist/index.html"));
  updateStateIcons();
}

/** Loads one of the app's own pages (a route of the renderer) into a window. */
function loadRoute(win: BrowserWindow, route: string) {
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) return win.loadURL(`${devUrl}#${route}`);
  return win.loadFile(path.join(app.getAppPath(), "apps/desktop/renderer/dist/index.html"), { hash: route });
}

/** Small tool windows (screen overlay, pinned screenshots, clipboard list) share the app's pages and bridge. */
function createToolWindow(options: Electron.BrowserWindowConstructorOptions, route: string) {
  const win = new BrowserWindow({
    ...options,
    icon: appIconPath(),
    webPreferences: { ...options.webPreferences, preload: path.join(__dirname, "preload.cjs"), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true }
  });
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.on("render-process-gone", (_event, details) => logMessage(`tool-window-gone ${route} ${JSON.stringify(details)}`));
  void loadRoute(win, route).catch((error) => logMessage(`tool-window-load ${route} ${String(error)}`));
  return win;
}

function createTray() {
  traceStartup("createTray");
  tray = new Tray(trayImageForState());
  tray.setToolTip("TT Manager");
  createTrayMenu();
  tray.on("double-click", showMainWindow);
  updateStateIcons();
}

function appIconPath() {
  return path.join(app.getAppPath(), "resources", "icons", "icon.ico");
}

function trayIconPath() {
  return path.join(app.getAppPath(), "resources", "icons", "icon.png");
}

function createTrayMenu() {
  if (!tray) return;
  trayListening = transcriber.isListening();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open", click: () => showMainWindow() },
    ...(updater.waiting() ? [{ label: `Restart and update to ${updater.waiting()}`, click: () => void updater.install() }] : []),
    ...(recorder.isBusy()
      ? [{ label: "Stop recording", click: () => void recorder.toggle("screen") }]
      : [
          { label: "Record screen", click: () => void recorder.start("screen").catch(() => undefined) },
          { label: "Record audio", click: () => void recorder.start("audio").catch(() => undefined) }
        ]),
    { label: trayListening ? "Stop transcribing" : "Transcribe", click: () => void transcriber.toggle() },
    ...(stickyNotes.count() && !appLock.isLocked() ? [{ label: stickyNotes.desktop().hidden ? "Show notes" : "Hide notes", click: () => void stickyNotes.toggleAll() }] : []),
    ...(stickyNotes.count() && !appLock.isLocked() && !stickyNotes.desktop().hidden ? [{
      label: "Arrange notes",
      submenu: [
        { label: "Column on the right", click: () => void stickyNotes.arrange("right") },
        { label: "Column on the left", click: () => void stickyNotes.arrange("left") },
        { label: "Row along the top", click: () => void stickyNotes.arrange("top") },
        { label: "Grid", click: () => void stickyNotes.arrange("grid") },
        { label: "Cascade", click: () => void stickyNotes.arrange("cascade") },
        ...(stickyNotes.canPutBack() ? [{ type: "separator" as const }, { label: "Put notes back", click: () => void stickyNotes.putBack() }] : [])
      ]
    }] : []),
    ...(appLock.state().hasPin && !appLock.isLocked() ? [{ label: "Lock", click: () => void appLock.lock() }] : []),
    { label: notificationsPaused ? "Unmute alerts" : "Mute alerts", click: () => { notificationsPaused = !notificationsPaused; notificationsPausedUntil = 0; createTrayMenu(); updateStateIcons(); } },
    { type: "separator" },
    { label: "Quit", click: () => void quitApp() }
  ]));
  updateStateIcons();
}

function updateStateIcons() {
  tray?.setImage(trayImageForState());
  updateTrayTooltip();
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setOverlayIcon(notificationsPaused ? mutedOverlayIcon() : null, notificationsPaused ? "Alerts muted" : "");
}

function trayImageForState() {
  if (!notificationsPaused) return nativeImage.createFromPath(trayIconPath());
  return mutedTrayIcon();
}

function mutedTrayIcon() {
  return mutedIcon(nativeImage.createFromPath(trayIconPath()));
}

function mutedOverlayIcon() {
  return mutedBadge();
}

let asideForRecording = false;
/** The app's own window is not part of a screen recording: it leaves the screen while one runs and comes back after. */
function stepAsideForRecording(state: { status?: string; kind?: string | null }) {
  const running = state.kind === "screen" && (state.status === "countdown" || state.status === "recording" || state.status === "paused" || state.status === "saving");
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (running && !asideForRecording && mainWindow.isVisible() && !mainWindow.isMinimized()) {
    asideForRecording = true;
    mainWindow.hide();
  } else if (!running && asideForRecording) {
    asideForRecording = false;
    if (!mainWindow.isVisible()) mainWindow.showInactive();
  }
}

function showMainWindow() {
  asideForRecording = false;
  if (!mainWindow) createWindow(true);
  if (mainWindow?.isMinimized()) mainWindow.restore();
  mainWindow?.show();
  mainWindow?.focus();
  updateStateIcons();
}

/** The open-app hotkey: bring the app to the front, or put it away when it is already in front. */
function toggleMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized() && mainWindow.isFocused()) {
    mainWindow.minimize();
    return;
  }
  showMainWindow();
}

function serviceExePath() {
  if (process.env.VITE_DEV_SERVER_URL) return "go";
  return path.join(process.resourcesPath, "bin", "ttmanager-service.exe");
}

function serviceDataDir() {
  if (process.env.TTMANAGER_DATA_DIR) return process.env.TTMANAGER_DATA_DIR;
  const appData = process.env.APPDATA;
  if (appData) return path.join(appData, "ttmanager");
  return path.join(app.getPath("appData"), "ttmanager");
}

function startGoService() {
  traceStartup("startGoService");
  sessionToken = crypto.randomBytes(32).toString("hex");
  const port = 39000 + crypto.randomInt(2000);
  apiBaseUrl = `http://127.0.0.1:${port}`;
  const args = process.env.VITE_DEV_SERVER_URL
    ? ["run", "./core/cmd/ttmanager-service", `--port=${port}`, `--token=${sessionToken}`]
    : [`--port=${port}`, `--token=${sessionToken}`];
  goProcess = spawn(serviceExePath(), args, {
    cwd: process.env.VITE_DEV_SERVER_URL ? app.getAppPath() : undefined,
    windowsHide: true,
    env: {
      ...process.env,
      TTMANAGER_DATA_DIR: serviceDataDir(),
      MONGODB_URI: process.env.MONGODB_URI ?? "mongodb://localhost:27017",
      MONGODB_DB_NAME: process.env.MONGODB_DB_NAME ?? "ttmanager"
    }
  });
  goProcess.on("error", logStartupError);
  goProcess.on("exit", () => {
    goProcess = null;
    if (!allowQuit) setTimeout(startGoService, 1500);
  });
}

function requestBackend<T>(request: ApiRequest, timeoutMs = 5000): Promise<ApiResponse<T>> {
  return new Promise((resolve) => {
    const body = JSON.stringify(request);
    const req = http.request(`${apiBaseUrl}/rpc`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
        "x-session-token": sessionToken
      },
      timeout: timeoutMs
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      res.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          resolve({ ok: false, error: { code: "BAD_RESPONSE", message: "The local service sent an invalid response." } });
        }
      });
    });
    // The timeout option only emits an event; abort the request ourselves.
    req.on("timeout", () => req.destroy(new Error("The local service took too long to respond.")));
    req.on("error", (error) => resolve({ ok: false, error: { code: "SERVICE_UNAVAILABLE", message: error.message } }));
    req.write(body);
    req.end();
  });
}

async function pollReminders() {
  if (notificationsPausedUntil && Date.now() > notificationsPausedUntil) {
    notificationsPaused = false;
    notificationsPausedUntil = 0;
    createTrayMenu();
  }
  await refreshSettings();
  if (!schedulerEnabled || notificationsPaused) return;
  const settings = appSettings;
  if (!shouldPollNotifications(settings)) return;
  const response = await requestBackend<ReminderEvent[]>({ type: "reminders.due", payload: { sinceUtc: schedulerSessionStartUtc } });
  if (!response.ok) return;
  for (const event of response.data) {
    if (!shouldShowReminderType(event, settings)) continue;
    showAlarm(event);
  }
}

function showAlarm(event: ReminderEvent) {
  const due = new Date(event.remindAtUtc);
  const dueText = Number.isNaN(due.getTime()) ? "" : due.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit", month: "short", day: "numeric" });
  alerts.show({
    key: `event:${event.id}`,
    eyebrow: "TT Manager Alarm",
    kind: event.ownerType === "period" ? "Time period started" : "Task reminder",
    title: event.title || "TT Manager alarm",
    body: event.body || "A scheduled reminder is due.",
    meta: dueText,
    closable: false,
    actions: [
      { id: "ack", label: "Ah got it", tone: "primary" },
      { id: "open", label: "Open in app", tone: "secondary" },
      { id: "snooze", label: "Snooze 10 min", tone: "danger" }
    ]
  }, (action) => handleAlarmAction(event, action));
}

async function handleAlarmAction(event: ReminderEvent, action: string) {
  const key = `event:${event.id}`;
  if (action === "open") {
    openReminder(event);
    alerts.focus(key);
    return;
  }
  if (action === "snooze") {
    await requestBackend({ type: "reminders.snooze", payload: { id: event.id, minutes: 10 } });
    alerts.close(key);
    return;
  }
  if (action === "ack") {
    await requestBackend({ type: "reminders.sent", payload: { id: event.id } });
    alerts.close(key);
  }
}

function showIntervalReminder(reminder: IntervalReminder) {
  const key = `interval:${reminder.id}`;
  alerts.show({
    key,
    eyebrow: "TT Manager Reminder",
    kind: (reminder.maxIntervalMinutes ?? 0) > reminder.intervalMinutes ? `Every ${reminder.intervalMinutes}–${reminder.maxIntervalMinutes} min` : `Every ${formatMinutes(reminder.intervalMinutes)}`,
    title: reminder.title,
    body: reminder.message,
    meta: new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
    mark: "↻",
    closable: true,
    actions: [
      { id: "done", label: "Done", tone: "primary" },
      { id: "snooze", label: "Snooze 5 min", tone: "secondary" },
      { id: "open", label: "Settings", tone: "secondary" }
    ]
  }, (action) => {
    if (action === "open") {
      showMainWindow();
      mainWindow?.webContents.send("app:navigate", "/reminders");
      alerts.focus(key);
      return;
    }
    if (action === "snooze") intervalReminders.snooze(reminder.id, 5);
    else intervalReminders.acknowledge(reminder.id);
    alerts.close(key);
  });
}

function showTimerFinished(state: TimerState) {
  const key = "timer";
  alerts.show({
    key,
    eyebrow: "TT Manager Timer",
    kind: `${formatDuration(state.durationMs)} timer`,
    title: state.label || "Time is up",
    body: "",
    meta: new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
    mark: "⏱",
    closable: true,
    beeps: 3,
    actions: [
      { id: "done", label: "Done", tone: "primary" },
      { id: "plus5", label: "+5 min", tone: "secondary" },
      { id: "restart", label: "Restart", tone: "secondary" }
    ]
  }, (action) => {
    if (action === "plus5") countdownTimer.add(5 * 60_000);
    else if (action === "restart") countdownTimer.start(state.durationMs, state.label);
    else countdownTimer.reset();
    alerts.close(key);
  });
}

function broadcastTimer(state: TimerState) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("timer:state", state);
  updateTrayTooltip(state);
}

function updateTrayTooltip(state = countdownTimer.get()) {
  if (!tray) return;
  const base = notificationsPaused ? "TT Manager - alerts muted" : "TT Manager";
  const lines = [base];
  if (state.status === "running" && state.endsAtMs) {
    const ends = new Date(state.endsAtMs).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    lines.push(`Timer${state.label ? ` "${state.label.slice(0, 30)}"` : ""} ends at ${ends}`);
  }
  const alarm = alarms.next();
  if (alarm?.nextMs) lines.push(`Alarm ${new Date(alarm.nextMs).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}`);
  if (internetDown) lines.push("No internet");
  tray.setToolTip(lines.join("\n"));
}

function formatMinutes(minutes: number) {
  if (minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? "" : "s"}`;
  return `${minutes} min`;
}

function formatDuration(ms: number) {
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h ? `${h}h` : "", m ? `${m}m` : "", s || (!h && !m) ? `${s}s` : ""].filter(Boolean).join(" ");
}

async function refreshSettings() {
  const response = await requestBackend<NotificationSettings>({ type: "settings.get" });
  if (!response.ok) return false;
  const previousHide = appSettings.hideAlertsFromCapture;
  appSettings = response.data;
  intervalReminders.setReminders(appSettings.intervalReminders ?? []);
  windowTools.apply(appSettings.windowTools);
  if (!alarms.isLoaded()) alarms.load(appSettings.alarms);
  if (previousHide !== appSettings.hideAlertsFromCapture) {
    alerts.applyCaptureProtection();
    alarms.applyCaptureProtection();
  }
  return true;
}

/** The Go service takes a few seconds to start; keep trying so reminders and hotkeys are live as soon as it is. */
async function loadInitialSettings() {
  for (let attempt = 0; attempt < 60 && !allowQuit; attempt++) {
    if (await refreshSettings()) {
      presenceTick();
      stickyNotes.setLocked(appLock.isLocked());
      void stickyNotes.restore();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

function presenceSnapshot(): PresenceSnapshot {
  const idleSeconds = powerMonitor.getSystemIdleTime();
  const locked = screenLocked || systemSuspended || powerMonitor.getSystemIdleState(60) === "locked";
  const muted = notificationsPaused || !shouldPollNotifications(appSettings);
  return { onBreak: locked || idleSeconds * 1000 >= BREAK_RESET_MS, muted };
}

function presenceTick() {
  try {
    activityTracker.tick();
    intervalReminders.tick(presenceSnapshot());
  } catch (error) {
    logStartupError(error);
  }
}

function startPresenceLoop() {
  if (presenceTimer) return;
  presenceTimer = setInterval(presenceTick, PRESENCE_TICK_MS);
  setTimeout(() => void loadInitialSettings(), 1_000);
}

function shouldPollNotifications(settings?: NotificationSettings) {
  if (settings?.notificationsEnabled === false) return false;
  if (settings?.quietHoursEnabled && isInsideQuietHours(settings.quietHoursStart ?? "22:00", settings.quietHoursEnd ?? "07:00")) return false;
  return true;
}

function shouldShowReminderType(event: ReminderEvent, settings?: NotificationSettings) {
  if (event.ownerType === "period" && settings?.periodNotifications === false) return false;
  if (event.ownerType === "task" && settings?.taskNotifications === false) return false;
  return true;
}

function isInsideQuietHours(start: string, end: string) {
  const now = new Date();
  const current = now.getHours() * 60 + now.getMinutes();
  const startMinutes = parseClockMinutes(start);
  const endMinutes = parseClockMinutes(end);
  if (startMinutes === null || endMinutes === null || startMinutes === endMinutes) return false;
  if (startMinutes < endMinutes) return current >= startMinutes && current < endMinutes;
  return current >= startMinutes || current < endMinutes;
}

function parseClockMinutes(value: string) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function openReminder(event: ReminderEvent) {
  const target = event.ownerType === "period" ? "/timeline" : "/tasks";
  showMainWindow();
  mainWindow?.webContents.send("app:navigate", target);
}

function startScheduler() {
  if (schedulerTimer) return;
  schedulerSessionStartUtc = new Date().toISOString();
  schedulerTimer = setInterval(() => void pollReminders(), 30_000);
  setTimeout(() => void pollReminders(), 3_000);
}

async function applyStartupSetting() {
  const response = await requestBackend<{ settings?: { startWithWindows?: boolean } } | any>({ type: "snapshot" });
  if (response.ok) {
    const startWithWindows = Boolean(response.data.settings?.startWithWindows);
    // A portable copy runs from a temporary folder that is gone after it exits: Windows has to start the exe itself.
    app.setLoginItemSettings({ openAtLogin: startWithWindows, path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath, args: ["--hidden"] });
  }
}

let exitWorkDone = false;

/** Save the open work session and restore changed windows before the Go service goes away (at most ~2s). */
async function finishBeforeExit() {
  if (exitWorkDone) return;
  exitWorkDone = true;
  await Promise.race([Promise.all([activityTracker.shutdown(), windowTools.restoreAll(), recorder.shutdown(), transcriber.shutdown(), videoEditor.shutdown(), stickyNotes.shutdown()]), new Promise((resolve) => setTimeout(resolve, 2000))]);
}

async function quitApp() {
  allowQuit = true;
  await finishBeforeExit();
  goProcess?.kill();
  app.quit();
}

const dataTransfer = new DataTransfer(() => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null), requestBackend);

ipcMain.handle("api:request", (_event, request: ApiRequest) => requestBackend(stripRendererPaths(request)));
ipcMain.handle("data:export", (_event, format: "json" | "csv") => dataTransfer.save(format === "csv" ? "csv" : "json"));
ipcMain.handle("data:backup", () => dataTransfer.save("backup"));
ipcMain.handle("data:restore", async () => {
  const result = await dataTransfer.restore();
  if (result.status === "restored") void refreshSettings().then((ok) => { if (ok) alarms.load(appSettings.alarms); });
  return result;
});
ipcMain.handle("data:showInFolder", (_event, filePath: string) => dataTransfer.showInFolder(filePath));
ipcMain.on("window:minimize", () => mainWindow?.minimize());
ipcMain.on("window:close", () => mainWindow?.hide());

ipcMain.handle("settings:changed", async () => {
  await refreshSettings();
  presenceTick();
});
ipcMain.handle("reminders:status", () => intervalReminders.status(presenceSnapshot()));
ipcMain.handle("reminders:test", (_event, id: string) => {
  if (typeof id === "string") intervalReminders.test(id);
});
ipcMain.handle("reminders:restart", (_event, id: string) => {
  if (typeof id !== "string") return;
  // Starting over also sets a paused reminder going again.
  intervalReminders.hold(id, false);
  intervalReminders.acknowledge(id);
});
ipcMain.handle("reminders:hold", (_event, id: string, held: boolean) => {
  if (typeof id === "string") intervalReminders.hold(id, Boolean(held));
});
ipcMain.handle("worklog:status", () => activityTracker.status());
ipcMain.handle("windowTools:state", () => ({ hotkeys: windowTools.hotkeyStates() }));
ipcMain.handle("windowTools:pause", (_event, paused: boolean) => windowTools.setPaused(Boolean(paused)));
const fromMainWindow = (event: Electron.IpcMainInvokeEvent) => Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender.id === mainWindow.webContents.id);
ipcMain.handle("colors:list", () => colorHistory.list());
ipcMain.handle("colors:add", (event, color: string) => { if (fromMainWindow(event)) colorHistory.add(String(color)); });
ipcMain.handle("colors:remove", (event, color: string) => { if (fromMainWindow(event)) colorHistory.remove(String(color)); });
ipcMain.handle("colors:clear", (event) => { if (fromMainWindow(event)) colorHistory.clear(); });
ipcMain.handle("colors:pick", (event) => { if (fromMainWindow(event)) void windowTools.pickColor(); });
ipcMain.handle("media:get", () => mediaSettings.get());
ipcMain.handle("media:update", (event, patch) => (isMainWindow(event) ? mediaSettings.update(patch) : mediaSettings.get()));
ipcMain.handle("timer:get", () => countdownTimer.get());
ipcMain.handle("timer:start", (_event, input: { durationMs: number; label?: string }) => countdownTimer.start(Number(input?.durationMs), String(input?.label ?? "")));
ipcMain.handle("timer:pause", () => countdownTimer.pause());
ipcMain.handle("timer:resume", () => countdownTimer.resume());
ipcMain.handle("timer:reset", () => countdownTimer.reset());
ipcMain.handle("timer:add", (_event, ms: number) => countdownTimer.add(Number(ms) || 0));

app.on("will-quit", () => {
  windowTools.dispose();
  screenOverlay.dispose();
  stickers.closeAll();
  clipHistory.dispose();
  stickyNotes.dispose();
  recorder.dispose();
  transcriber.dispose();
  updater.dispose();
  alarms.dispose();
  netMonitor.dispose();
  ai.dispose();
});
app.on("second-instance", showMainWindow);
app.on("before-quit", (event) => {
  allowQuit = true;
  if (exitWorkDone) return;
  event.preventDefault();
  void finishBeforeExit().then(() => {
    goProcess?.kill();
    app.quit();
  });
});
powerMonitor.on("lock-screen", () => {
  // Windows was locked: whoever unlocks the computer still needs the app's PIN.
  appLock.lock();
  screenLocked = true;
  activityTracker.onLock();
});
powerMonitor.on("unlock-screen", () => {
  screenLocked = false;
  activityTracker.onUnlock();
  presenceTick();
});
powerMonitor.on("suspend", () => {
  systemSuspended = true;
  netMonitor.suspend();
  activityTracker.onSuspend();
});
powerMonitor.on("resume", () => {
  systemSuspended = false;
  netMonitor.resume();
  activityTracker.onResume();
  alarms.tick();
  void pollReminders();
});
powerMonitor.on("shutdown", () => {
  void finishBeforeExit();
});

void app.whenReady().then(() => {
  traceStartup("whenReady");
  // The app is dark only, its title bar and system menus included.
  nativeTheme.themeSource = "dark";
  displayMedia.install();
  startGoService();
  createTray();
  createWindow(!process.argv.includes("--hidden"));
  transcriber.autoStart();
  updater.start();
  netMonitor.start();
  startScheduler();
  startPresenceLoop();
  clipHistory.start();
  void applyStartupSetting();
  traceStartup("startup complete");
});
