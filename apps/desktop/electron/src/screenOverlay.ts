import { BrowserWindow, desktopCapturer, ipcMain, nativeImage, screen, type Display, type IpcMainEvent, type IpcMainInvokeEvent, type NativeImage, type Rectangle } from "electron";
import type { Rgb } from "./color";

export type OverlayMode = "text" | "shot" | "pin" | "color" | "record" | "qr";
export type ShotAction = "copy" | "save" | "pin" | "text";
/** What to do with a QR code that was read. */
export type QrAction = "copy" | "open" | "add";
/** `bounds` is where the region sits on the desktop; `area` is the same region in screen pixels. */
export type RegionPick = { image: NativeImage; bounds: Rectangle; area: Rectangle; action?: ShotAction; record?: { mic: boolean; systemAudio: boolean }; qr?: { action: QrAction; text: string } };
/** What the recorder's area picker starts from: the sound switches, the windows on screen (screen pixels, front to back) and the last area (desktop coordinates). */
export type RecordContext = { mic: boolean; systemAudio: boolean; windows: Rectangle[]; last: Rectangle | null };
/** A frozen picture: one display, or every display joined into one (`display` is null, `area` is in screen pixels). */
type Shot = { display: Display | null; image: NativeImage; area: Rectangle; screens?: Rectangle[] };
type OverlayResult =
  | { kind: "cancel" }
  | { kind: "region"; x: number; y: number; width: number; height: number; action?: ShotAction; record?: { mic: boolean; systemAudio: boolean } }
  | { kind: "image"; action: ShotAction; x: number; y: number; width: number; height: number; png: Uint8Array }
  | { kind: "qr"; action: QrAction; text: string; x: number; y: number; width: number; height: number }
  | { kind: "color"; r: number; g: number; b: number; keepOpen: boolean };
type Session = {
  id: number;
  mode: OverlayMode;
  shots: Map<number, Shot>;
  onColor?: (rgb: Rgb) => void;
  record?: RecordContext;
  finish: (pick: RegionPick | null) => void;
  timeout: NodeJS.Timeout;
};

const IDLE_RELEASE_MS = 10 * 60_000;
const ACTIONS: ShotAction[] = ["copy", "save", "pin", "text"];
const QR_ACTIONS: QrAction[] = ["copy", "open", "add"];
/** More than the largest QR code holds. */
const MAX_QR_TEXT = 8000;
/** A pick that nobody finishes is cancelled. Annotating a screenshot takes longer than dragging a region. */
const PICK_TIMEOUT_MS = 2 * 60_000;
const EDIT_TIMEOUT_MS = 30 * 60_000;
const MAX_IMAGE_BYTES = 80 * 1024 * 1024;
/** Modes where one selection may reach across displays. Colour picking stays on one display. */
const JOINED_MODES: OverlayMode[] = ["shot", "text", "pin", "record", "qr"];
const JOINED_WINDOW = -1;
const MAX_JOINED_SIDE = 16384;
const MAX_JOINED_PIXELS = 48_000_000;

