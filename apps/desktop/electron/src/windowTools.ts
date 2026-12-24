import { app, BrowserWindow, clipboard, dialog, globalShortcut, nativeImage, screen, shell, type NativeImage, type Rectangle } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import type { StickyNotes } from "./stickyNotes";
import { formatColor, toHex, type ColorFormat, type Rgb } from "./color";
import { isOtpLink } from "./otp";
import type { QrAction, ScreenOverlay } from "./screenOverlay";
import type { Stickers } from "./stickers";
import type { ClipboardHistory } from "./clipboardHistory";
import type { ColorHistory } from "./colorHistory";
import type { Recorder } from "./recorder";

type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
type Backend = <T>(request: { type: string; payload?: unknown }, timeoutMs?: number) => Promise<ApiResponse<T>>;

export const WINDOW_ACTIONS = ["pin", "clickThrough", "opacityUp", "opacityDown", "reset", "copyText", "screenshot", "regionText", "regionShot", "pinShot", "colorPick", "clipHistory", "newNote", "toggleNotes", "showApp", "recordScreen", "recordAudio", "recordPause", "transcribe", "liveCaptions", "lockApp", "showNotes", "hideNotes", "qrScan", "authenticator"] as const;
export type WindowAction = (typeof WINDOW_ACTIONS)[number];
export type WindowToolsConfig = { enabled: boolean; opacityStep: number; hotkeys: Record<WindowAction, string>; colorFormat?: ColorFormat; hideFromCapture?: boolean; clipboardHistory?: boolean };
export type ToolDeps = { overlay: ScreenOverlay; stickers: Stickers; clips: ClipboardHistory; colors: ColorHistory; notes: StickyNotes; toggleApp: () => void; recorder: Recorder; speech: SpeechTools; /** The app is locked: nothing private may come up. */ locked: () => boolean; /** Locks the app. False when there is no PIN to lock it with. */ lock: () => boolean; /** Opens the app where a PIN is set. */ askPin: () => void; /** Brings the app's window forward. */ openApp: () => void; /** Puts the accounts of a scanned code into the authenticator, and says what came of it. */ addOtp: (text: string) => string; /** Opens the authenticator. */ showOtp: () => void };
/** Transcription and Windows live captions. Each call resolves with a short message to show, or nothing. */
export type SpeechTools = { toggleTranscription: () => Promise<string | void>; toggleLiveCaptions: () => Promise<string | void> };
export type HotkeyState = "active" | "unassigned" | "in-use" | "invalid" | "off" | "paused";
type TargetWindow = { handle: string; title: string; process: string; pinned: boolean; opacity: number; clickThrough: boolean; x: number; y: number; width: number; height: number };

type Icon = "pin" | "unpin" | "opacity" | "text" | "image" | "reset" | "error" | "busy" | "ghost" | "solid" | "color" | "note" | "save" | "voice" | "qr" | "key" | "online" | "offline";
type OsdOptions = { target?: TargetWindow; area?: Rectangle; percent?: number; durationMs?: number; color?: string };

/**
 * Global shortcuts. Window tools act on whichever window has focus: keep it on
 * top, make it click-through, change its opacity, copy its text or a screenshot,
 * or reset it. Screen tools work anywhere: read or capture a dragged region,
 * pin it on screen, pick a colour, open the clipboard history, or bring this
 * app to the front.
 * The Go service does the Win32 work; this class owns the hotkeys and feedback.
 */
export class WindowTools {
  private config: WindowToolsConfig | null = null;
  private registered: string[] = [];
  private states: Record<WindowAction, HotkeyState> = Object.fromEntries(WINDOW_ACTIONS.map((action) => [action, "off"])) as Record<WindowAction, HotkeyState>;
  private paused = false;
  private busy = false;
  private qrDone: QrAction | null = null;
  /** What a shortcut asked for while the app was locked. */
  private afterUnlock: { action: WindowAction; at: number } | null = null;
  /** Runs while a shortcut is held by another program, to take it as soon as it is free. */
  private retry: NodeJS.Timeout | null = null;
  private osd: Osd;
  /** Where the last screenshot was saved; the next Save dialog opens there. */
  private saveDir = "";

