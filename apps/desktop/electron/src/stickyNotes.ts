import { BrowserWindow, ipcMain, screen, type IpcMainInvokeEvent, type Rectangle } from "electron";
import fs from "node:fs";
import path from "node:path";
import { homeNear, snapBox, type Home } from "./snap";
import { arrangeBoxes, LAYOUT_GAP, NOTE_LAYOUTS, type NoteLayout } from "./noteLayouts";

type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
type Backend = <T>(request: { type: string; payload?: unknown }, timeoutMs?: number) => Promise<ApiResponse<T>>;
export type Note = {
  id: string;
  title: string;
  content: string;
  color: string;
  labels: string[];
  pinned: boolean;
  sticky: boolean;
  onTop: boolean;
  collapsed: boolean;
  hasBounds: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  createdAtUtc: string;
  updatedAtUtc: string;
  deletedAtUtc: string | null;
};
type NotePatch = Partial<Pick<Note, "title" | "content" | "color" | "labels" | "pinned" | "sticky" | "onTop" | "collapsed">>;
type NoteLabel = { id: string; name: string; color: string };
/** The notes on the desktop: how many there are, whether none of them shows, and the ones closed one by one. */
export type DesktopNotes = { count: number; hidden: boolean; closed: string[] };
type Options = {
  /** Where the app keeps its own small files. */
  dataDir: () => string;
  /** The number of notes on the desktop changed, or they were hidden or shown. */
  desktopChanged: (state: DesktopNotes) => void;
  hideFromCapture: () => boolean;
  /** Tells the main window that notes changed (it is not one of our windows). */
  notifyMain: (payload: { id?: string }) => void;
  isMain: (event: IpcMainInvokeEvent) => boolean;
  openInApp: (id: string) => void;
  isQuitting: () => boolean;
};

