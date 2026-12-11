import { BrowserWindow, desktopCapturer, ipcMain, nativeImage, screen, type Display, type IpcMainEvent, type IpcMainInvokeEvent, type NativeImage, type Rectangle } from "electron";
import type { Rgb } from "./color";

export type OverlayMode = "text" | "shot" | "pin" | "color" | "record";
export type ShotAction = "copy" | "save" | "pin" | "text";
export type RegionPick = { image: NativeImage; bounds: Rectangle; action?: ShotAction };
type Shot = { display: Display; image: NativeImage };
type OverlayResult =
  | { kind: "cancel" }
  | { kind: "region"; x: number; y: number; width: number; height: number; action?: ShotAction }
  | { kind: "image"; action: ShotAction; x: number; y: number; width: number; height: number; png: Uint8Array }
  | { kind: "color"; r: number; g: number; b: number; keepOpen: boolean };
type Session = {
  id: number;
  mode: OverlayMode;
  shots: Map<number, Shot>;
  onColor?: (rgb: Rgb) => void;
  finish: (pick: RegionPick | null) => void;
  timeout: NodeJS.Timeout;
};

const IDLE_RELEASE_MS = 10 * 60_000;
const ACTIONS: ShotAction[] = ["copy", "save", "pin", "text"];
/** A pick that nobody finishes is cancelled. Annotating a screenshot takes longer than dragging a region. */
const PICK_TIMEOUT_MS = 2 * 60_000;
const EDIT_TIMEOUT_MS = 30 * 60_000;
const MAX_IMAGE_BYTES = 80 * 1024 * 1024;

/**
 * Freezes the screen and lets the user drag a region or pick a pixel.
 * Every display gets a borderless window showing its own screenshot, so what
 * the user selects is exactly what was on screen when the hotkey was pressed.
 */
export class ScreenOverlay {
  private windows = new Map<number, BrowserWindow>();
  private ready = new Map<number, { promise: Promise<void>; resolve: () => void }>();
  private session: Session | null = null;
  private starting = false;
  private counter = 0;
  private releaseTimer: NodeJS.Timeout | null = null;

  constructor(private createWindow: (options: Electron.BrowserWindowConstructorOptions, route: string) => BrowserWindow) {
    ipcMain.handle("overlay:ready", (event) => this.ready.get(event.sender.id)?.resolve());
    ipcMain.on("overlay:shown", (event, sessionId: number) => this.reveal(event, sessionId));
    ipcMain.on("overlay:result", (event, sessionId: number, result: OverlayResult) => this.onResult(event, sessionId, result));
  }

  isActive() {
    return this.starting || this.session !== null;
  }

  cancel() {
    this.end(null);
  }

  /**
   * Region modes resolve with the selected picture, or null when cancelled.
   * Colour mode reports each picked colour through onColor and resolves null.
   */
  async pick(mode: OverlayMode, onColor?: (rgb: Rgb) => void): Promise<RegionPick | null> {
    if (this.isActive()) return null;
    this.starting = true;
    try {
      const shots = await captureDisplays();
      if (!shots.length) throw new Error("Couldn't capture the screen");
      return await new Promise<RegionPick | null>((resolve) => {
        const session: Session = { id: ++this.counter, mode, shots: new Map(), onColor, finish: resolve, timeout: setTimeout(() => this.end(null), mode === "shot" ? EDIT_TIMEOUT_MS : PICK_TIMEOUT_MS) };
        this.session = session;
        for (const shot of shots) void this.present(session, shot).catch(() => this.end(null));
      });
    } finally {
      this.starting = false;
    }
  }

  dispose() {
    this.end(null);
    if (this.releaseTimer) clearTimeout(this.releaseTimer);
    this.destroyWindows();
  }

  private async present(session: Session, shot: Shot) {
    const win = await this.ensureWindow(shot.display);
    if (this.session !== session || win.isDestroyed()) return;
    session.shots.set(win.webContents.id, shot);
    const size = shot.image.getSize();
    win.setBounds(shot.display.bounds);
    win.webContents.send("overlay:frame", {
      session: session.id,
      mode: session.mode,
      width: size.width,
      height: size.height,
      scale: size.width / shot.display.bounds.width,
      pixels: shot.image.toBitmap()
    });
    // Never leave a pick running that the user can't see.
    setTimeout(() => {
      if (this.session === session && ![...this.windows.values()].some((item) => !item.isDestroyed() && item.isVisible())) this.end(null);
    }, 4000);
  }

  /** The page has drawn the frozen screen; only now is the window shown, so there is no flash. */
  private reveal(event: IpcMainEvent, sessionId: number) {
    const win = this.windowOf(event);
    if (!win || this.session?.id !== sessionId) return;
    win.setAlwaysOnTop(true, "screen-saver");
    const underCursor = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id === this.session.shots.get(event.sender.id)?.display.id;
    if (underCursor) {
      win.show();
      win.focus();
    } else {
      win.showInactive();
    }
  }