  constructor(private backend: Backend, private tools: ToolDeps) {
    this.osd = new Osd(() => this.hideFromCapture());
  }

  hideFromCapture() {
    return this.config?.hideFromCapture !== false;
  }

  /** Nothing is recorded until the saved settings are known. */
  clipboardHistoryEnabled() {
    return Boolean(this.config?.enabled && this.config.clipboardHistory !== false);
  }

  /** Starts the screen colour picker; also used by the Colors page. */
  pickColor() {
    return this.run("colorPick");
  }

  /** Looks for QR codes on the screen, for the QR and Authenticator pages. Resolves with what was done with one, or null. */
  async scanQr() {
    this.qrDone = null;
    await this.run("qrScan");
    return this.qrDone as QrAction | null;
  }

  /** A short message on screen from another part of the app. */
  say(icon: "online" | "offline", text: string) {
    if (!this.tools.overlay.isActive()) this.osd.show(icon, text, { durationMs: 2600 });
  }

  apply(config: WindowToolsConfig | undefined) {
    if (!config) return;
    if (this.config && JSON.stringify(this.config) === JSON.stringify(config)) return;
    const previous = this.config;
    this.config = config;
    if (previous?.hideFromCapture !== config.hideFromCapture) {
      this.tools.stickers.applyCaptureProtection();
      this.tools.clips.applyCaptureProtection();
      this.tools.notes.applyCaptureProtection();
    }
    this.tools.clips.refresh();
    this.register();
  }

  /** Suspend shortcuts while the user records a new one in the app. */
  setPaused(paused: boolean) {
    if (this.paused === paused) return;
    this.paused = paused;
    this.register();
  }

  hotkeyStates() {
    return { ...this.states };
  }

  /** Put every changed window back to normal; called when the app quits. */
  async restoreAll() {
    this.unregister();
    await this.backend({ type: "window.resetAll" }, 3000);
  }

  dispose() {
    this.unregister();
    this.osd.destroy();
  }

  private unregister() {
    for (const accelerator of this.registered) globalShortcut.unregister(accelerator);
    this.registered = [];
    if (this.retry) clearInterval(this.retry);
    this.retry = null;
  }

  /** Another program (often an older copy of this app that was still open) had the keys: try again. */
  private retryTaken() {
    const config = this.config;
    if (!config?.enabled || this.paused) return;
    for (const action of WINDOW_ACTIONS) {
      if (this.states[action] !== "in-use") continue;
      const accelerator = config.hotkeys[action]?.trim() ?? "";
      try {
        if (accelerator && globalShortcut.register(accelerator, () => void this.run(action))) {
          this.registered.push(accelerator);
          this.states[action] = "active";
        }
      } catch {
        // Still not ours.
      }
    }
    if (this.retry && !Object.values(this.states).includes("in-use")) {
      clearInterval(this.retry);
      this.retry = null;
    }
  }

  private register() {
    this.unregister();
    const config = this.config;
    for (const action of WINDOW_ACTIONS) {
      const accelerator = config?.hotkeys[action]?.trim() ?? "";
      if (!config?.enabled) {
        this.states[action] = "off";
        continue;
      }
      if (!accelerator) {
        this.states[action] = "unassigned";
        continue;
      }
      if (this.paused) {
        this.states[action] = "paused";
        continue;
      }
      try {
        const ok = globalShortcut.register(accelerator, () => void this.run(action));
        if (ok) this.registered.push(accelerator);
        this.states[action] = ok ? "active" : "in-use";
      } catch {
        this.states[action] = "invalid";
      }
    }
    if (Object.values(this.states).includes("in-use")) this.retry = setInterval(() => this.retryTaken(), 10_000);
  }

  /**
   * The app was unlocked. What a shortcut asked for while it was locked happens now, once,
   * and only when the unlock followed soon: not on some later unlock.
   */
  unlocked() {
    const waiting = this.afterUnlock;
    this.afterUnlock = null;
    if (waiting && Date.now() - waiting.at < AFTER_UNLOCK_MS) void this.run(waiting.action);
  }

