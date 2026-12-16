/**
 * Live transcription: listens to the microphone or the computer's sound, writes what is said into a transcript
 * and shows it in a captions panel at the right edge of the screen. Also reads a recording into a transcript,
 * and opens the captions that come with Windows.
 */
import { app, dialog, ipcMain, screen, utilityProcess, type BrowserWindow, type UtilityProcess } from "electron";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { DisplayMedia } from "./displayMedia";
import type { MediaSettings, MediaSettingsStore } from "./mediaSettings";
import type { EngineEvent, EngineRequest } from "./speechEngine";
import { transcriptPlainText } from "./transcriptText";

type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
type TranscriptSegment = { id: number; atUtc: string; offsetMs: number; text: string };
type Transcript = { id: string; title: string; startedAtUtc: string; segments?: TranscriptSegment[] };
type Status = "off" | "loading" | "listening" | "hearing" | "paused" | "error";
export type TranscriberState = { status: Status; sessionId: string | null; sessionStartedAtMs: number | null; error: string; fileProgress: number | null };
type CaptionEvent =
  | { type: "show"; startedAtMs: number }
  | { type: "hide" }
  | { type: "state"; status: Status }
  | { type: "partial"; text: string }
  | { type: "final"; text: string }
  | { type: "level"; value: number };
type DataTransferResult = { status: "saved"; path: string } | { status: "canceled" } | { status: "error"; message: string };
type Backend = <T>(request: { type: string; payload?: unknown }, timeoutMs?: number) => Promise<ApiResponse<T>>;
type IpcEvent = Electron.IpcMainEvent | Electron.IpcMainInvokeEvent;
type Deps = {
  createWindow: (options: Electron.BrowserWindowConstructorOptions, route: string) => BrowserWindow;
  backend: Backend;
  settings: MediaSettingsStore;
  displayMedia: DisplayMedia;
  notify: (channel: "stt:state" | "stt:changed", payload: unknown) => void;
  isMain: (event: IpcEvent) => boolean;
  mainWindow: () => BrowserWindow | null;
  /** Brings the app forward on a transcript, or on the list. */
  openTranscript: (id: string | null) => void;
  /** A recording the app may read, or null. */
  knownFile: (file: unknown) => string | null;
  modelsDir: () => string;
  log: (message: string) => void;
};
type ListenCommand = { type: "capture"; active: boolean; source: string; micDeviceId: string } | { type: "decode"; job: number; url: string };
type FileJob = {
  job: number;
  title: string;
  id: string | null;
  segments: number;
  writes: Promise<unknown>;
  audio: (result: { samples?: Float32Array; error?: string }) => void;
  done: (error?: string) => void;
};

const PANEL = { width: 400, height: 228 };
/** How far the panel stays from the edges of the screen. */
const PANEL_MARGIN = 12;
/** The panel leaves this long after the last words. */
const HIDE_AFTER_MS = { auto: 6_000, manual: 20_000 };
/** With listening always on, this much silence closes the transcript; the next words open a new one. */
const SESSION_GAP_MS = 120_000;
const ENGINE_IDLE_MS = 45_000;
/** Transcription is in English: no guessing of the language, which was slow and often wrong on short pieces. */
const LANGUAGE = "en";
const LIVE_CAPTIONS = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "LiveCaptions.exe");

export class Transcriber {
  private state: TranscriberState = { status: "off", sessionId: null, sessionStartedAtMs: null, error: "", fileProgress: null };
  private engine: UtilityProcess | null = null;
  private engineReady: Promise<void> | null = null;
  private engineTimer: NodeJS.Timeout | null = null;
  private listener: BrowserWindow | null = null;
  private listenerReady = false;
  private panel: BrowserWindow | null = null;
  private panelReady = false;
  private panelShown = false;
  private panelDismissed = false;
  private hideTimer: NodeJS.Timeout | null = null;
  private sessionTimer: NodeJS.Timeout | null = null;
  /** Listening was asked for (it may be paused). */
  private wanted = false;
  /** Started by hand, not by the always-on switch. */
  private manual = false;
  private speaking = 0;
  private speechStarts: number[] = [];
  private writes: Promise<unknown> = Promise.resolve();
  private flushWaiters: (() => void)[] = [];
  private file: FileJob | null = null;
  private jobs = 0;
  private lastSettings: MediaSettings["transcription"];
  /** The microphone the listening window was last told to use. */
  private sentMic = "";
  private panelStartedAtMs = 0;
  private panelDrag: NodeJS.Timeout | null = null;
  /** Where the user dragged the panel to. */
  private panelPlace: { x: number; y: number } | null = null;