  private onResult(event: IpcMainEvent, sessionId: number, result: OverlayResult) {
    const session = this.session;
    if (!session || session.id !== sessionId || !this.windowOf(event)) return;
    const shot = session.shots.get(event.sender.id);
    if (!shot || !result || result.kind === "cancel") return this.end(null);
    if (result.kind === "color") {
      if (session.mode !== "color") return;
      session.onColor?.({ r: byte(result.r), g: byte(result.g), b: byte(result.b) });
      if (!result.keepOpen) this.end(null);
      return;
    }
    if (session.mode === "color") return;
    const size = shot.image.getSize();
    const x = clamp(Math.round(result.x), 0, size.width - 1);
    const y = clamp(Math.round(result.y), 0, size.height - 1);
    const width = clamp(Math.round(result.width), 0, size.width - x);
    const height = clamp(Math.round(result.height), 0, size.height - y);
    if (width < 3 || height < 3) return this.end(null);
    const scale = size.width / shot.display.bounds.width;
    const action = ACTIONS.includes(result.action as ShotAction) ? (result.action as ShotAction) : undefined;
    // An edited screenshot arrives as a finished picture; a plain region is cut from our own capture.
    let image = shot.image.crop({ x, y, width, height });
    if (result.kind === "image") {
      if (session.mode !== "shot" || !action || !result.png || result.png.byteLength > MAX_IMAGE_BYTES) return this.end(null);
      image = nativeImage.createFromBuffer(Buffer.from(result.png));
      if (image.isEmpty()) return this.end(null);
    }
    this.end({
      image,
      action,
      bounds: {
        x: Math.round(shot.display.bounds.x + x / scale),
        y: Math.round(shot.display.bounds.y + y / scale),
        width: Math.max(1, Math.round(width / scale)),
        height: Math.max(1, Math.round(height / scale))
      }
    });
  }

  private end(pick: RegionPick | null) {
    const session = this.session;
    if (!session) return;
    this.session = null;
    clearTimeout(session.timeout);
    for (const win of this.windows.values()) {
      if (win.isDestroyed()) continue;
      win.hide();
      win.webContents.send("overlay:clear");
    }
    // Keep the windows for the next use, but don't hold them forever.
    if (this.releaseTimer) clearTimeout(this.releaseTimer);
    this.releaseTimer = setTimeout(() => this.destroyWindows(), IDLE_RELEASE_MS);
    session.finish(pick);
  }

  private destroyWindows() {
    if (this.session) return;
    for (const win of this.windows.values()) if (!win.isDestroyed()) win.destroy();
    this.windows.clear();
    this.ready.clear();
  }

  private windowOf(event: IpcMainEvent | IpcMainInvokeEvent) {
    for (const win of this.windows.values()) if (!win.isDestroyed() && win.webContents.id === event.sender.id) return win;
    return null;
  }

  private async ensureWindow(display: Display) {
    let win = this.windows.get(display.id);
    if (!win || win.isDestroyed()) {
      win = this.createWindow({
        ...display.bounds,
        show: false,
        frame: false,
        thickFrame: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        hasShadow: false,
        enableLargerThanScreen: true,
        backgroundColor: "#000000",
        // The page must keep running while its window is hidden between picks.
        webPreferences: { backgroundThrottling: false }
      }, "/overlay");
      const id = win.webContents.id;
      let resolve = () => {};
      const promise = new Promise<void>((done) => { resolve = done; });
      this.ready.set(id, { promise, resolve });
      this.windows.set(display.id, win);
      const created = win;
      // Leaving the frozen screen (Alt+Tab, clicking a notification) cancels the pick.
      created.on("blur", () => {
        // Hiding the windows after a pick also blurs them; that must not cancel the next pick.
        const session = this.session;
        if (!session) return;
        setTimeout(() => {
          if (this.session === session && ![...this.windows.values()].some((other) => !other.isDestroyed() && other.isFocused())) this.end(null);
        }, 120);
      });
      created.on("closed", () => {
        this.ready.delete(id);
        if (this.windows.get(display.id) === created) this.windows.delete(display.id);
      });
    }
    const ready = this.ready.get(win.webContents.id);
    if (ready) await Promise.race([ready.promise, new Promise<void>((_, reject) => setTimeout(() => reject(new Error("overlay did not load")), 10_000))]);
    return win;
  }
}

/** One full-resolution screenshot per display. */
async function captureDisplays(): Promise<Shot[]> {
  const displays = screen.getAllDisplays();
  const physical = (display: Display) => ({ width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) });
  const shots: Shot[] = [];
  const done = new Set<number>();
  for (const display of displays) {
    if (done.has(display.id)) continue;
    const size = physical(display);
    // One request returns every screen scaled to fit this size, so displays of the same size share it.
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
    for (const other of displays) {
      const otherSize = physical(other);
      if (done.has(other.id) || otherSize.width !== size.width || otherSize.height !== size.height) continue;
      const source = sources.find((item) => item.display_id === String(other.id)) ?? (displays.length === 1 ? sources[0] : undefined);
      if (source && !source.thumbnail.isEmpty()) shots.push({ display: other, image: source.thumbnail });
      done.add(other.id);
    }
  }
  return shots;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(Number.isFinite(value) ? value : min, min), max);
const byte = (value: number) => clamp(Math.round(value), 0, 255);
