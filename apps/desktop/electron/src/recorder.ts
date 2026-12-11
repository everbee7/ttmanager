import { app, BrowserWindow, dialog, ipcMain, screen, shell, type IpcMainEvent, type IpcMainInvokeEvent, type Rectangle } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { DisplayMedia } from "./displayMedia";
import type { MediaSettingsStore } from "./mediaSettings";
import type { ScreenOverlay } from "./screenOverlay";

export type RecordingKind = "screen" | "audio";
type Status = "idle" | "picking" | "countdown" | "recording" | "paused" | "saving";
export type RecorderState = { status: Status; kind: RecordingKind | null; elapsedMs: number; updatedAtMs: number; micMuted: boolean; hasMic: boolean };
export type RecordingFile = { path: string; name: string; kind: "video" | "audio"; size: number; modifiedAtMs: number };
type Area = { x: number; y: number; width: number; height: number };
type Job = {
  kind: RecordingKind;
  crop: Area | null;
  /** An area over several displays: what to take from each (its own pixels) and where it goes in the picture. */
  parts?: Array<{ crop: Area; x: number; y: number }>;
  size?: { width: number; height: number };
  mic: boolean;
  micDeviceId: string;
  systemAudio: boolean;
  countdownSeconds: number;
  fps: number;
  quality: "standard" | "high";
  test?: boolean;
};
type PageEvent =
  | { type: "state"; status: "countdown" | "recording" | "paused" | "saving"; elapsedMs: number; micMuted: boolean; hasMic: boolean }
  | { type: "error"; message: string };
/** The file being written. Pieces arrive with their place in the file; `writing` ends when all of them are on disk. */
type Output = { temp: string; fd: number; bytes: number; failed: Error | null; writing: Promise<void> };
/** What the last screen recording captured, so it can be started again without choosing. */
type Launch = { job: Job; region: Rectangle | null; displayIds: number[] };
type Deps = {
  createWindow: (options: Electron.BrowserWindowConstructorOptions, route: string) => BrowserWindow;
  overlay: ScreenOverlay;
  displayMedia: DisplayMedia;
  settings: MediaSettingsStore;
  /** Tells the app's main window that the state or the list of recordings changed. */
  notify: (channel: "rec:state" | "rec:files", payload: unknown) => void;
  isMain: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean;
  mainWindow: () => BrowserWindow | null;
  /** The frames of the windows on screen, front to back, in screen pixels. */
  windows: () => Promise<Area[]>;
  /** Opens a recording in the video editor. */
  edit: (file: string) => void;
};

const BAR = { width: 396, height: 56 };
const VIDEO_EXT = new Set([".mp4", ".webm", ".mkv"]);
const AUDIO_EXT = new Set([".m4a", ".weba", ".mp3", ".wav", ".ogg"]);
const BORDER = 3;
const MAX_CHUNK = 64 * 1024 * 1024;
const MAX_FILE = 64 * 1024 * 1024 * 1024;

/**
 * Records the screen (all of it or a dragged region) or only sound, to a file.
 * A small bar that floats over the screen does the capturing and holds the
 * controls; this class picks what to record, owns the file and keeps the rest
 * of the app informed. The bar and the frame around the region are hidden
 * from capture, so they never show up in the recording itself.
 */
export class Recorder {
  private state: RecorderState = { status: "idle", kind: null, elapsedMs: 0, updatedAtMs: Date.now(), micMuted: false, hasMic: false };
  private bar: BrowserWindow | null = null;
  private frame: BrowserWindow | null = null;
  private job: Job | null = null;
  private output: Output | null = null;
  private launched: Launch | null = null;
  /** Ends when the recording that is being saved has its file. */
  private saved: Promise<unknown> = Promise.resolve();
  /** Paths the app itself listed or saved; only these may be opened, renamed or deleted from a page. */
  private known = new Set<string>();