  private async run(action: WindowAction) {
    // Any hotkey while the screen is frozen for a pick just cancels the pick.
    if (this.tools.overlay.isActive()) return this.tools.overlay.cancel();
    if (this.busy) return;
    if (this.tools.locked()) {
      // Notes asked for while locked: the app comes forward to be unlocked, and the notes follow once it is.
      if (action === "showNotes" || action === "toggleNotes" || action === "newNote" || action === "authenticator") {
        this.afterUnlock = { action: action === "toggleNotes" ? "showNotes" : action, at: Date.now() };
        return this.tools.openApp();
      }
      if (action === "hideNotes") this.afterUnlock = null;
      if (action === "hideNotes" || action === "clipHistory") return this.osd.show("error", "TT Manager is locked");
    }
    this.busy = true;
    try {
      await this.perform(action);
    } catch (error) {
      this.osd.show("error", error instanceof Error ? error.message : "Something went wrong");
    } finally {
      this.busy = false;
    }
  }

  /** Reads the text in a picture and puts it on the clipboard. */
  private async copyTextFrom(picture: NativeImage, bounds: Rectangle) {
    this.osd.show("busy", "Reading text...", { area: bounds, durationMs: 45_000 });
    // Windows OCR misses small text, so small selections are enlarged first.
    const size = picture.getSize();
    const factor = Math.min(size.height < 120 ? 3 : size.height < 400 ? 2 : 1, Math.floor(6000 / size.width) || 1);
    const image = factor > 1 ? picture.resize({ width: size.width * factor, quality: "best" }) : picture;
    const result = await this.backend<{ text: string }>({ type: "window.ocr", payload: { png: image.toPNG().toString("base64") } }, 40_000);
    if (!result.ok) return this.osd.show("error", result.error.message, { area: bounds });
    clipboard.writeText(result.data.text);
    return this.osd.show("text", `Text copied · ${result.data.text.length.toLocaleString()} chars`, { area: bounds });
  }

  /** Asks where to save a screenshot. Cancelling keeps it on the clipboard so the work is not lost. */
  private async saveImage(image: NativeImage, bounds: Rectangle) {
    const jpeg = (file: string) => /\.jpe?g$/i.test(file);
    const folder = this.saveDir || app.getPath("pictures");
    const result = await dialog.showSaveDialog({
      title: "Save screenshot",
      defaultPath: path.join(folder, `Screenshot ${timestamp()}.png`),
      filters: [{ name: "PNG image", extensions: ["png"] }, { name: "JPEG image", extensions: ["jpg", "jpeg"] }]
    });
    if (result.canceled || !result.filePath) {
      clipboard.writeImage(image);
      return this.osd.show("image", "Not saved · copied instead", { area: bounds });
    }
    await fs.writeFile(result.filePath, jpeg(result.filePath) ? image.toJPEG(92) : image.toPNG());
    this.saveDir = path.dirname(result.filePath);
    return this.osd.show("save", `Saved · ${path.basename(result.filePath)}`, { area: bounds, durationMs: 2200 });
  }

  private useQr({ action, text }: { action: QrAction; text: string }, bounds: Rectangle) {
    this.qrDone = action;
    if (action === "add") {
      if (this.tools.locked()) return this.osd.show("error", "TT Manager is locked", { area: bounds });
      const message = this.tools.addOtp(text);
      return this.osd.show("key", message, { area: bounds, durationMs: 2200 });
    }
    if (action === "open") {
      if (!/^(https?:\/\/|mailto:)/i.test(text)) return this.osd.show("error", "That can't be opened", { area: bounds });
      return void shell.openExternal(text);
    }
    // The key of an account never goes to the clipboard.
    if (isOtpLink(text)) return;
    clipboard.writeText(text);
    return this.osd.show("qr", "Copied", { area: bounds });
  }