  constructor(private deps: Deps) {
    this.lastSettings = deps.settings.get().transcription;
    const fromApp = (event: IpcEvent) => deps.isMain(event);
    ipcMain.handle("stt:state", () => this.state);
    ipcMain.handle("stt:start", (event) => (fromApp(event) ? this.start(true) : null));
    ipcMain.handle("stt:stop", (event) => { if (fromApp(event)) return this.stop(); });
    ipcMain.handle("stt:pause", (event, paused: boolean) => { if (fromApp(event)) return this.pause(Boolean(paused)); });
    ipcMain.handle("stt:file", (event, file: unknown) => (fromApp(event) ? this.transcribeFile(file) : "Not allowed"));
    ipcMain.handle("stt:cancelFile", (event) => { if (fromApp(event)) this.send({ type: "cancelFile" }); });
    ipcMain.handle("stt:list", async (event, query: unknown) => (fromApp(event) ? (await this.ask<Transcript[]>("transcript.list", { query: String(query ?? "") })) ?? [] : []));
    ipcMain.handle("stt:get", (event, id: unknown) => (fromApp(event) ? this.ask<Transcript>("transcript.get", { id: String(id) }) : null));
    ipcMain.handle("stt:rename", async (event, id: unknown, title: unknown) => {
      if (!fromApp(event)) return null;
      const transcript = await this.ask<Transcript>("transcript.rename", { id: String(id), title: String(title ?? "").slice(0, 200) });
      if (transcript) this.deps.notify("stt:changed", { id: transcript.id });
      return transcript;
    });
    ipcMain.handle("stt:delete", async (event, id: unknown) => {
      if (!fromApp(event)) return false;
      // Deleting the transcript being written ends it first.
      if (this.state.sessionId === id) await this.endSession(false);
      const response = await this.deps.backend({ type: "transcript.delete", payload: { id: String(id) } });
      if (response.ok) this.deps.notify("stt:changed", {});
      return response.ok;
    });
    ipcMain.handle("stt:export", (event, id: unknown) => (fromApp(event) ? this.exportText(String(id)) : ({ status: "canceled" } satisfies DataTransferResult)));
    ipcMain.handle("stt:liveCaptions", (event) => (fromApp(event) ? this.toggleLiveCaptions().then((message) => message ?? null) : null));

    ipcMain.handle("stt:listenReady", async (event) => {
      if (!this.isListener(event)) return null;
      this.listenerReady = true;
      return this.captureCommand(event.sender.id);
    });
    ipcMain.on("stt:audio", (event, samples: Float32Array) => {
      if (!this.isListener(event) || !this.capturing() || !(samples instanceof Float32Array) || samples.length > 64_000) return;
      this.send({ type: "audio", samples });
    });
    ipcMain.on("stt:listenError", (event, message: unknown) => {
      if (!this.isListener(event)) return;
      this.deps.log(`stt-listen ${String(message)}`);
      if (this.wanted) void this.fail(String(message || "Couldn't hear anything"));
    });
    ipcMain.on("stt:fileAudio", (event, result: { job?: number; samples?: Float32Array; error?: string }) => {
      if (!this.isListener(event) || !this.file || result?.job !== this.file.job) return;
      this.file.audio(result.samples instanceof Float32Array ? { samples: result.samples } : { error: String(result?.error || "Couldn't read that recording") });
    });

    ipcMain.handle("stt:captionsReady", (event) => {
      if (!this.isPanel(event)) return;
      this.panelReady = true;
      if (this.panelShown) this.revealPanel();
    });
    ipcMain.on("stt:captionAction", (event, action: unknown) => {
      if (!this.isPanel(event)) return;
      if (action === "pause") void this.pause(true);
      else if (action === "resume") void this.pause(false);
      else if (action === "stop") void this.stop();
      else if (action === "open") this.deps.openTranscript(this.state.sessionId);
      else if (action === "hide") {
        this.panelDismissed = true;
        this.hidePanel();
      } else if (action === "dragStart") this.panelDragStart();
      else if (action === "dragEnd") this.panelDragEnd();
    });
  }