  constructor(private deps: Deps) {
    const fromBar = (event: IpcMainEvent | IpcMainInvokeEvent) => Boolean(this.bar && !this.bar.isDestroyed() && event.sender.id === this.bar.webContents.id);
    ipcMain.handle("rec:job", (event) => (fromBar(event) ? this.job : null));
    ipcMain.on("rec:event", (event, payload: PageEvent) => { if (fromBar(event)) this.onPageEvent(payload); });
    ipcMain.on("rec:chunk", (event, chunk: Uint8Array, position: number) => { if (fromBar(event)) this.write(chunk, Number(position)); });
    ipcMain.handle("rec:finish", (event, format: string) => {
      if (!fromBar(event)) return null;
      const done = this.finish(format === "mp3" ? "mp3" : "mp4");
      this.saved = done.catch(() => undefined);
      return done;
    });
    ipcMain.on("rec:abort", (event) => { if (fromBar(event)) void this.abort(); });
    ipcMain.on("rec:restart", (event) => { if (fromBar(event)) void this.restart(); });
    ipcMain.on("rec:close", (event) => { if (fromBar(event)) this.closeWindows(); });
    ipcMain.on("rec:edit", (event, file: string) => {
      if (!fromBar(event) || !this.allowed(file)) return;
      this.deps.edit(file);
      this.closeWindows();
    });
    ipcMain.on("rec:barSize", (event, width: number) => { if (fromBar(event)) this.resizeBar(Number(width)); });

    const fromApp = (event: IpcMainEvent | IpcMainInvokeEvent) => this.deps.isMain(event) || fromBar(event);
    ipcMain.handle("rec:state", () => this.getState());
    ipcMain.handle("rec:start", (event, kind: RecordingKind) => (this.deps.isMain(event) ? this.start(kind === "audio" ? "audio" : "screen").then(() => null, (error: Error) => error.message) : null));
    ipcMain.handle("rec:command", (event, command: string) => { if (fromApp(event)) this.command(String(command)); });
    ipcMain.handle("rec:files", (event) => (this.deps.isMain(event) ? this.list() : []));
    ipcMain.handle("rec:folder", (event) => (this.deps.isMain(event) ? this.folder() : ""));
    ipcMain.handle("rec:chooseFolder", (event) => (this.deps.isMain(event) ? this.chooseFolder() : ""));
    ipcMain.handle("rec:open", (event, file: string) => (fromApp(event) && this.allowed(file) ? shell.openPath(file) : ""));
    ipcMain.handle("rec:reveal", (event, file: string) => {
      if (!fromApp(event)) return;
      if (this.allowed(file)) shell.showItemInFolder(file);
      else void shell.openPath(this.folder(true));
    });
    ipcMain.handle("rec:rename", (event, file: string, name: string) => (this.deps.isMain(event) && this.allowed(file) ? this.rename(file, String(name)) : null));
    ipcMain.handle("rec:delete", (event, file: string) => (this.deps.isMain(event) && this.allowed(file) ? this.remove(file) : false));
  }

  getState(): RecorderState {
    return { ...this.state };
  }

  isBusy() {
    return this.state.status !== "idle";
  }

  /** The record hotkeys: start when idle, otherwise finish what is running. */
  async toggle(kind: RecordingKind) {
    if (this.state.status === "idle") return this.start(kind);
    if (this.state.status === "picking") return this.deps.overlay.cancel();
    if (this.state.status === "countdown") return this.command("discard");
    this.command("stop");
  }

  togglePause() {
    if (this.state.status === "recording") this.command("pause");
    else if (this.state.status === "paused") this.command("resume");
    else return false;
    return true;
  }