  private async perform(action: WindowAction) {
    const step = this.config?.opacityStep ?? 10;
    switch (action) {
      case "pin": {
        const result = await this.backend<TargetWindow>({ type: "window.togglePin" });
        if (!result.ok) return this.osd.show("error", result.error.message);
        return this.osd.show(result.data.pinned ? "pin" : "unpin", result.data.pinned ? "Pinned on top" : "Unpinned", { target: result.data });
      }
      case "clickThrough": {
        const result = await this.backend<TargetWindow>({ type: "window.toggleClickThrough" });
        if (!result.ok) return this.osd.show("error", result.error.message);
        return this.osd.show(result.data.clickThrough ? "ghost" : "solid", result.data.clickThrough ? "Click-through on" : "Click-through off", { target: result.data });
      }
      case "regionText": {
        const pick = await this.tools.overlay.pick("text");
        if (pick) await this.copyTextFrom(pick.image, pick.bounds);
        return;
      }
      case "regionShot": {
        const pick = await this.tools.overlay.pick("shot");
        if (!pick) return;
        if (pick.qr) return this.useQr(pick.qr, pick.bounds);
        if (pick.action === "text") return this.copyTextFrom(pick.image, pick.bounds);
        if (pick.action === "pin") return void this.tools.stickers.create(pick.image, pick.bounds);
        if (pick.action === "save") return this.saveImage(pick.image, pick.bounds);
        clipboard.writeImage(pick.image);
        const size = pick.image.getSize();
        return this.osd.show("image", `Screenshot copied · ${size.width}×${size.height}`, { area: pick.bounds });
      }
      case "qrScan": {
        const pick = await this.tools.overlay.pick("qr");
        if (pick?.qr) this.useQr(pick.qr, pick.bounds);
        return;
      }
      case "authenticator": {
        this.tools.showOtp();
        return;
      }
      case "recordScreen":
        return this.tools.recorder.toggle("screen");
      case "recordAudio":
        return this.tools.recorder.toggle("audio");
      case "recordPause": {
        if (!this.tools.recorder.togglePause()) return this.osd.show("error", "Nothing is being recorded");
        return;
      }
      case "transcribe": {
        const message = await this.tools.speech.toggleTranscription();
        if (message) return this.osd.show("voice", message);
        return;
      }
      case "liveCaptions": {
        const message = await this.tools.speech.toggleLiveCaptions();
        if (message) return this.osd.show("voice", message);
        return;
      }
      case "showApp": {
        this.tools.toggleApp();
        return;
      }
      case "newNote": {
        await this.tools.notes.newSticky();
        return;
      }
      case "lockApp": {
        if (this.tools.locked()) return this.osd.show("note", "TT Manager is locked");
        // Nothing to lock with yet: the app opens where a PIN is chosen, and locks once it is set.
        if (!this.tools.lock()) return this.tools.askPin();
        return this.osd.show("note", "TT Manager locked");
      }
      case "showNotes":
      case "hideNotes": {
        const count = action === "showNotes" ? this.tools.notes.showAll() : this.tools.notes.hideAll();
        if (!count) return this.osd.show("note", "No notes on the desktop");
        return this.osd.show("note", `${count} note${count === 1 ? "" : "s"} ${action === "showNotes" ? "shown" : "hidden"}`);
      }
      case "toggleNotes": {
        const { hidden, count } = this.tools.notes.toggleAll();
        if (!count) return this.osd.show("note", "No notes on the desktop");
        return this.osd.show("note", hidden ? `${count} note${count === 1 ? "" : "s"} hidden` : `${count} note${count === 1 ? "" : "s"} shown`);
      }
      case "pinShot": {
        const pick = await this.tools.overlay.pick("pin");
        if (pick) this.tools.stickers.create(pick.image, pick.bounds);
        return;
      }
      case "colorPick": {
        await this.tools.overlay.pick("color", (rgb: Rgb) => {
          const text = formatColor(rgb, this.config?.colorFormat ?? "hex");
          clipboard.writeText(text);
          this.tools.colors.add(toHex(rgb));
          this.osd.show("color", `${text} copied`, { color: toHex(rgb), durationMs: 1600 });
        });
        return;
      }
      case "clipHistory": {
        if (!this.clipboardHistoryEnabled()) return this.osd.show("error", "Clipboard history is off");
        return this.tools.clips.toggle();
      }
      case "opacityUp":
      case "opacityDown": {
        const delta = action === "opacityUp" ? step : -step;
        const result = await this.backend<TargetWindow>({ type: "window.adjustOpacity", payload: { delta } });
        if (!result.ok) return this.osd.show("error", result.error.message);
        return this.osd.show("opacity", `Opacity ${result.data.opacity}%`, { target: result.data, percent: result.data.opacity });
      }
      case "reset": {
        const result = await this.backend<TargetWindow>({ type: "window.reset" });
        if (!result.ok) return this.osd.show("error", result.error.message);
        return this.osd.show("reset", "Window reset", { target: result.data });
      }
      case "screenshot": {
        const result = await this.backend<{ window: TargetWindow; png: string; width: number; height: number }>({ type: "window.screenshot" }, 20_000);
        if (!result.ok) return this.osd.show("error", result.error.message);
        clipboard.writeImage(nativeImage.createFromBuffer(Buffer.from(result.data.png, "base64")));
        return this.osd.show("image", `Screenshot copied · ${result.data.width}×${result.data.height}`, { target: result.data.window });
      }
      case "copyText": {
        // Remember the target before showing anything, then report progress.
        const target = await this.backend<TargetWindow>({ type: "window.info" });
        if (!target.ok) return this.osd.show("error", target.error.message);
        this.osd.show("busy", "Reading text...", { target: target.data, durationMs: 30_000 });
        const result = await this.backend<{ text: string; source: "ui" | "ocr" }>({ type: "window.copyText", payload: { handle: target.data.handle } }, 50_000);
        if (!result.ok) return this.osd.show("error", result.error.message, { target: target.data });
        clipboard.writeText(result.data.text);
        const count = result.data.text.length.toLocaleString();
        return this.osd.show("text", `Text copied · ${count} chars${result.data.source === "ocr" ? " (OCR)" : ""}`, { target: target.data });
      }
    }
  }
}

