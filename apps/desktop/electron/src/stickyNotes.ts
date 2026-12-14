import { BrowserWindow, ipcMain, screen, type IpcMainInvokeEvent, type Rectangle } from "electron";

type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
type Backend = <T>(request: { type: string; payload?: unknown }, timeoutMs?: number) => Promise<ApiResponse<T>>;
export type Note = {
  id: string;
  content: string;
  color: string;
  pinned: boolean;
  sticky: boolean;
  onTop: boolean;
  hasBounds: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  createdAtUtc: string;
  updatedAtUtc: string;
  deletedAtUtc: string | null;
};
type NotePatch = Partial<Pick<Note, "content" | "color" | "pinned" | "sticky" | "onTop">>;
type Options = {
  hideFromCapture: () => boolean;
  /** Tells the main window that notes changed (it is not one of our windows). */
  notifyMain: (payload: { id?: string }) => void;
  isMain: (event: IpcMainInvokeEvent) => boolean;
  openInApp: (id: string) => void;
  isQuitting: () => boolean;
};

const DEFAULT_SIZE = { width: 280, height: 260 };
const MIN_SIZE = { width: 220, height: 150 };
const PAPER: Record<string, string> = { yellow: "#FDF3B4", green: "#D3F2C4", blue: "#CFE6FB", pink: "#FBD3E0", purple: "#E3D7FA", gray: "#E7E9EE" };

/**
 * Notes, and the ones stuck on the desktop as small windows.
 * Every change to a note goes through here, so the Notes tab and the desktop
 * windows always show the same thing.
 */
export class StickyNotes {
  private windows = new Map<string, BrowserWindow>();
  private boundsTimers = new Map<string, NodeJS.Timeout>();
  private hidden = false;
  /** The app is locked: no note is on screen, whatever `hidden` says. */
  private locked = false;
  private quitting = false;
  private restored = false;

  constructor(
    private backend: Backend,
    private createWindow: (options: Electron.BrowserWindowConstructorOptions, route: string) => BrowserWindow,
    private options: Options
  ) {
    const guard = <A extends unknown[], R>(handler: (event: IpcMainInvokeEvent, ...args: A) => R) => (event: IpcMainInvokeEvent, ...args: A) => {
      if (!this.options.isMain(event) && !this.noteOf(event)) throw new Error("not allowed");
      return handler(event, ...args);
    };
    ipcMain.handle("notes:list", guard((_event, trashed: boolean) => this.unwrap(this.backend<Note[]>({ type: "note.list", payload: { trashed: Boolean(trashed) } }))));
    ipcMain.handle("notes:get", guard((_event, id: string) => this.unwrap(this.backend<Note>({ type: "note.get", payload: { id: String(id) } }))));
    ipcMain.handle("notes:create", guard(async (event, input: { content?: string; color?: string; sticky?: boolean }) => {
      const from = this.noteOf(event);
      // A note made from a desktop note opens next to it.
      const near = from ? this.windows.get(from)?.getBounds() : undefined;
      const note = await this.create({ content: String(input?.content ?? ""), color: input?.color, sticky: Boolean(input?.sticky) }, near);
      this.changed(event, note.id);
      return note;
    }));
    ipcMain.handle("notes:update", guard(async (event, id: string, patch: NotePatch) => {
      const note = await this.unwrap(this.backend<Note>({ type: "note.update", payload: { ...cleanPatch(patch), id: String(id) } }));
      this.sync(note, patch?.sticky === true);
      this.changed(event, note.id);
      return note;
    }));
    ipcMain.handle("notes:remove", guard(async (event, id: string) => {
      await this.unwrap(this.backend({ type: "note.delete", payload: { id: String(id) } }));
      this.close(String(id));
      this.changed(event, String(id));
    }));
    ipcMain.handle("notes:restore", guard(async (event, id: string) => {
      const note = await this.unwrap(this.backend<Note>({ type: "note.restore", payload: { id: String(id) } }));
      this.changed(event, note.id);
      return note;
    }));
    ipcMain.handle("notes:purge", guard(async (event, id: string) => {
      await this.unwrap(this.backend({ type: "note.purge", payload: { id: String(id) } }));
      this.close(String(id));
      this.changed(event, String(id));
    }));
    ipcMain.handle("notes:emptyTrash", guard(async (event) => {
      await this.unwrap(this.backend({ type: "note.emptyTrash" }));
      this.changed(event);
    }));
    ipcMain.handle("notes:discardIfEmpty", guard(async (event, id: string) => {
      if (await this.discardIfEmpty(String(id))) this.changed(event, String(id));
    }));
    ipcMain.handle("notes:closeSticky", guard(async (event, id: string) => {
      await this.unstick(String(id));
      this.changed(event, String(id));
    }));
    ipcMain.handle("notes:openInApp", guard((_event, id: string) => this.options.openInApp(String(id))));
  }