  async start(kind: RecordingKind, test = false) {
    if (this.isBusy()) throw new Error("A recording is already running");
    const settings = this.deps.settings.get().recorder;
    const job: Job = {
      kind,
      crop: null,
      mic: settings.mic,
      micDeviceId: settings.micDeviceId,
      systemAudio: settings.systemAudio,
      countdownSeconds: settings.countdown ? 3 : 0,
      fps: settings.fps,
      quality: settings.quality,
      ...(test ? { test: true } : {})
    };
    if (kind === "audio" && !job.mic && !job.systemAudio) throw new Error("Turn on the microphone or computer sound first");
    // A bar still showing how the last recording ended makes way for the new one.
    this.dropBar();
    let region: Rectangle | null = null;
    let displayIds: number[] = [];
    if (kind === "screen" && !test) {
      this.setState({ status: "picking", kind });
      try {
        const windows = await Promise.race([this.deps.windows().catch(() => []), new Promise<Area[]>((resolve) => setTimeout(() => resolve([]), 700))]);
        const pick = await this.deps.overlay.pick("record", undefined, { mic: job.mic, systemAudio: job.systemAudio, windows, last: settings.lastArea }).catch(() => null);
        const parts = pick ? displayParts(pick.area) : [];
        if (!pick || !parts.length) return this.reset();
        if (pick.record) {
          job.mic = Boolean(pick.record.mic);
          job.systemAudio = Boolean(pick.record.systemAudio);
        }
        displayIds = parts.map((part) => part.displayId);
        if (parts.length > 1) {
          // Each display is captured on its own; the recording puts the pieces together.
          region = pick.bounds;
          job.parts = parts.map((part) => ({ crop: part.crop, x: part.x, y: part.y }));
          job.size = { width: pick.area.width, height: pick.area.height };
        } else if (!parts[0].whole) {
          region = pick.bounds;
          job.crop = parts[0].crop;
        }
        // The choices made in the picker are the starting point next time.
        this.deps.settings.update({ recorder: { mic: job.mic, systemAudio: job.systemAudio, ...(region ? { lastArea: region } : {}) } });
      } catch (error) {
        // Never left waiting for a choice that cannot come any more.
        this.reset();
        throw error;
      }
    }
    await this.launch({ job, region, displayIds });
  }

  /** Opens the bar, which does the recording. */
  private async launch(launch: Launch) {
    const { job, region, displayIds } = launch;
    try {
      this.job = job;
      this.launched = launch;
      this.setState({ status: "countdown", kind: job.kind });
      const area = region ?? screen.getAllDisplays().find((display) => display.id === displayIds[0])?.workArea ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
      if (region) this.showFrame(region);
      const bar = this.showBar(area, Boolean(region));
      const needsDisplay = !job.test && (job.kind === "screen" || job.systemAudio);
      if (needsDisplay) await this.deps.displayMedia.grant(bar.webContents.id, displayIds.length ? displayIds : null, job.systemAudio);
    } catch (error) {
      this.closeWindows();
      throw error;
    }
  }

  /** Throws away what was recorded and starts over with the same area and sound. */
  private async restart() {
    const launch = this.launched;
    await this.abort();
    if (launch && !this.isBusy()) await this.launch(launch).catch(() => undefined);
  }