const DEFAULT_SIZE = { width: 280, height: 260 };
const MIN_SIZE = { width: 220, height: 150 };
const MAX_NEW_SIZE = { width: 900, height: 900 };
/** A rolled-up note is only its title bar: the same height as the bar of an open note. */
const BAR_HEIGHT = 40;
const DRAG_LIMIT_MS = 120_000;
/** How close a dragged note has to come to its place in the layout, or to one it left, to land on it. */
const SLOT_REACH = 40;
const LEFT_REACH = 28;
/** A note that stayed this long somewhere remembers the place when it is dragged away. */
const SETTLED_MS = 30_000;
const LEFT_PLACES = 2;
const PAPER: Record<string, string> = { yellow: "#FDF3B4", orange: "#FFE0B8", red: "#FFD2CC", pink: "#FBD3E0", purple: "#E3D7FA", blue: "#CFE6FB", teal: "#C5EEEA", green: "#D3F2C4", lime: "#E6F5B5", brown: "#EBDCCB", gray: "#E7E9EE", white: "#FFFFFF" };
/** The paper of a note: a named one, or a colour of the user's own. */
const paperColor = (color: string) => (/^#[0-9a-f]{6}$/i.test(color) ? color : PAPER[color] ?? PAPER.yellow);
const MENU_WIDTH = 248;
/**
 * The level of a note that is kept on top. Not "floating": Electron puts windows of that
 * level right behind the taskbar every time the level is set, which is under every other
 * note kept on top, so a note fell behind the others whenever it was saved.
 */
const TOP_LEVEL = "pop-up-menu";

/**
 * Notes, and the ones stuck on the desktop as small windows.
 * Every change to a note goes through here, so the Notes tab and the desktop
 * windows always show the same thing.
 */
export class StickyNotes {
  private windows = new Map<string, BrowserWindow>();
  private boundsTimers = new Map<string, NodeJS.Timeout>();
  /** Notes that are rolled up, with the height each goes back to. */
  private rolled = new Map<string, number>();
  /** Notes being dragged by their bar. */
  private drags = new Map<string, NodeJS.Timeout>();
  /** The size the last note was dragged to: the next new note starts with it. */
  private lastSize = { ...DEFAULT_SIZE };
  private hidden = false;
  /** Notes closed one by one: still desktop notes, only not on screen. */
  private closed = new Set<string>();
  /** The notes from the one used longest ago to the one used last: the order they lie over each other. */
  private order: string[] = [];
  private restackTimer: NodeJS.Timeout | null = null;
  /** The app is locked: no note is on screen, whatever `hidden` says. */
  private locked = false;
  private quitting = false;
  private restored = false;
  /** The menu of a note: a small window of its own, so it fits whatever size the note has. */
  private menu: { id: string; win: BrowserWindow; /** Where it goes under the button, and where its foot goes when it has to open upwards. */ below: number; above: number } | null = null;
  private menuClosed = { id: "", at: 0 };
  private saving = new Map<string, Promise<void>>();
  /** Where the notes were before they were last arranged, to put them back. */
  private before: Map<string, { bounds: Rectangle; full: number | null }> | null = null;
  /** The places of the last arrangement, by the note each was made for. */
  private slots = new Map<string, { x: number; y: number; width: number }>();
  /** The last places each note was dragged away from, and when each note was last put down. */
  private left = new Map<string, { x: number; y: number }[]>();
  private putDown = new Map<string, number>();

  constructor(
    private backend: Backend,
    private createWindow: (options: Electron.BrowserWindowConstructorOptions, route: string) => BrowserWindow,
    private options: Options
  ) {
    const guard = <A extends unknown[], R>(handler: (event: IpcMainInvokeEvent, ...args: A) => R) => (event: IpcMainInvokeEvent, ...args: A) => {
      if (!this.options.isMain(event) && !this.noteOf(event) && !this.fromMenu(event)) throw new Error("not allowed");
      return handler(event, ...args);
    };
    ipcMain.handle("notes:list", guard((_event, trashed: boolean) => this.unwrap(this.backend<Note[]>({ type: "note.list", payload: { trashed: Boolean(trashed) } }))));
    ipcMain.handle("notes:get", guard((_event, id: string) => this.unwrap(this.backend<Note>({ type: "note.get", payload: { id: String(id) } }))));
    ipcMain.handle("notes:create", guard(async (event, input: { title?: string; content?: string; color?: string; labels?: string[]; sticky?: boolean }) => {
      const from = this.noteOf(event);
      // A note made from a desktop note opens next to it.
      const near = from ? this.windows.get(from)?.getBounds() : undefined;
      const note = await this.create({ title: String(input?.title ?? ""), content: String(input?.content ?? ""), color: input?.color, labels: Array.isArray(input?.labels) ? input.labels.map(String) : [], sticky: Boolean(input?.sticky) }, near);
      this.changed(event, note.id);
      return note;
    }));
    ipcMain.handle("notes:update", guard(async (event, id: string, patch: NotePatch) => {
      // Rolling up or down changes the window at once; saving it follows. Waiting for the
      // save left the title bar alone in a full-size note for a moment.
      const rolling = this.windows.get(String(id));
      if (typeof patch?.collapsed === "boolean" && rolling && !rolling.isDestroyed()) this.roll(String(id), rolling, patch.collapsed);
      const note = await this.inOrder(String(id), () => this.unwrap(this.backend<Note>({ type: "note.update", payload: { ...cleanPatch(patch), id: String(id) } })));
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
      if (await this.hideOne(String(id))) this.changed(event, String(id));
    }));
    ipcMain.handle("notes:showSticky", guard((_event, id: string) => {
      if (!this.locked) this.showOne(String(id));
      return this.desktop();
    }));
    ipcMain.handle("notes:openInApp", guard((_event, id: string) => this.options.openInApp(String(id))));
    ipcMain.handle("notes:labels", guard(() => this.unwrap(this.backend<NoteLabel[]>({ type: "note.labels" }))));
    ipcMain.handle("notes:saveLabel", guard(async (event, label: Partial<NoteLabel>) => {
      const saved = await this.unwrap(this.backend<NoteLabel>({ type: "note.label.save", payload: { id: String(label?.id ?? ""), name: String(label?.name ?? ""), color: String(label?.color ?? "") } }));
      this.changed(event);
      return saved;
    }));
    ipcMain.handle("notes:deleteLabel", guard(async (event, id: string) => {
      await this.unwrap(this.backend({ type: "note.label.delete", payload: { id: String(id) } }));
      this.changed(event);
    }));
    ipcMain.handle("notes:dragStart", guard((event) => {
      const id = this.noteOf(event);
      if (id) this.dragStart(id);
    }));
    ipcMain.handle("notes:dragEnd", guard((event) => {
      const id = this.noteOf(event);
      if (id) this.dragEnd(id);
    }));
    ipcMain.handle("notes:front", guard((event) => {
      const win = this.windows.get(this.noteOf(event) ?? "");
      // A press anywhere on a note puts it in front of the other notes, also among the ones kept on top.
      if (win && !win.isDestroyed() && win.isVisible()) {
        win.moveTop();
        this.used(this.noteOf(event) ?? "");
      }
    }));
    ipcMain.handle("notes:openMenu", guard((event, anchor: { x?: number; y?: number }) => {
      const id = this.noteOf(event);
      if (id) this.openMenu(id, Number(anchor?.x) || 0, Number(anchor?.y) || 0);
    }));
    ipcMain.handle("notes:menuSize", guard((event, height: number) => {
      if (this.fromMenu(event)) this.sizeMenu(Number(height) || 0);
    }));
    ipcMain.handle("notes:menuDone", guard((event, action?: string) => {
      if (!this.fromMenu(event) || !this.menu) return;
      const note = this.windows.get(this.menu.id);
      this.closeMenu();
      // What is left to do happens in the note itself.
      if (action === "rename" && note && !note.isDestroyed()) {
        note.focus();
        note.webContents.send("notes:command", "rename");
      }
    }));
    ipcMain.handle("notes:arrange", guard((event, layout: string) => {
      // Arranged on the screen of the note it was asked from.
      const from = this.windows.get(this.noteOf(event) ?? (this.fromMenu(event) ? this.menu?.id ?? "" : ""));
      this.closeMenu();
      return this.arrange(String(layout), from && !from.isDestroyed() ? from.getBounds() : undefined);
    }));
    ipcMain.handle("notes:putBack", guard(() => {
      this.closeMenu();
      return this.putBack();
    }));
    ipcMain.handle("notes:canPutBack", guard(() => this.canPutBack()));
    ipcMain.handle("notes:desktop", guard(() => this.desktop()));
    ipcMain.handle("notes:setHidden", guard((_event, hidden: boolean) => {
      if (!this.locked) this.setHidden(Boolean(hidden));
      return this.desktop();
    }));
    this.loadState();
  }

  /** Puts the notes that were on the desktop back, once, when the app starts. */
  async restore() {
    if (this.restored) return;
    const result = await this.backend<Note[]>({ type: "note.list", payload: {} });
    if (!result.ok) return;
    this.restored = true;
    const sticky = new Set(result.data.filter((note) => note.sticky).map((note) => note.id));
    for (const id of [...this.closed]) if (!sticky.has(id)) this.closed.delete(id);
    this.order = this.order.filter((id) => sticky.has(id));
    for (const note of result.data) if (note.sticky) this.open(note, false);
    this.options.desktopChanged(this.desktop());
  }

  /** How many notes are on the desktop, and whether they are put away. */
  desktop(): DesktopNotes {
    return { count: this.windows.size, hidden: this.windows.size > 0 && !this.anyShowing(), closed: [...this.closed].filter((id) => this.windows.has(id)) };
  }

  /** Shortcut: every note back on the desktop, above the other windows. Returns how many there are. */
  showAll() {
    this.setHidden(false);
    return this.windows.size;
  }

  /** Shortcut: every note off the screen. */
  hideAll() {
    this.setHidden(true);
    return this.windows.size;
  }

  /** Called when the app quits: a note moved or sized a moment ago still has its place to save. */
  async shutdown() {
    const saves: Promise<unknown>[] = [];
    for (const [id, timer] of this.boundsTimers) {
      clearTimeout(timer);
      const win = this.windows.get(id);
      if (win && !win.isDestroyed()) saves.push(this.backend({ type: "note.update", payload: { id, bounds: this.boundsOf(id, win) } }));
    }
    this.boundsTimers.clear();
    await Promise.all(saves).catch(() => undefined);
  }

  /** Hotkey: a new note on the desktop, ready to type in. */
  async newSticky() {
    if (this.locked) throw new Error("TT Manager is locked");
    const note = await this.create({ title: "", content: "", labels: [], sticky: true });
    this.options.notifyMain({ id: note.id });
    return note;
  }

  /** Hotkey: with a note showing, hide them all; with none showing, bring every one back. */
  toggleAll() {
    const hide = this.anyShowing();
    this.setHidden(hide);
    return { hidden: hide, count: this.windows.size };
  }

  count() {
    return this.windows.size;
  }

  /**
   * Tidies the notes on screen into a layout: a column at a side, a row along the top, a grid
   * or a cascade. `near` says which screen; without it, the one the pointer is on.
   * Returns how many notes were moved into place.
   */
  arrange(layout: string, near?: Rectangle) {
    if (this.locked || !(NOTE_LAYOUTS as readonly string[]).includes(layout)) return 0;
    const shown = [...this.windows].filter(([, win]) => !win.isDestroyed() && win.isVisible());
    if (!shown.length) return 0;
    const area = (near ? screen.getDisplayMatching(near) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())).workArea;
    const now = shown.map(([, win]) => win.getBounds());
    const next = arrangeBoxes(layout as NoteLayout, now, area);
    this.before = new Map(shown.map(([id], index) => [id, { bounds: now[index], full: this.rolled.get(id) ?? null }]));
    shown.forEach(([id, win], index) => {
      const to = next[index];
      // A rolled-up note stays rolled up; a new height is the one it opens to.
      if (this.rolled.has(id)) {
        if (to.height !== now[index].height) this.rolled.set(id, Math.max(MIN_SIZE.height, to.height));
        win.setBounds({ x: to.x, y: to.y, width: to.width, height: BAR_HEIGHT });
      } else {
        win.setBounds(to);
      }
      win.emit("moved");
    });
    this.slots = new Map(shown.map(([id], index) => [id, { x: next[index].x, y: next[index].y, width: next[index].width }]));
    this.left.clear();
    this.putDown.clear();
    this.saveState();
    this.options.desktopChanged(this.desktop());
    return shown.length;
  }

  canPutBack() {
    return Boolean(this.before && [...this.before.keys()].some((id) => this.windows.has(id)));
  }

  /** Undoes the last arrangement: every note goes back to where it was, at the size it had. */
  putBack() {
    const before = this.before;
    this.before = null;
    if (!before || this.locked) return 0;
    let moved = 0;
    for (const [id, was] of before) {
      const win = this.windows.get(id);
      if (!win || win.isDestroyed()) continue;
      if (this.rolled.has(id)) {
        if (was.full !== null) this.rolled.set(id, was.full);
        win.setBounds({ ...was.bounds, height: BAR_HEIGHT });
      } else {
        win.setBounds(was.full !== null ? { ...was.bounds, height: was.full } : was.bounds);
      }
      win.emit("moved");
      moved += 1;
    }
    this.slots.clear();
    this.left.clear();
    this.putDown.clear();
    this.saveState();
    this.options.desktopChanged(this.desktop());
    return moved;
  }

  /** While the app is locked the notes are put away; they come back as they were. */
  setLocked(locked: boolean) {
    if (this.locked === locked) return;
    this.locked = locked;
    if (locked) this.closeMenu();
    this.showOrHide();
  }

  applyCaptureProtection() {
    for (const win of this.windows.values()) if (!win.isDestroyed() && win.isVisible()) win.setContentProtection(this.options.hideFromCapture());
  }

  dispose() {
    this.quitting = true;
    for (const timer of this.boundsTimers.values()) clearTimeout(timer);
    if (this.restackTimer) clearTimeout(this.restackTimer);
    for (const win of this.windows.values()) if (!win.isDestroyed()) win.destroy();
    this.windows.clear();
  }

  /**
   * Changes to one note are saved one after the other, in the order they were made. The
   * service now and then takes seconds over one; a later change must not land before it.
   */
  private inOrder<T>(id: string, work: () => Promise<T>): Promise<T> {
    const run = (this.saving.get(id) ?? Promise.resolve()).then(work, work);
    const settled = run.then(() => undefined, () => undefined);
    this.saving.set(id, settled);
    void settled.then(() => {
      if (this.saving.get(id) === settled) this.saving.delete(id);
    });
    return run;
  }

  private async unwrap<T>(pending: Promise<ApiResponse<T>>) {
    const result = await pending;
    if (!result.ok) throw new Error(result.error.message);
    return result.data;
  }

  private async create(input: { title: string; content: string; color?: string; labels: string[]; sticky: boolean }, near?: Rectangle) {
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
        // Only when it changes: setting it again would reorder the notes on every save.
        if (win.isAlwaysOnTop() !== note.onTop) win.setAlwaysOnTop(note.onTop, TOP_LEVEL);
        win.setBackgroundColor(paperColor(note.color));
        this.roll(note.id, win, note.collapsed);
      }
    } else if (win) {
      this.close(note.id);
    }
  }

  /** This note was just used: it is the one in front from now on, also after the notes are hidden and shown. */
  private used(id: string) {
    if (!id || this.order[this.order.length - 1] === id) return;
    this.order = this.order.filter((one) => one !== id);
    this.order.push(id);
    this.saveState();
  }

  /**
   * The notes from the back to the front. A note not used yet goes behind the used ones,
   * and among those an open note lies over the rolled-up ones: a bar across a note's text
   * is in the way, a note over a bar is not.
   */
  private stack() {
    const rank = (id: string) => this.order.indexOf(id);
    return [...this.windows.keys()].sort((a, b) => rank(a) - rank(b) || Number(!this.rolled.has(a)) - Number(!this.rolled.has(b)));
  }

  /** Lays the notes on screen over each other in their order, a moment after the last of them appeared. */
  private restackSoon() {
    if (this.restackTimer) clearTimeout(this.restackTimer);
    this.restackTimer = setTimeout(() => {
      this.restackTimer = null;
      for (const id of this.stack()) {
        const win = this.windows.get(id);
        if (win && !win.isDestroyed() && win.isVisible()) bringUp(win);
      }
    }, 250);
  }

  private noteOf(event: IpcMainInvokeEvent) {
    for (const [id, win] of this.windows) if (!win.isDestroyed() && win.webContents.id === event.sender.id) return id;
    return null;
  }

  private close(id: string) {
    const win = this.windows.get(id);
    if (this.menu?.id === id) this.closeMenu();
    this.windows.delete(id);
    this.rolled.delete(id);
    this.left.delete(id);
    this.putDown.delete(id);
    const listed = this.order.includes(id);
    this.order = this.order.filter((one) => one !== id);
    if (this.closed.delete(id) || listed) this.saveState();
    if (win && !win.isDestroyed()) win.destroy();
    this.options.desktopChanged(this.desktop());
  }

  /**
   * Rolls a note up to its title bar, or back down to the size it had. The
   * place it is saved with is always its full size, so it opens right next time.
   */
  private roll(id: string, win: BrowserWindow, up: boolean) {
    if (up === this.rolled.has(id)) return;
    const bounds = win.getBounds();
    if (up) {
      this.rolled.set(id, bounds.height);
      win.setMinimumSize(MIN_SIZE.width, BAR_HEIGHT);
      win.setMaximumSize(10_000, BAR_HEIGHT);
      win.setBounds({ ...bounds, height: BAR_HEIGHT });
    } else {
      const height = Math.max(MIN_SIZE.height, this.rolled.get(id) ?? DEFAULT_SIZE.height);
      this.rolled.delete(id);
      win.setMaximumSize(10_000, 10_000);
      win.setMinimumSize(MIN_SIZE.width, MIN_SIZE.height);
      // Rolled down again near the bottom of the screen, it moves up enough to be seen whole.
      win.setBounds(fitToScreen({ ...bounds, height }));
    }
  }

  /**
   * The note is being dragged by its bar. The bar is an ordinary part of the page, so that a
   * double-click on it reaches the page; the window follows the pointer from here instead.
   */
  private dragStart(id: string) {
    const win = this.windows.get(id);
    if (!win || win.isDestroyed() || this.drags.has(id)) return;
    const from = win.getBounds();
    const grab = screen.getCursorScreenPoint();
    const started = Date.now();
    const homes = this.homesOf(id, from.width);
    if (started - (this.putDown.get(id) ?? 0) >= SETTLED_MS) this.remember(id, from);
    let farthest = 0;
    this.drags.set(id, setInterval(() => {
      // A drag whose end was never reported must not hold on to the note.
      if (win.isDestroyed() || Date.now() - started > DRAG_LIMIT_MS) return this.dragEnd(id);
      const at = screen.getCursorScreenPoint();
      const moving = { x: from.x + at.x - grab.x, y: from.y + at.y - grab.y, width: from.width, height: from.height };
      farthest = Math.max(farthest, Math.hypot(at.x - grab.x, at.y - grab.y));
      const others = this.othersOnScreen(id);
      // Back near a place in the layout, or one it was taken from, the note lands exactly there.
      // Elsewhere, near the side of the screen or of another note, it jumps onto that, with the
      // same room between as the layout has: notes line up without pixel-exact dragging.
      const { x, y } = homeNear(moving, homes, others, from, farthest)
        ?? snapBox(moving, others, screen.getDisplayNearestPoint(at).workArea, undefined, this.slots.size ? LAYOUT_GAP : 0);
      const now = win.getBounds();
      // The size is set with the place: moved between screens of different scale, a window
      // that is only given a place slowly changes size.
      if (now.x !== x || now.y !== y) win.setBounds({ x, y, width: from.width, height: from.height });
    }, 8));
  }

  /** The places a note is drawn to: its own in the layout, those made for notes as wide, and the ones it left. */
  private homesOf(id: string, width: number): Home[] {
    const homes: Home[] = [];
    for (const [owner, slot] of this.slots) if (owner === id || slot.width === width) homes.push({ x: slot.x, y: slot.y, reach: SLOT_REACH });
    for (const place of [...(this.left.get(id) ?? []), this.windows.get(id)!.getBounds()]) homes.push({ x: place.x, y: place.y, reach: LEFT_REACH });
    return homes;
  }

  private remember(id: string, { x, y }: Rectangle) {
    const known = (this.left.get(id) ?? []).filter((place) => place.x !== x || place.y !== y);
    this.left.set(id, [...known, { x, y }].slice(-LEFT_PLACES));
  }

  /** Where the other notes on screen are. */
  private othersOnScreen(id: string) {
    const boxes: Rectangle[] = [];
    for (const [other, win] of this.windows) if (other !== id && !win.isDestroyed() && win.isVisible()) boxes.push(win.getBounds());
    return boxes;
  }

  private dragEnd(id: string) {
    const timer = this.drags.get(id);
    if (!timer) return;
    clearInterval(timer);
    this.drags.delete(id);
    this.putDown.set(id, Date.now());
    const win = this.windows.get(id);
    // Saves the new place, as a move by the system would.
    if (win && !win.isDestroyed()) win.emit("moved");
  }

  /** The place and full size of a note's window, whether it is rolled up or not. */
  private boundsOf(id: string, win: BrowserWindow) {
    const bounds = win.getBounds();
    return { ...bounds, height: this.rolled.get(id) ?? bounds.height };
  }

  private stateFile() {
    return path.join(this.options.dataDir(), "desktop-notes.json");
  }

  private loadState() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.stateFile(), "utf8")) as { hidden?: unknown; closed?: unknown; order?: unknown; slots?: unknown; size?: { width?: unknown; height?: unknown } };
      this.hidden = raw.hidden === true;
      if (Array.isArray(raw.order)) this.order = [...new Set(raw.order.map(String))];
      if (Array.isArray(raw.slots)) {
        for (const slot of raw.slots as { id?: unknown; x?: unknown; y?: unknown; width?: unknown }[]) {
          if (slot && [slot.x, slot.y, slot.width].every(Number.isFinite)) this.slots.set(String(slot.id), { x: Number(slot.x), y: Number(slot.y), width: Number(slot.width) });
        }
      }
      if (Array.isArray(raw.closed)) this.closed = new Set(raw.closed.map(String));
      const width = Number(raw.size?.width);
      const height = Number(raw.size?.height);
      if (width >= MIN_SIZE.width && height >= MIN_SIZE.height) this.lastSize = { width: Math.min(width, MAX_NEW_SIZE.width), height: Math.min(height, MAX_NEW_SIZE.height) };
    } catch {
      // Nothing kept yet.
    }
  }

  private saveState() {
    try {
      fs.mkdirSync(this.options.dataDir(), { recursive: true });
      fs.writeFileSync(this.stateFile(), JSON.stringify({ hidden: this.hidden, closed: [...this.closed], order: this.order, slots: [...this.slots].map(([id, slot]) => ({ id, ...slot })), size: this.lastSize }));
    } catch {
      // It still holds for this run of the app.
    }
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

  /** Hides every note, or shows every note: the ones closed one by one come back too. */
  private setHidden(hidden: boolean) {
    this.hidden = hidden;
    if (!hidden) this.closed.clear();
    this.saveState();
    this.showOrHide();
    this.options.desktopChanged(this.desktop());
  }

  /** A note is not on screen: all are hidden, or this one was closed. */
  private away(id: string) {
    return this.hidden || this.closed.has(id);
  }

  private anyShowing() {
    for (const id of this.windows.keys()) if (!this.away(id)) return true;
    return false;
  }

  /**
   * The close button of a note: it stays a desktop note and only leaves the screen, until
   * it is shown again. One that was never written in is thrown away instead.
   * Returns whether the note changed.
   */
  private async hideOne(id: string) {
    if (await this.discardIfEmpty(id)) return true;
    const win = this.windows.get(id);
    if (!win || win.isDestroyed() || this.closed.has(id)) return false;
    if (this.menu?.id === id) this.closeMenu();
    this.closed.add(id);
    this.saveState();
    win.hide();
    this.options.desktopChanged(this.desktop());
    return false;
  }

  /** Shows one note again. With all of them hidden, the others stay away. */
  private showOne(id: string) {
    if (!this.windows.has(id)) return;
    if (this.hidden) {
      this.hidden = false;
      for (const other of this.windows.keys()) this.closed.add(other);
    }
    this.closed.delete(id);
    this.saveState();
    this.showOrHide();
    this.options.desktopChanged(this.desktop());
  }

  private showOrHide() {
    // From the back to the front, so the notes lie over each other as they did.
    for (const id of this.stack()) {
      const win = this.windows.get(id);
      if (!win || win.isDestroyed()) continue;
      if (this.locked || this.away(id)) {
        if (win.isVisible()) win.hide();
      } else {
        // Shown again, a note comes back on top of the other windows, where it can be seen.
        if (!win.isVisible()) win.showInactive();
        bringUp(win);
        win.setContentProtection(this.options.hideFromCapture());
      }
    }
  }

  private fromMenu(event: IpcMainInvokeEvent) {
    return Boolean(this.menu && !this.menu.win.isDestroyed() && this.menu.win.webContents.id === event.sender.id);
  }

  /** Opens the menu of a note under its button. `right` and `top` are where the button ends, inside the note. */
  private openMenu(id: string, right: number, top: number) {
    const note = this.windows.get(id);
    if (!note || note.isDestroyed() || this.locked) return;
    // The button pressed again while its menu is open: the press already closed it.
    if (this.menu?.id === id || (this.menuClosed.id === id && Date.now() - this.menuClosed.at < 300)) return this.closeMenu();
    this.closeMenu();
    const from = note.getBounds();
    const win = this.createWindow({
      ...fitMenu({ x: from.x + right - MENU_WIDTH, y: from.y + top + 4, width: MENU_WIDTH, height: 360 }),
      show: false,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: "#ffffff"
    }, `/note-menu?id=${encodeURIComponent(id)}`);
    win.setAlwaysOnTop(true, "screen-saver");
    this.menu = { id, win, below: from.y + top + 4, above: from.y - 4 };
    win.on("blur", () => {
      if (this.menu?.win === win) this.closeMenu();
    });
    win.on("closed", () => {
      if (this.menu?.win === win) this.menu = null;
    });
  }

  /** The menu says how tall it is once it is drawn; it is shown then, at that size. */
  private sizeMenu(height: number) {
    const win = this.menu?.win;
    if (!win || win.isDestroyed() || height < 40) return;
    const at = win.getBounds();
    const area = screen.getDisplayMatching(at).workArea;
    const tall = Math.min(Math.ceil(height), area.height);
    const { below, above } = this.menu!;
    // No room under the note: the menu opens above it instead of covering it.
    const y = below + tall > area.y + area.height && above - tall >= area.y ? above - tall : below;
    win.setBounds(fitMenu({ x: at.x, y, width: MENU_WIDTH, height: tall }));
    if (!win.isVisible()) {
      win.show();
      win.focus();
      win.setContentProtection(this.options.hideFromCapture());
    }
  }

  private closeMenu() {
    const menu = this.menu;
    if (!menu) return;
    this.menu = null;
    this.menuClosed = { id: menu.id, at: Date.now() };
    if (!menu.win.isDestroyed()) menu.win.destroy();
  }

  /** Where a new desktop note goes: beside the note it came from, or near the pointer, stepping so notes don't stack exactly. */
  private placement(near?: Rectangle): Rectangle {
    const anchor = near ? { x: near.x + 28, y: near.y + 28 } : (() => {
      const cursor = screen.getCursorScreenPoint();
      const step = (this.windows.size % 6) * 28;
      return { x: cursor.x - this.lastSize.width / 2 + step, y: cursor.y - 20 + step };
    })();
    return fitToScreen({ ...this.lastSize, ...anchor });
  }

  private open(note: Note, focus: boolean) {
    const existing = this.windows.get(note.id);
    if (focus) this.used(note.id);
    if (existing && !existing.isDestroyed()) {
      if (focus && !this.locked) {
        this.showOne(note.id);
        existing.show();
        existing.focus();
      }
      return;
    }
    // A note stuck on the desktop just now is meant to be seen, even with the others hidden.
    if (focus) {
      if (this.hidden) {
        this.hidden = false;
        for (const other of this.windows.keys()) this.closed.add(other);
      }
      this.closed.delete(note.id);
      this.saveState();
    }
    // A saved place can be on a screen that is no longer connected.
    const bounds = fitToScreen(note.hasBounds ? { x: note.x, y: note.y, width: note.width, height: note.height } : this.placement());
    const win = this.createWindow({
      ...bounds,
      minWidth: MIN_SIZE.width,
      minHeight: MIN_SIZE.height,
      show: false,
      frame: false,
      // Without the system's frame there is no heavy shadow round the note; the page draws a thin edge.
      thickFrame: false,
      resizable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: note.onTop,
      backgroundColor: paperColor(note.color)
    }, `/note?id=${encodeURIComponent(note.id)}${focus ? "&focus=1" : ""}`);
    this.windows.set(note.id, win);
    if (note.onTop) win.setAlwaysOnTop(true, TOP_LEVEL);
    if (note.collapsed) this.roll(note.id, win, true);
    this.options.desktopChanged(this.desktop());
    win.once("ready-to-show", () => {
      if (win.isDestroyed() || this.locked || this.away(note.id)) return;
      if (focus) {
        win.show();
        win.focus();
      } else {
        win.showInactive();
        this.restackSoon();
      }
      // Display affinity only sticks once the window is on screen.
      win.setContentProtection(this.options.hideFromCapture());
    });
    const saveBounds = () => {
      const pending = this.boundsTimers.get(note.id);
      if (pending) clearTimeout(pending);
      this.boundsTimers.set(note.id, setTimeout(() => {
        this.boundsTimers.delete(note.id);
        if (!win.isDestroyed()) void this.backend({ type: "note.update", payload: { id: note.id, bounds: this.boundsOf(note.id, win) } });
      }, 400));
    };
    win.on("moved", saveBounds);
    win.on("resized", () => {
      saveBounds();
      // The size a note was given by hand is the size the next new note starts with.
      if (win.isDestroyed()) return;
      const size = this.boundsOf(note.id, win);
      this.lastSize = { width: Math.min(size.width, MAX_NEW_SIZE.width), height: Math.min(size.height, MAX_NEW_SIZE.height) };
      this.saveState();
    });
    win.on("blur", () => this.dragEnd(note.id));
    // The note that is clicked comes in front of the other notes.
    win.on("focus", () => {
      if (win.isDestroyed()) return;
      win.moveTop();
      this.used(note.id);
    });
    // Closed by the system (Alt+F4): the same as the note's own close button.
    win.on("close", (event) => {
      if (this.quitting || this.options.isQuitting() || this.windows.get(note.id) !== win) return;
      event.preventDefault();
      void this.hideOne(note.id).then(() => this.options.notifyMain({ id: note.id }));
    });
    win.on("closed", () => {
      this.dragEnd(note.id);
      // Gone without our doing: the note is no longer on the desktop.
      if (this.windows.get(note.id) !== win) return;
      this.windows.delete(note.id);
      this.rolled.delete(note.id);
      this.options.desktopChanged(this.desktop());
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
  if (typeof patch?.title === "string") out.title = patch.title;
  if (typeof patch?.collapsed === "boolean") out.collapsed = patch.collapsed;
  if (Array.isArray(patch?.labels)) out.labels = patch.labels.map(String);
  return out;
}

function isEmpty(content: string) {
  return content.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() === "";
}

/**
 * Brings a window in front of the others without giving it the keyboard. Windows only lets
 * the program in use reorder plain windows, so a note that is not kept on top is put on top
 * for an instant and let go again: it stays in front, and other windows can cover it later.
 */
function bringUp(win: BrowserWindow) {
  if (win.isAlwaysOnTop()) return win.moveTop();
  win.setAlwaysOnTop(true, TOP_LEVEL);
  win.setAlwaysOnTop(false);
}

/** Keeps the menu on the screen it opens on; it has no smallest size of its own. */
function fitMenu(bounds: Rectangle): Rectangle {
  const area = screen.getDisplayMatching(bounds).workArea;
  const height = Math.min(bounds.height, area.height);
  return {
    width: bounds.width,
    height,
    x: Math.round(Math.min(Math.max(bounds.x, area.x), area.x + area.width - bounds.width)),
    y: Math.round(Math.min(Math.max(bounds.y, area.y), area.y + area.height - height))
  };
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