  /** Puts the notes that were on the desktop back, once, when the app starts. */
  async restore() {
    if (this.restored) return;
    const result = await this.backend<Note[]>({ type: "note.list", payload: {} });
    if (!result.ok) return;
    this.restored = true;
    for (const note of result.data) if (note.sticky) this.open(note, false);
  }

  /** Hotkey: a new note on the desktop, ready to type in. */
  async newSticky() {
    if (this.locked) throw new Error("TT Manager is locked");
    if (this.hidden) this.setHidden(false);
    const note = await this.create({ content: "", sticky: true });
    this.options.notifyMain({ id: note.id });
    return note;
  }

  /** Hotkey: hide every desktop note, or bring them back. */
  toggleAll() {
    this.setHidden(!this.hidden);
    return { hidden: this.hidden, count: this.windows.size };
  }

  count() {
    return this.windows.size;
  }

  /** While the app is locked the notes are put away; they come back as they were. */
  setLocked(locked: boolean) {
    if (this.locked === locked) return;
    this.locked = locked;
    this.showOrHide();
  }

  applyCaptureProtection() {
    for (const win of this.windows.values()) if (!win.isDestroyed() && win.isVisible()) win.setContentProtection(this.options.hideFromCapture());
  }

  dispose() {
    this.quitting = true;
    for (const timer of this.boundsTimers.values()) clearTimeout(timer);
    for (const win of this.windows.values()) if (!win.isDestroyed()) win.destroy();
    this.windows.clear();
  }

  private async unwrap<T>(pending: Promise<ApiResponse<T>>) {
    const result = await pending;
    if (!result.ok) throw new Error(result.error.message);
    return result.data;
  }

  private async create(input: { content: string; color?: string; sticky: boolean }, near?: Rectangle) {
    const bounds = input.sticky ? this.placement(near) : undefined;
    const note = await this.unwrap(this.backend<Note>({ type: "note.create", payload: { ...input, bounds } }));
    if (note.sticky) this.open(note, true);
    return note;
  }

  /** Tell every window except the one that made the change. */
  private changed(event: IpcMainInvokeEvent, id?: string) {
    if (!this.options.isMain(event)) this.options.notifyMain({ id });
    for (const win of this.windows.values()) {
      if (!win.isDestroyed() && win.webContents.id !== event.sender.id) win.webContents.send("notes:changed", { id });
    }
  }

  /**
   * Makes the desktop window match the note. A window is only opened when this
   * change is the one that stuck the note: a text save that lands just after
   * the note was closed must not bring it back.
   */
  private sync(note: Note, stuckNow: boolean) {
    const win = this.windows.get(note.id);
    if (note.sticky && !note.deletedAtUtc) {
      if (!win || win.isDestroyed()) {
        if (stuckNow) this.open(note, true);
      } else {
        win.setAlwaysOnTop(note.onTop, "floating");
        win.setBackgroundColor(PAPER[note.color] ?? PAPER.yellow);
      }
    } else if (win) {
      this.close(note.id);
    }
  }

  private noteOf(event: IpcMainInvokeEvent) {
    for (const [id, win] of this.windows) if (!win.isDestroyed() && win.webContents.id === event.sender.id) return id;
    return null;
  }

  private close(id: string) {
    const win = this.windows.get(id);
    this.windows.delete(id);
    if (win && !win.isDestroyed()) win.destroy();
  }

  /** Takes a note off the desktop. One that was never written in is thrown away instead of kept. */
  private async unstick(id: string) {
    this.close(id);
    if (await this.discardIfEmpty(id)) return;
    await this.backend({ type: "note.update", payload: { id, sticky: false } });
  }

  private async discardIfEmpty(id: string) {
    const note = await this.backend<Note>({ type: "note.get", payload: { id } });
    if (!note.ok || !isEmpty(note.data.content) || note.data.deletedAtUtc) return false;
    this.close(id);
    await this.backend({ type: "note.purge", payload: { id } });
    return true;
  }