  /**
   * Called when the app quits. The file only becomes playable when its index
   * is written at the end, so a running recording is stopped and saved first.
   */
  async shutdown() {
    // A short recording may still be entirely in the bar's memory, with no file yet.
    const live = Boolean(this.bar && !this.bar.isDestroyed() && (this.state.status === "recording" || this.state.status === "paused"));
    if (!live && !this.output) return;
    if (live && this.bar) {
      const before = this.saved;
      this.bar.webContents.send("rec:command", "stop");
      for (let waited = 0; waited < 1800 && this.saved === before; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await Promise.race([this.saved, new Promise((resolve) => setTimeout(resolve, 1800))]);
    const output = this.output;
    if (!output) return;
    // Not saved in time: the half-written file cannot be played, so it is not left behind.
    this.output = null;
    await closeOutput(output);
    await removeFile(output.temp).catch(() => undefined);
  }

  dispose() {
    for (const win of [this.bar, this.frame]) if (win && !win.isDestroyed()) win.destroy();
  }

  private command(command: string) {
    if (!["pause", "resume", "stop", "discard", "toggleMic", "restart"].includes(command)) return;
    if (this.state.status === "picking") {
      if (command === "stop" || command === "discard") this.deps.overlay.cancel();
      return;
    }
    if (this.bar && !this.bar.isDestroyed()) this.bar.webContents.send("rec:command", command);
  }

  private onPageEvent(event: PageEvent) {
    if (!event || typeof event !== "object") return;
    if (event.type === "error") {
      // The bar shows the message; nothing is being recorded any more.
      void this.abort(false);
      return;
    }
    if (event.type !== "state" || !["countdown", "recording", "paused", "saving"].includes(event.status)) return;
    this.setState({ status: event.status, kind: this.job?.kind ?? null, elapsedMs: Math.max(0, Number(event.elapsedMs) || 0), micMuted: Boolean(event.micMuted), hasMic: Boolean(event.hasMic) });
    this.frame?.webContents.executeJavaScript(`document.body.dataset.state=${JSON.stringify(event.status)}`).catch(() => undefined);
  }

  private setState(patch: Partial<RecorderState>) {
    this.state = { ...this.state, ...patch, updatedAtMs: Date.now() };
    this.deps.notify("rec:state", this.getState());
  }

  private reset() {
    this.job = null;
    this.setState({ status: "idle", kind: null, elapsedMs: 0, micMuted: false, hasMic: false });
  }

  private write(chunk: Uint8Array, position: number) {
    if (!chunk || !chunk.byteLength || chunk.byteLength > MAX_CHUNK || !this.job) return;
    if (!Number.isSafeInteger(position) || position < 0 || position > MAX_FILE) return;
    try {
      if (!this.output) {
        const folder = this.folder(true);
        const temp = path.join(folder, `${this.job.kind === "audio" ? "Audio" : "Recording"} ${timestamp()}.part`);
        this.output = { temp, fd: fs.openSync(temp, "w"), bytes: 0, failed: null, writing: Promise.resolve() };
      }
      const output = this.output;
      output.bytes = Math.max(output.bytes, position + chunk.byteLength);
      const data = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      // One piece at a time, each at its own place: the index and the sizes are filled in after the sound and picture.
      output.writing = output.writing.then(() => new Promise<void>((resolve) => {
        if (output.failed) return resolve();
        fs.write(output.fd, data, 0, data.length, position, (error) => {
          if (error) output.failed = error;
          resolve();
        });
      }));
    } catch (error) {
      if (this.output) this.output.failed = error as Error;
    }
  }

  /** The recording is complete: give the file its name. Returns the file, or an error text. */
  private async finish(format: "mp4" | "mp3"): Promise<RecordingFile | string> {
    const output = this.output;
    const job = this.job;
    this.output = null;
    this.hideFrame();
    if (!output || !job || !output.bytes) {
      this.reset();
      return "Nothing was recorded";
    }
    await closeOutput(output);
    this.reset();
    if (output.failed) {
      await removeFile(output.temp).catch(() => undefined);
      return `Couldn't save the recording: ${output.failed.message}`;
    }
    const ext = format === "mp3" ? ".mp3" : ".mp4";
    const target = output.temp.replace(/\.part$/, ext);
    try {
      await renameWithRetry(output.temp, target);
    } catch (error) {
      return `Couldn't save the recording: ${(error as Error).message}`;
    }
    const stat = await fs.promises.stat(target);
    this.known.add(target);
    this.deps.notify("rec:files", null);
    return { path: target, name: path.basename(target), kind: job.kind === "audio" ? "audio" : "video", size: stat.size, modifiedAtMs: stat.mtimeMs };
  }

  /** Throw the recording away. */
  private async abort(close = true) {
    const output = this.output;
    this.output = null;
    this.hideFrame();
    this.reset();
    if (close) this.closeWindows();
    if (!output) return;
    await closeOutput(output);
    await removeFile(output.temp).catch(() => undefined);
  }

  private dropBar() {
    const bar = this.bar;
    this.bar = null;
    if (bar && !bar.isDestroyed()) {
      this.deps.displayMedia.revoke(bar.webContents.id);
      bar.destroy();
    }
  }

  private closeWindows() {
    this.dropBar();
    this.hideFrame();
    // A bar closed mid-recording (it crashed, or the countdown was cancelled) leaves nothing running.
    if (this.state.status !== "idle" && this.state.status !== "picking") void this.abort(false);
  }

  private hideFrame() {
    const frame = this.frame;
    this.frame = null;
    if (frame && !frame.isDestroyed()) frame.destroy();
  }

  private showBar(area: Rectangle, region: boolean) {
    const display = screen.getDisplayMatching(area).workArea;
    const x = Math.round(area.x + area.width / 2 - BAR.width / 2);
    // Under the region when there is room, otherwise above it, otherwise inside its lower edge.
    let y = area.y + area.height - BAR.height - 28;
    if (region) {
      y = area.y + area.height + BORDER + 10;
      if (y + BAR.height > display.y + display.height) y = area.y - BORDER - 10 - BAR.height;
      if (y < display.y) y = area.y + area.height - BAR.height - 12;
    }
    const bar = this.deps.createWindow({
      x: clamp(x, display.x + 8, display.x + display.width - BAR.width - 8),
      y: clamp(y, display.y + 8, display.y + display.height - BAR.height - 8),
      ...BAR,
      show: false,
      frame: false,
      thickFrame: false,
      transparent: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      // Clicking the bar must not take the keyboard away from what is being recorded.
      focusable: false,
      // The recording keeps running whatever covers the bar.
      webPreferences: { backgroundThrottling: false }
    }, "/recbar");
    bar.setContentProtection(true);
    bar.setAlwaysOnTop(true, "screen-saver");
    bar.once("ready-to-show", () => { if (!bar.isDestroyed()) bar.showInactive(); });
    bar.on("closed", () => { if (this.bar === bar) { this.bar = null; this.closeWindows(); } });
    this.bar = bar;
    return bar;
  }

  private resizeBar(width: number) {
    const bar = this.bar;
    if (!bar || bar.isDestroyed() || !Number.isFinite(width)) return;
    const next = clamp(Math.round(width), 200, 600);
    const bounds = bar.getBounds();
    if (bounds.width === next) return;
    const display = screen.getDisplayMatching(bounds).workArea;
    const x = clamp(Math.round(bounds.x + bounds.width / 2 - next / 2), display.x + 8, display.x + display.width - next - 8);
    bar.setBounds({ x, y: bounds.y, width: next, height: BAR.height });
  }

  /** A border just outside the recorded region. Clicks pass through it. */
  private showFrame(region: Rectangle) {
    const frame = new BrowserWindow({
      x: region.x - BORDER,
      y: region.y - BORDER,
      width: region.width + BORDER * 2,
      height: region.height + BORDER * 2,
      show: false,
      frame: false,
      thickFrame: false,
      transparent: true,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      enableLargerThanScreen: true,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
    });
    frame.setIgnoreMouseEvents(true);
    frame.setContentProtection(true);
    frame.setAlwaysOnTop(true, "screen-saver");
    void frame.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(FRAME_HTML)}`).then(() => { if (!frame.isDestroyed()) frame.showInactive(); }).catch(() => undefined);
    this.frame = frame;
  }

  /** Where recordings go. `create` makes the folder when it is missing. */
  private folder(create = false) {
    const chosen = this.deps.settings.get().recorder.folder;
    const folder = chosen || path.join(app.getPath("videos"), "TT Manager");
    if (create) fs.mkdirSync(folder, { recursive: true });
    return folder;
  }

  private async chooseFolder() {
    const parent = this.deps.mainWindow();
    const options: Electron.OpenDialogOptions = { title: "Save recordings in", defaultPath: this.folder(true), buttonLabel: "Use this folder", properties: ["openDirectory", "createDirectory"] };
    const choice = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    if (choice.canceled || !choice.filePaths[0]) return this.folder();
    this.deps.settings.update({ recorder: { folder: choice.filePaths[0] } });
    this.deps.notify("rec:files", null);
    return this.folder();
  }

  private async list(): Promise<RecordingFile[]> {
    const folder = this.folder();
    let names: string[] = [];
    try {
      names = await fs.promises.readdir(folder);
    } catch {
      return [];
    }
    const files: RecordingFile[] = [];
    for (const name of names) {
      const ext = path.extname(name).toLowerCase();
      const kind = VIDEO_EXT.has(ext) ? "video" : AUDIO_EXT.has(ext) ? "audio" : null;
      if (!kind) continue;
      const file = path.join(folder, name);
      const stat = await fs.promises.stat(file).catch(() => null);
      if (!stat?.isFile()) continue;
      files.push({ path: file, name, kind, size: stat.size, modifiedAtMs: stat.mtimeMs });
    }
    files.sort((a, b) => b.modifiedAtMs - a.modifiedAtMs);
    this.known = new Set(files.slice(0, 2000).map((file) => file.path));
    return files.slice(0, 2000);
  }

  private allowed(file: unknown): file is string {
    return typeof file === "string" && this.known.has(file);
  }

  /** Where recordings are kept. */
  recordingsFolder() {
    return this.folder();
  }

  /** A video another part of the app made: it can be opened and shown like a recording. */
  adopt(file: string) {
    this.known.add(file);
    this.deps.notify("rec:files", null);
  }

  /** The path of a recording the app listed, for other parts of the app that read it. */
  knownFile(file: unknown) {
    return this.allowed(file) ? file : null;
  }

  private async rename(file: string, name: string): Promise<RecordingFile | string> {
    const ext = path.extname(file);
    const base = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 120);
    if (!base) return "Give the recording a name";
    const target = path.join(path.dirname(file), base.toLowerCase().endsWith(ext.toLowerCase()) ? base : base + ext);
    if (target === file) return this.describe(file);
    if (fs.existsSync(target)) return "A recording with that name already exists";
    try {
      await fs.promises.rename(file, target);
    } catch (error) {
      return `Couldn't rename it: ${(error as Error).message}`;
    }
    this.known.delete(file);
    this.known.add(target);
    this.deps.notify("rec:files", null);
    return this.describe(target);
  }