  getState() {
    return this.state;
  }

  isListening() {
    return this.wanted;
  }

  /** The hotkey: start or stop listening. Resolves with a short message to show. */
  async toggle(): Promise<string | void> {
    if (this.wanted || this.state.status === "loading") {
      await this.stop();
      return "Transcription off";
    }
    const error = await this.start(true);
    return error ?? (this.deps.settings.get().transcription.overlay ? undefined : "Transcription on");
  }

  /** Starts listening. Resolves with what went wrong, or null. */
  async start(manual: boolean): Promise<string | null> {
    if (this.wanted) {
      if (this.state.status === "paused") await this.pause(false);
      return null;
    }
    this.wanted = true;
    this.manual = manual;
    this.panelDismissed = false;
    this.setState({ status: "loading", error: "" });
    try {
      await this.ensureEngine();
    } catch (error) {
      this.wanted = false;
      const message = error instanceof Error ? error.message : String(error);
      this.setState({ status: "error", error: message });
      return message;
    }
    if (!this.wanted) return null;
    this.setState({ status: "listening" });
    this.openListener();
    void this.sendCapture();
    // Started by hand: show the panel at once, so it is clear that it listens.
    if (manual) this.showPanel(Date.now());
    return null;
  }

  async stop() {
    if (!this.wanted && this.state.status !== "error" && this.state.status !== "loading") return;
    this.wanted = false;
    void this.sendCapture();
    // The panel goes at once: writing down the last words can take a moment.
    this.hidePanel();
    await this.flush();
    await this.endSession();
    this.releaseListener();
    this.setState({ status: "off", error: "" });
    this.restEngine();
  }

  async pause(paused: boolean) {
    if (!this.wanted) return;
    if (paused && this.state.status !== "paused") {
      this.setState({ status: "paused" });
      void this.sendCapture();
      await this.flush();
      this.arm();
    } else if (!paused && this.state.status === "paused") {
      this.setState({ status: "listening" });
      void this.sendCapture();
    }
  }

  /** The app's settings changed. */
  onSettings(settings: MediaSettings) {
    const next = settings.transcription;
    const last = this.lastSettings;
    this.lastSettings = next;
    if (next.source !== last.source || settings.recorder.micDeviceId !== this.sentMic) void this.sendCapture();
    if (!next.overlay && last.overlay) this.hidePanel();
    if (next.auto !== last.auto) {
      if (next.auto && !this.wanted) void this.start(false);
      else if (!next.auto && this.wanted && !this.manual) void this.stop();
      else if (next.auto) this.manual = false;
    }
  }

  /** At launch: listen straight away when that is switched on. */
  autoStart() {
    if (this.deps.settings.get().transcription.auto) void this.start(false);
  }

  /** Opens the captions that come with Windows, or closes them when they are open. */
  async toggleLiveCaptions(): Promise<string | void> {
    if (!fs.existsSync(LIVE_CAPTIONS)) return "Live captions need Windows 11";
    const running = await new Promise<boolean>((resolve) => {
      execFile("tasklist", ["/FI", "IMAGENAME eq LiveCaptions.exe", "/NH", "/FO", "CSV"], { windowsHide: true }, (error, stdout) => resolve(!error && /LiveCaptions\.exe/i.test(stdout)));
    });
    if (running) {
      await new Promise<void>((resolve) => execFile("taskkill", ["/IM", "LiveCaptions.exe"], { windowsHide: true }, () => resolve()));
      return "Live captions off";
    }
    try {
      spawn(LIVE_CAPTIONS, [], { detached: true, stdio: "ignore" }).on("error", () => undefined).unref();
    } catch {
      return "Couldn't open live captions";
    }
  }