function timestamp(now = new Date()) {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

/** Small badge shown over the target window; never takes focus. */
class Osd {
  private win: BrowserWindow | null = null;
  private hideTimer: NodeJS.Timeout | null = null;
  private ready: Promise<void> | null = null;

  constructor(private hideFromCapture: () => boolean) {}

  async show(icon: Icon, message: string, options: OsdOptions = {}) {
    const { target, area: over, percent, durationMs = 1400 } = options;
    const color = options.color && /^#[0-9A-F]{6}$/i.test(options.color) ? options.color : null;
    const win = this.ensure();
    await this.ready;
    if (win.isDestroyed()) return;
    const width = 320;
    const height = 64;
    const area = this.placement(target, over, width, height);
    win.setBounds({ x: area.x, y: area.y, width, height });
    win.setContentProtection(this.hideFromCapture());
    await win.webContents.executeJavaScript(`render(${JSON.stringify(icon)}, ${JSON.stringify(message)}, ${percent ?? "null"}, ${JSON.stringify(color)})`).catch(() => undefined);
    if (!win.isVisible()) win.showInactive();
    win.setAlwaysOnTop(true, "screen-saver");
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      if (!win.isDestroyed()) win.hide();
    }, icon === "error" ? Math.max(durationMs, 3200) : durationMs);
  }

  destroy() {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
  }

  private placement(target: TargetWindow | undefined, over: Rectangle | undefined, width: number, height: number) {
    if (over || (target && target.width > 0)) {
      // Window rectangles come from the service in physical pixels.
      const rect = over ?? screen.screenToDipRect(null, { x: target!.x, y: target!.y, width: target!.width, height: target!.height });
      const display = screen.getDisplayMatching(rect).workArea;
      const x = Math.round(rect.x + rect.width / 2 - width / 2);
      const y = Math.round(rect.y + (over ? Math.min(28, Math.max(0, rect.height / 2 - height / 2)) : 28));
      return {
        x: Math.min(Math.max(x, display.x + 8), display.x + display.width - width - 8),
        y: Math.min(Math.max(y, display.y + 8), display.y + display.height - height - 8)
      };
    }
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    return { x: Math.round(display.x + display.width / 2 - width / 2), y: display.y + 40 };
  }

  private ensure() {
    if (this.win && !this.win.isDestroyed()) return this.win;
    const win = new BrowserWindow({
      width: 320,
      height: 64,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
    });
    win.setIgnoreMouseEvents(true);
    win.setVisibleOnAllWorkspaces(true);
    this.ready = win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(OSD_HTML)}`).catch(() => undefined);
    this.win = win;
    return win;
  }
}

/** How long after a shortcut an unlock still counts as its answer. */
const AFTER_UNLOCK_MS = 5 * 60_000;

const ICONS: Record<Icon, string> = {
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  unpin: '<path d="M12 17v5"/><path d="M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89"/><path d="m2 2 20 20"/><path d="M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11"/>',
  opacity: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
  text: '<path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  reset: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  error: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  busy: '<path d="M21 12a9 9 0 1 1-6.22-8.56"/>',
  ghost: '<path d="M9 10h.01"/><path d="M15 10h.01"/><path d="M12 2a8 8 0 0 0-8 8v12l3-3 2.5 2.5L12 19l2.5 2.5L17 19l3 3V10a8 8 0 0 0-8-8z"/>',
  solid: '<path d="M14 4.1 12 6"/><path d="m5.1 8-2.9-.8"/><path d="m6 12-1.9 2"/><path d="M7.2 2.2 8 5.1"/><path d="M9.037 9.69a.498.498 0 0 1 .653-.653l11 4.5a.5.5 0 0 1-.074.949l-4.349 1.041a1 1 0 0 0-.74.739l-1.04 4.35a.5.5 0 0 1-.95.074z"/>',
  color: '',
  note: '<path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z"/><path d="M15 3v4a2 2 0 0 0 2 2h4"/>',
  save: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  voice: '<path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/>',
  qr: '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="3" y="15" width="6" height="6" rx="1"/><path d="M15 15h2v2h-2zM21 15v6h-6"/><path d="M12 3v9H3"/>',
  key: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  online: '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.86a10 10 0 0 1 14 0"/><path d="M8.5 16.43a5 5 0 0 1 7 0"/>',
  offline: '<path d="M12 20h.01"/><path d="M8.5 16.43a5 5 0 0 1 7 0"/><path d="M5 12.86a10 10 0 0 1 5.17-2.69"/><path d="M19 12.86a10 10 0 0 0-2-1.52"/><path d="M2 8.82a15 15 0 0 1 4.18-2.64"/><path d="M22 8.82a15 15 0 0 0-11.29-3.76"/><path d="m2 2 20 20"/>'
};

const OSD_HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>
  html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; font-family: "Segoe UI Variable", "Segoe UI", sans-serif; user-select: none; }
  .pill { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); display: flex; align-items: center; gap: 10px; max-width: 300px;
    padding: 10px 16px; border-radius: 999px; background: rgba(17, 19, 30, .92); color: #f8fafc; border: 1px solid rgba(255,255,255,.12);
    box-shadow: 0 8px 28px rgba(0,0,0,.35); font-size: 14px; font-weight: 600; white-space: nowrap; animation: pop .14s ease-out; }
  .pill.error { background: rgba(60, 14, 14, .94); border-color: rgba(248,113,113,.4); }
  svg { width: 18px; height: 18px; flex: none; stroke: #ff9a1f; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .error svg { stroke: #f87171; }
  .busy svg { animation: spin .8s linear infinite; }
  .text { overflow: hidden; text-overflow: ellipsis; }
  .bar { width: 56px; height: 6px; border-radius: 3px; background: rgba(255,255,255,.15); overflow: hidden; flex: none; }
  .bar i { display: block; height: 100%; background: #ff9a1f; border-radius: 3px; }
  .swatch { width: 18px; height: 18px; flex: none; border-radius: 5px; border: 1px solid rgba(255,255,255,.35); }
  @keyframes pop { from { opacity: 0; transform: translate(-50%, -40%); } }
  @keyframes spin { to { transform: rotate(360deg); } }
</style></head><body><div id="pill" class="pill"></div>
<script>
  const ICONS = ${JSON.stringify(ICONS)};
  function render(icon, message, percent, color) {
    const pill = document.getElementById("pill");
    pill.className = "pill " + icon;
    const bar = typeof percent === "number" ? '<span class="bar"><i style="width:' + percent + '%"></i></span>' : "";
    const mark = color ? '<span class="swatch"></span>' : '<svg viewBox="0 0 24 24">' + ICONS[icon] + '</svg>';
    pill.innerHTML = mark + '<span class="text"></span>' + bar;
    if (color) pill.querySelector(".swatch").style.background = color;
    pill.querySelector(".text").textContent = message;
    pill.style.animation = "none"; void pill.offsetWidth; pill.style.animation = "";
  }
</script></body></html>`;