  private setHidden(hidden: boolean) {
    this.hidden = hidden;
    this.showOrHide();
  }

  private showOrHide() {
    const away = this.hidden || this.locked;
    for (const win of this.windows.values()) {
      if (win.isDestroyed()) continue;
      if (away) win.hide();
      else {
        win.showInactive();
        win.setContentProtection(this.options.hideFromCapture());
      }
    }
  }

  /** Where a new desktop note goes: beside the note it came from, or near the pointer, stepping so notes don't stack exactly. */
  private placement(near?: Rectangle): Rectangle {
    const anchor = near ? { x: near.x + 28, y: near.y + 28 } : (() => {
      const cursor = screen.getCursorScreenPoint();
      const step = (this.windows.size % 6) * 28;
      return { x: cursor.x - DEFAULT_SIZE.width / 2 + step, y: cursor.y - 20 + step };
    })();
    return fitToScreen({ ...DEFAULT_SIZE, ...anchor });
  }

  private open(note: Note, focus: boolean) {
    const existing = this.windows.get(note.id);
    if (existing && !existing.isDestroyed()) {
      if (focus) {
        existing.show();
        existing.focus();
      }
      return;
    }
    // A saved place can be on a screen that is no longer connected.
    const bounds = fitToScreen(note.hasBounds ? { x: note.x, y: note.y, width: note.width, height: note.height } : this.placement());
    const win = this.createWindow({
      ...bounds,
      minWidth: MIN_SIZE.width,
      minHeight: MIN_SIZE.height,
      show: false,
      frame: false,
      resizable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: note.onTop,
      backgroundColor: PAPER[note.color] ?? PAPER.yellow
    }, `/note?id=${encodeURIComponent(note.id)}${focus ? "&focus=1" : ""}`);
    this.windows.set(note.id, win);
    if (note.onTop) win.setAlwaysOnTop(true, "floating");
    win.once("ready-to-show", () => {
      if (win.isDestroyed() || this.hidden || this.locked) return;
      if (focus) {
        win.show();
        win.focus();
      } else {
        win.showInactive();
      }
      // Display affinity only sticks once the window is on screen.
      win.setContentProtection(this.options.hideFromCapture());
    });
    const saveBounds = () => {
      const pending = this.boundsTimers.get(note.id);
      if (pending) clearTimeout(pending);
      this.boundsTimers.set(note.id, setTimeout(() => {
        this.boundsTimers.delete(note.id);
        if (!win.isDestroyed()) void this.backend({ type: "note.update", payload: { id: note.id, bounds: win.getBounds() } });
      }, 400));
    };
    win.on("moved", saveBounds);
    win.on("resized", saveBounds);
    win.on("closed", () => {
      // Closed by the system (Alt+F4) rather than our own button: treat it the same way.
      if (this.windows.get(note.id) !== win) return;
      this.windows.delete(note.id);
      if (this.quitting || this.options.isQuitting()) return;
      void this.unstick(note.id).then(() => this.options.notifyMain({ id: note.id }));
    });
  }
}

function cleanPatch(patch: NotePatch): NotePatch {
  const out: NotePatch = {};
  if (typeof patch?.content === "string") out.content = patch.content;
  if (typeof patch?.color === "string") out.color = patch.color;
  if (typeof patch?.pinned === "boolean") out.pinned = patch.pinned;
  if (typeof patch?.sticky === "boolean") out.sticky = patch.sticky;
  if (typeof patch?.onTop === "boolean") out.onTop = patch.onTop;
  return out;
}

function isEmpty(content: string) {
  return content.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() === "";
}

/** Keeps a window inside the work area of the nearest screen. */
function fitToScreen(bounds: Rectangle): Rectangle {
  const area = screen.getDisplayMatching(bounds).workArea;
  const width = Math.min(Math.max(bounds.width, MIN_SIZE.width), area.width);
  const height = Math.min(Math.max(bounds.height, MIN_SIZE.height), area.height);
  return {
    width,
    height,
    x: Math.round(Math.min(Math.max(bounds.x, area.x), area.x + area.width - width)),
    y: Math.round(Math.min(Math.max(bounds.y, area.y), area.y + area.height - height))
  };
}