/**
 * Freezes the screen and lets the user drag a region or pick a pixel.
 * A borderless window shows the screenshot, so what the user selects is exactly
 * what was on screen when the hotkey was pressed. With several displays, one
 * window covers them all and a selection can reach from one display to the next.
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
  async pick(mode: OverlayMode, onColor?: (rgb: Rgb) => void, record?: RecordContext): Promise<RegionPick | null> {
    if (this.isActive()) return null;
    this.starting = true;
    try {
      const shots = await captureDisplays();
      if (!shots.length) throw new Error("Couldn't capture the screen");
      return await new Promise<RegionPick | null>((resolve) => {
        const session: Session = { id: ++this.counter, mode, shots: new Map(), onColor, record, finish: resolve, timeout: setTimeout(() => this.end(null), mode === "shot" ? EDIT_TIMEOUT_MS : PICK_TIMEOUT_MS) };
        this.session = session;
        const joined = shots.length > 1 && JOINED_MODES.includes(mode) ? joinShots(shots) : null;
        for (const shot of joined ? [joined] : shots) void this.present(session, shot, shots).catch(() => this.end(null));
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

  private async present(session: Session, shot: Shot, parts: Shot[] = []) {
    const win = await this.ensureWindow(shot.display?.id ?? JOINED_WINDOW, shot.display?.bounds ?? screen.screenToDipRect(null, shot.area));
    if (this.session !== session || win.isDestroyed()) return;
    if (shot.display) win.setBounds(shot.display.bounds);
    else if (!coverArea(win, shot.area)) {
      // The window could not be laid over every display: go back to one window each.
      for (const part of parts) void this.present(session, part).catch(() => this.end(null));
      return;
    }
    session.shots.set(win.webContents.id, shot);
    const size = shot.image.getSize();
    const scale = size.width / win.getBounds().width;
    win.webContents.send("overlay:frame", {
      session: session.id,
      mode: session.mode,
      width: size.width,
      height: size.height,
      scale,
      screens: shot.screens?.map((part) => ({ x: (part.x - shot.area.x) / scale, y: (part.y - shot.area.y) / scale, width: part.width / scale, height: part.height / scale })),
      record: session.mode === "record" && session.record ? recordInfo(session.record, shot) : undefined,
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
    const shot = this.session.shots.get(event.sender.id);
    const underCursor = shot && (!shot.display || screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id === shot.display.id);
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
    if (result.kind === "qr") {
      if ((session.mode !== "qr" && session.mode !== "shot") || !QR_ACTIONS.includes(result.action) || typeof result.text !== "string" || !result.text || result.text.length > MAX_QR_TEXT) return this.end(null);
      return this.end({ image: nativeImage.createEmpty(), qr: { action: result.action, text: result.text }, bounds: placeOf(shot, { x, y, width, height }), area: { x: shot.area.x + x, y: shot.area.y + y, width, height } });
    }
    if (session.mode === "qr") return this.end(null);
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
      record: session.mode === "record" && result.kind === "region" && result.record ? { mic: Boolean(result.record.mic), systemAudio: Boolean(result.record.systemAudio) } : undefined,
      bounds: placeOf(shot, { x, y, width, height }),
      area: { x: shot.area.x + x, y: shot.area.y + y, width, height }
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

  private async ensureWindow(key: number, bounds: Rectangle) {
    let win = this.windows.get(key);
    if (!win || win.isDestroyed()) {
      win = this.createWindow({
        ...bounds,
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
      this.windows.set(key, win);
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
        if (this.windows.get(key) === created) this.windows.delete(key);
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
      if (source && !source.thumbnail.isEmpty()) shots.push({ display: other, image: source.thumbnail, area: { ...screen.dipToScreenRect(null, other.bounds), ...source.thumbnail.getSize() } });
      done.add(other.id);
    }
  }
  return shots;
}

/** Every display's picture laid out as the displays are arranged, in screen pixels. */
function joinShots(shots: Shot[]): Shot | null {
  const left = Math.min(...shots.map((shot) => shot.area.x));
  const top = Math.min(...shots.map((shot) => shot.area.y));
  const width = Math.max(...shots.map((shot) => shot.area.x + shot.area.width)) - left;
  const height = Math.max(...shots.map((shot) => shot.area.y + shot.area.height)) - top;
  if (width > MAX_JOINED_SIDE || height > MAX_JOINED_SIDE || width * height > MAX_JOINED_PIXELS) return null;
  const pixels = Buffer.alloc(width * height * 4);
  for (const shot of shots) {
    const from = shot.image.toBitmap();
    const row = shot.area.width * 4;
    if (from.length < row * shot.area.height) return null;
    const offset = ((shot.area.y - top) * width + (shot.area.x - left)) * 4;
    for (let y = 0; y < shot.area.height; y++) from.copy(pixels, offset + y * width * 4, y * row, (y + 1) * row);
  }
  // The display under the pointer comes first: that is where the page puts its label.
  const pointer = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
  const screens = [...shots].sort((a, b) => Number(b.display?.id === pointer) - Number(a.display?.id === pointer)).map((shot) => shot.area);
  return { display: null, image: nativeImage.createFromBitmap(pixels, { width, height }), area: { x: left, y: top, width, height }, screens };
}

/** The picker's starting point for one frozen picture (a display, or all of them joined), in that picture's own pixels. */
function recordInfo(record: RecordContext, shot: Shot) {
  const size = shot.image.getSize();
  const inside = (box: Rectangle) => {
    const x = Math.max(0, box.x - shot.area.x);
    const y = Math.max(0, box.y - shot.area.y);
    const right = Math.min(size.width, box.x - shot.area.x + box.width);
    const bottom = Math.min(size.height, box.y - shot.area.y + box.height);
    return right - x >= 16 && bottom - y >= 16 ? { x, y, width: right - x, height: bottom - y } : null;
  };
  // A window partly outside the picture is offered as the part that is in it.
  const windows = record.windows.slice(0, 200).map((box) => inside(box)).filter((box): box is Rectangle => box !== null);
  const last = record.last && (!shot.display || screen.getDisplayMatching(record.last).id === shot.display.id) ? inside(screen.dipToScreenRect(null, record.last)) : null;
  return { mic: record.mic, systemAudio: record.systemAudio, windows, last };
}

/** Lays the window over an area given in screen pixels; false when the system won't allow it. */
function coverArea(win: BrowserWindow, area: Rectangle) {
  for (let attempt = 0; attempt < 3; attempt++) {
    // Moving the window can change its scale, so the area is converted again each time.
    win.setBounds(screen.screenToDipRect(win, area));
    const got = screen.dipToScreenRect(win, win.getBounds());
    if (Math.abs(got.x - area.x) <= 2 && Math.abs(got.y - area.y) <= 2 && Math.abs(got.width - area.width) <= 2 && Math.abs(got.height - area.height) <= 2) return true;
  }
  return false;
}

/** Where a part of the picture (in picture pixels) sits on the desktop. */
function placeOf(shot: Shot, part: Rectangle): Rectangle {
  if (!shot.display) {
    const place = screen.screenToDipRect(null, { x: shot.area.x + part.x, y: shot.area.y + part.y, width: part.width, height: part.height });
    return { ...place, width: Math.max(1, place.width), height: Math.max(1, place.height) };
  }
  const scale = shot.image.getSize().width / shot.display.bounds.width;
  return {
    x: Math.round(shot.display.bounds.x + part.x / scale),
    y: Math.round(shot.display.bounds.y + part.y / scale),
    width: Math.max(1, Math.round(part.width / scale)),
    height: Math.max(1, Math.round(part.height / scale))
  };
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(Number.isFinite(value) ? value : min, min), max);
const byte = (value: number) => clamp(Math.round(value), 0, 255);