  private async describe(file: string): Promise<RecordingFile> {
    const stat = await fs.promises.stat(file);
    return { path: file, name: path.basename(file), kind: VIDEO_EXT.has(path.extname(file).toLowerCase()) ? "video" : "audio", size: stat.size, modifiedAtMs: stat.mtimeMs };
  }

  /** To the Recycle Bin, so a wrong click can be undone. */
  private async remove(file: string) {
    try {
      await shell.trashItem(file);
    } catch {
      return false;
    }
    this.known.delete(file);
    this.deps.notify("rec:files", null);
    return true;
  }
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * The displays an area (in screen pixels) lies on, left to right and top to
 * bottom: what to take from each display, in its own pixels, and where that
 * piece sits inside the area.
 */
function displayParts(area: Area) {
  const parts: Array<{ displayId: number; crop: Area; x: number; y: number; whole: boolean }> = [];
  for (const display of screen.getAllDisplays()) {
    const origin = screen.dipToScreenRect(null, display.bounds);
    const full = { x: origin.x, y: origin.y, width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) };
    const left = Math.max(area.x, full.x);
    const top = Math.max(area.y, full.y);
    const right = Math.min(area.x + area.width, full.x + full.width);
    const bottom = Math.min(area.y + area.height, full.y + full.height);
    // A sliver of a neighbouring display is a slip of the hand, not something to record.
    if (right - left < 8 || bottom - top < 8) continue;
    parts.push({
      displayId: display.id,
      crop: { x: left - full.x, y: top - full.y, width: right - left, height: bottom - top },
      x: left - area.x,
      y: top - area.y,
      whole: right - left >= full.width - 2 && bottom - top >= full.height - 2
    });
  }
  return parts.sort((a, b) => a.x - b.x || a.y - b.y);
}

function timestamp(now = new Date()) {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

/** Deletes a file the app wrote itself. A virus scanner can hold a new file for a moment, so it is tried a few times. */
function removeFile(file: string) {
  return fs.promises.rm(file, { force: true, maxRetries: 20, retryDelay: 150 });
}

/** Waits for the pieces still on their way to the disk, then closes the file. */
async function closeOutput(output: Output) {
  await output.writing;
  await new Promise<void>((resolve) => fs.close(output.fd, () => resolve()));
}

/** A virus scanner can hold a file that was just written for a moment. */
async function renameWithRetry(from: string, to: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.promises.rename(from, to);
    } catch (error) {
      if (attempt >= 20 || !["EBUSY", "EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
}

const FRAME_HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>
  html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; }
  body::before { content: ""; position: absolute; inset: 0; border: ${BORDER}px solid #ff9a1f; border-radius: 2px; transition: border-color .2s; }
  body[data-state="recording"]::before { border-color: #ef4444; }
  body[data-state="paused"]::before { border-color: #f59e0b; border-style: dashed; }
  body[data-state="saving"]::before { border-color: transparent; }
</style></head><body></body></html>`;