  /** Reads a recording into a new transcript. */
  async transcribeFile(file: unknown): Promise<{ id: string } | string> {
    const allowed = this.deps.knownFile(file);
    if (!allowed) return "Couldn't read that recording";
    if (this.file) return "Another recording is being read";
    const job = ++this.jobs;
    let audio: FileJob["audio"] = () => undefined;
    let done: FileJob["done"] = () => undefined;
    const heard = new Promise<{ samples?: Float32Array; error?: string }>((resolve) => { audio = resolve; });
    const finished = new Promise<string | undefined>((resolve) => { done = resolve; });
    const current: FileJob = { job, title: path.basename(allowed, path.extname(allowed)), id: null, segments: 0, writes: Promise.resolve(), audio, done };
    this.file = current;
    this.setState({ fileProgress: 0 });
    try {
      await this.ensureEngine();
      const listener = this.openListener();
      await this.whenListenerReady();
      if (listener.isDestroyed()) return "Couldn't read that recording";
      listener.webContents.send("stt:listen", { type: "decode", job, url: pathToFileURL(allowed).href } satisfies ListenCommand);
      const decoded = await Promise.race([heard, new Promise<{ samples?: Float32Array; error?: string }>((resolve) => setTimeout(() => resolve({ error: "Couldn't read that recording" }), 10 * 60_000))]);
      if (!decoded.samples) return decoded.error ?? "Couldn't read that recording";
      if (!this.send({ type: "file", job, samples: decoded.samples })) return "Transcription stopped";
      const error = await finished;
      await current.writes;
      if (current.id) {
        await this.deps.backend({ type: "transcript.end", payload: { id: current.id } });
        this.deps.notify("stt:changed", { id: current.id });
      }
      if (error === "canceled") return current.id ? { id: current.id } : "Stopped";
      if (error) return error;
      return current.id ? { id: current.id } : "No speech was found";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    } finally {
      this.file = null;
      this.setState({ fileProgress: null });
      this.releaseListener();
      this.restEngine();
    }
  }

  /** Called when the app quits. */
  async shutdown() {
    this.wanted = false;
    await Promise.race([this.endSession(), new Promise((resolve) => setTimeout(resolve, 800))]);
    this.dispose();
  }

  dispose() {
    for (const timer of [this.hideTimer, this.sessionTimer, this.engineTimer]) if (timer) clearTimeout(timer);
    for (const win of [this.listener, this.panel]) if (win && !win.isDestroyed()) win.destroy();
    this.listener = null;
    this.panel = null;
    this.engine?.kill();
    this.engine = null;
  }

  // ------------------------------------------------------------ the engine

  private ensureEngine(): Promise<void> {
    if (this.engineTimer) clearTimeout(this.engineTimer);
    this.engineTimer = null;
    if (this.engine && this.engineReady) return this.engineReady;
    const models = this.deps.modelsDir();
    const engine = utilityProcess.fork(path.join(__dirname, "speechEngine.cjs"), [], { serviceName: "TT Manager speech", stdio: "ignore" });
    this.engine = engine;
    let settle: { resolve: () => void; reject: (error: Error) => void } | null = null;
    const ready = new Promise<void>((resolve, reject) => { settle = { resolve, reject }; });
    ready.catch(() => undefined);
    this.engineReady = ready;
    const settled = (error?: Error) => {
      const pending = settle as { resolve: () => void; reject: (error: Error) => void } | null;
      settle = null;
      if (pending) error ? pending.reject(error) : pending.resolve();
      return Boolean(pending);
    };
    engine.on("message", (event: EngineEvent) => {
      if (this.engine !== engine) return;
      if (event.type === "ready") settled();
      else if (event.type === "error" && settled(new Error(event.message))) this.dropEngine(engine);
      else this.onEngine(event);
    });
    engine.on("exit", (code) => {
      if (this.engine !== engine) return;
      this.deps.log(`stt-engine-exit ${code}`);
      this.dropEngine(engine);
      settled(new Error("Transcription couldn't start"));
      for (const waiter of this.flushWaiters.splice(0)) waiter();
      this.file?.done("Transcription stopped");
      if (this.wanted) void this.fail("Transcription stopped");
    });
    engine.postMessage({ type: "init", models, language: LANGUAGE } satisfies EngineRequest);
    return ready;
  }

  private dropEngine(engine: UtilityProcess) {
    if (this.engine !== engine) return;
    this.engine = null;
    this.engineReady = null;
    engine.kill();
  }

  /** The models take a lot of memory: let them go a little after the last use. */
  private restEngine() {
    if (this.engineTimer) clearTimeout(this.engineTimer);
    this.engineTimer = setTimeout(() => {
      this.engineTimer = null;
      if (this.wanted || this.file || !this.engine) return;
      this.dropEngine(this.engine);
    }, ENGINE_IDLE_MS);
  }

  private send(request: EngineRequest) {
    if (!this.engine) return false;
    this.engine.postMessage(request);
    return true;
  }

  /** Ends the sentence being spoken and waits until it is written down. */
  private async flush() {
    if (!this.engine || !this.engineReady) return;
    const engine = this.engine;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(finish, 15_000);
      const waiters = this.flushWaiters;
      function finish() {
        clearTimeout(timer);
        const at = waiters.indexOf(finish);
        if (at >= 0) waiters.splice(at, 1);
        resolve();
      }
      waiters.push(finish);
      engine.postMessage({ type: "flush" } satisfies EngineRequest);
    });
    await this.writes;
  }

  private onEngine(event: EngineEvent) {
    if (event.type === "level") {
      if (this.panelShown && this.capturing()) this.caption({ type: "level", value: event.value });
    } else if (event.type === "speech") {
      if (!this.capturing()) return;
      this.speaking += 1;
      this.speechStarts.push(Date.now());
      if (this.hideTimer) clearTimeout(this.hideTimer);
      if (this.sessionTimer) clearTimeout(this.sessionTimer);
      this.hideTimer = this.sessionTimer = null;
      this.setState({ status: "hearing" });
      this.showPanel(this.state.sessionStartedAtMs ?? Date.now());
    } else if (event.type === "partial") {
      if (this.speaking > 0) this.caption({ type: "partial", text: event.text });
    } else if (event.type === "final") {
      const startedAtMs = this.speechStarts.shift() ?? Date.now() - event.durationMs;
      this.speaking = Math.max(0, this.speaking - 1);
      if (event.text) this.writes = this.writes.then(() => this.write(event.text, startedAtMs, event.language)).catch((error) => this.deps.log(`stt-write ${String(error)}`));
      else this.caption({ type: "partial", text: "" });
      if (this.speaking === 0) {
        if (this.state.status === "hearing") this.setState({ status: "listening" });
        this.arm();
      }
    } else if (event.type === "flushed") {
      this.speaking = 0;
      this.speechStarts = [];
      for (const waiter of this.flushWaiters.splice(0)) waiter();
    } else if (event.type === "error") {
      this.deps.log(`stt-engine ${event.message}`);
    } else if (event.type === "fileProgress") {
      if (this.file?.job === event.job) this.setState({ fileProgress: Math.max(0, Math.min(1, event.value)) });
    } else if (event.type === "fileSegment") {
      const file = this.file;
      if (!file || file.job !== event.job) return;
      file.writes = file.writes.then(async () => {
        if (!file.id) {
          const created = await this.ask<Transcript>("transcript.create", { title: file.title, source: "file", language: event.language });
          if (!created) return;
          file.id = created.id;
        }
        await this.deps.backend({ type: "transcript.append", payload: { id: file.id, text: event.text, offsetMs: event.offsetMs } });
        file.segments += 1;
      }).catch((error) => this.deps.log(`stt-file-write ${String(error)}`));
    } else if (event.type === "fileDone") {
      if (this.file?.job === event.job) this.file.done(event.error);
    }
  }

  // ------------------------------------------------------------ the transcript

  private async write(text: string, startedAtMs: number, language: string) {
    if (!this.state.sessionId) {
      const source = this.deps.settings.get().transcription.source;
      const created = await this.ask<Transcript>("transcript.create", { title: "", source, language });
      if (!created) return;
      this.setState({ sessionId: created.id, sessionStartedAtMs: startedAtMs });
      this.caption({ type: "show", startedAtMs });
    }
    const id = this.state.sessionId;
    const offsetMs = Math.max(0, Math.round(startedAtMs - (this.state.sessionStartedAtMs ?? startedAtMs)));
    const response = await this.deps.backend({ type: "transcript.append", payload: { id, text, offsetMs } });
    if (!response.ok) return this.deps.log(`stt-append ${response.error.message}`);
    this.caption({ type: "final", text });
    this.deps.notify("stt:changed", { id });
  }

  private async endSession(notify = true) {
    if (this.sessionTimer) clearTimeout(this.sessionTimer);
    this.sessionTimer = null;
    await this.writes;
    const id = this.state.sessionId;
    if (!id) return;
    this.setState({ sessionId: null, sessionStartedAtMs: null });
    await this.deps.backend({ type: "transcript.end", payload: { id } });
    if (notify) this.deps.notify("stt:changed", { id });
  }

  /** After the last words: hide the panel soon, and close the transcript later when listening is always on. */
  private arm() {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      if (this.speaking === 0) this.hidePanel();
    }, this.manual ? HIDE_AFTER_MS.manual : HIDE_AFTER_MS.auto);
    if (this.sessionTimer) clearTimeout(this.sessionTimer);
    this.sessionTimer = null;
    if (!this.manual) {
      this.sessionTimer = setTimeout(() => {
        this.sessionTimer = null;
        if (this.speaking === 0) {
          this.panelDismissed = false;
          void this.endSession();
        }
      }, SESSION_GAP_MS);
    }
  }

  private async fail(message: string) {
    this.wanted = false;
    await this.endSession();
    this.hidePanel();
    this.releaseListener();
    this.setState({ status: "error", error: message });
    this.restEngine();
  }

  private async ask<T>(type: string, payload: unknown): Promise<T | null> {
    const response = await this.deps.backend<T>({ type, payload });
    if (!response.ok) {
      this.deps.log(`stt-${type} ${response.error.message}`);
      return null;
    }
    return response.data;
  }

  private async exportText(id: string): Promise<DataTransferResult> {
    const transcript = await this.ask<Transcript>("transcript.get", { id });
    if (!transcript) return { status: "error", message: "That transcript is gone" };
    const name = (transcript.title || `Transcript ${transcript.startedAtUtc.slice(0, 10)}`).replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").trim().slice(0, 100) || "Transcript";
    const options = { defaultPath: path.join(app.getPath("documents"), `${name}.txt`), filters: [{ name: "Text", extensions: ["txt"] }] };
    const parent = this.deps.mainWindow();
    const choice = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (choice.canceled || !choice.filePath) return { status: "canceled" };
    try {
      await fs.promises.writeFile(choice.filePath, `${transcriptPlainText(transcript.segments ?? [], "\r\n")}\r\n`, "utf8");
      return { status: "saved", path: choice.filePath };
    } catch (error) {
      return { status: "error", message: error instanceof Error ? error.message : String(error) };
    }
  }

  private setState(patch: Partial<TranscriberState>) {
    this.state = { ...this.state, ...patch };
    this.deps.notify("stt:state", this.state);
    this.caption({ type: "state", status: this.state.status });
  }

  // ------------------------------------------------------------ the listening window

  private isListener(event: IpcEvent) {
    return Boolean(this.listener && !this.listener.isDestroyed() && event.sender.id === this.listener.webContents.id);
  }

  private capturing() {
    return this.wanted && (this.state.status === "listening" || this.state.status === "hearing");
  }

  /** A window nobody sees: web pages are what can open the microphone. */
  private openListener() {
    if (this.listener && !this.listener.isDestroyed()) return this.listener;
    this.listenerReady = false;
    const listener = this.deps.createWindow({
      width: 320,
      height: 200,
      show: false,
      frame: false,
      skipTaskbar: true,
      focusable: false,
      webPreferences: { backgroundThrottling: false }
    }, "/listener");
    listener.on("closed", () => {
      if (this.listener !== listener) return;
      this.listener = null;
      this.listenerReady = false;
    });
    this.listener = listener;
    return listener;
  }

  private async whenListenerReady() {
    for (let waited = 0; waited < 15_000 && !this.listenerReady; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
    if (!this.listenerReady) throw new Error("Couldn't read that recording");
  }

  private releaseListener() {
    if (this.wanted || this.file) return;
    const listener = this.listener;
    this.listener = null;
    this.listenerReady = false;
    if (listener && !listener.isDestroyed()) {
      this.deps.displayMedia.revoke(listener.webContents.id);
      listener.destroy();
    }
  }

  private async captureCommand(webContentsId: number): Promise<ListenCommand> {
    const settings = this.deps.settings.get();
    const active = this.capturing();
    const source = settings.transcription.source;
    this.sentMic = settings.recorder.micDeviceId;
    // The computer's sound is taken with a screen share that the app grants to itself.
    if (active && source !== "mic") await this.deps.displayMedia.grant(webContentsId, null, true).catch((error) => this.deps.log(`stt-grant ${String(error)}`));
    return { type: "capture", active, source, micDeviceId: this.sentMic };
  }

  private async sendCapture() {
    const listener = this.listener;
    if (!listener || listener.isDestroyed() || !this.listenerReady) return;
    const command = await this.captureCommand(listener.webContents.id);
    if (!listener.isDestroyed()) listener.webContents.send("stt:listen", command);
  }

  // ------------------------------------------------------------ the captions panel

  private isPanel(event: IpcEvent) {
    return Boolean(this.panel && !this.panel.isDestroyed() && event.sender.id === this.panel.webContents.id);
  }

  private caption(event: CaptionEvent) {
    if (this.panel && !this.panel.isDestroyed() && this.panelReady) this.panel.webContents.send("stt:caption", event);
  }

  private showPanel(startedAtMs: number) {
    if (!this.deps.settings.get().transcription.overlay || this.panelDismissed) return;
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = null;
    if (this.panelShown) return;
    this.panelShown = true;
    this.panelStartedAtMs = startedAtMs;
    if (!this.panel || this.panel.isDestroyed()) {
      this.panelReady = false;
      const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
      const at = this.panelPlace ?? { x: area.x + area.width - PANEL.width - PANEL_MARGIN, y: Math.round(area.y + area.height / 2 - PANEL.height / 2) };
      // A plain, solid window: a see-through one that is also kept out of recordings shows
      // as a black box on some computers, and regions for dragging made its buttons unreliable.
      const panel = this.deps.createWindow({
        ...keepOnScreen({ ...at, ...PANEL }),
        ...PANEL,
        show: false,
        frame: false,
        backgroundColor: "#14161b",
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        // Words appearing must never take the keyboard from what the user is doing.
        focusable: false,
        webPreferences: { backgroundThrottling: false }
      }, "/captions");
      panel.setContentProtection(true);
      panel.setAlwaysOnTop(true, "screen-saver");
      panel.on("closed", () => {
        this.panelDragEnd();
        if (this.panel !== panel) return;
        this.panel = null;
        this.panelReady = false;
        this.panelShown = false;
      });
      this.panel = panel;
      return;
    }
    this.revealPanel();
  }

  private revealPanel() {
    const panel = this.panel;
    if (!panel || panel.isDestroyed()) return;
    if (!panel.isVisible()) panel.showInactive();
    this.caption({ type: "state", status: this.state.status });
    this.caption({ type: "show", startedAtMs: this.state.sessionStartedAtMs ?? this.panelStartedAtMs });
  }

  private hidePanel() {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = null;
    if (!this.panelShown) return;
    this.panelShown = false;
    this.panelDragEnd();
    this.caption({ type: "hide" });
    const panel = this.panel;
    if (panel && !panel.isDestroyed()) panel.hide();
  }

  /** The panel is dragged by its bar: the window follows the pointer until the button is let go. */
  private panelDragStart() {
    const panel = this.panel;
    if (!panel || panel.isDestroyed() || this.panelDrag) return;
    const from = panel.getBounds();
    const grab = screen.getCursorScreenPoint();
    const started = Date.now();
    this.panelDrag = setInterval(() => {
      if (panel.isDestroyed() || Date.now() - started > 120_000) return this.panelDragEnd();
      const at = screen.getCursorScreenPoint();
      const to = { x: from.x + at.x - grab.x, y: from.y + at.y - grab.y };
      const now = panel.getBounds();
      if (now.x !== to.x || now.y !== to.y) panel.setBounds({ ...to, ...PANEL });
    }, 8);
  }

  private panelDragEnd() {
    if (!this.panelDrag) return;
    clearInterval(this.panelDrag);
    this.panelDrag = null;
    const panel = this.panel;
    if (!panel || panel.isDestroyed()) return;
    // Where it was left is where it opens next time, for as long as the app runs.
    const kept = keepOnScreen(panel.getBounds());
    panel.setBounds({ ...kept, ...PANEL });
    this.panelPlace = { x: kept.x, y: kept.y };
  }
}

/** Keeps a window whole on the screen it is mostly on. */
function keepOnScreen(bounds: Electron.Rectangle): Electron.Rectangle {
  const area = screen.getDisplayMatching(bounds).workArea;
  return {
    width: bounds.width,
    height: bounds.height,
    x: Math.round(Math.min(Math.max(bounds.x, area.x), area.x + area.width - bounds.width)),
    y: Math.round(Math.min(Math.max(bounds.y, area.y), area.y + area.height - bounds.height))
  };
}
