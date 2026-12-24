import { BrowserWindow, clipboard, ipcMain, screen, type IpcMainEvent, type IpcMainInvokeEvent, type NativeImage } from "electron";
import crypto from "node:crypto";

type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
type Backend = <T>(request: { type: string; payload?: unknown }, timeoutMs?: number) => Promise<ApiResponse<T>>;
type Entry = { id: string; kind: "text" | "image"; text: string; preview: string; width: number; height: number; at: number; key: string };

const MAX_ENTRIES = 60;
const MAX_IMAGES = 12;
const MAX_TEXT = 200_000;
const POLL_MS = 700;
const POPUP = { width: 380, height: 460 };

/**
 * Remembers what was copied recently, in memory only: nothing is written to
 * disk and the list is gone when the app quits. A popup lists the entries and
 * pastes the chosen one into the window that had focus.
 */
export class ClipboardHistory {
  private entries: Entry[] = [];
  private images = new Map<string, NativeImage>();
  private lastSequence: number | null = null;
  private timer: NodeJS.Timeout | null = null;
  private polling = false;
  private popup: BrowserWindow | null = null;
  private targetHandle = "";
  /** What was copied last that is nobody's business: a one-time code. */
  private unlisted = "";

  constructor(
    private backend: Backend,
    private createWindow: (options: Electron.BrowserWindowConstructorOptions, route: string) => BrowserWindow,
    private options: { enabled: () => boolean; hideFromCapture: () => boolean }
  ) {
    ipcMain.handle("clips:list", (event) => (this.isPopup(event) ? this.entries.map(({ key: _key, ...entry }) => entry) : []));
    ipcMain.handle("clips:choose", (event, id: string) => (this.isPopup(event) ? this.choose(String(id)) : undefined));
    ipcMain.on("clips:remove", (event, id: string) => {
      if (!this.isPopup(event)) return;
      this.entries = this.entries.filter((entry) => entry.id !== id);
      this.images.delete(id);
    });
    ipcMain.on("clips:clear", (event) => {
      if (this.isPopup(event)) this.clear();
    });
    ipcMain.on("clips:close", (event) => {
      if (this.isPopup(event)) this.popup?.hide();
    });
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.poll(), POLL_MS);
  }

  /** This text is about to be copied and stays out of the list. */
  leaveOut(text: string) {
    this.unlisted = text;
  }

  /** Called when settings change; switching the history off forgets everything. */
  refresh() {
    if (this.options.enabled()) return;
    this.clear();
    this.lastSequence = null;
    if (this.popup && !this.popup.isDestroyed()) this.popup.hide();
  }

  clear() {
    this.entries = [];
    this.images.clear();
  }

  applyCaptureProtection() {
    if (this.popup && !this.popup.isDestroyed() && this.popup.isVisible()) this.popup.setContentProtection(this.options.hideFromCapture());
  }

  dispose() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.clear();
    if (this.popup && !this.popup.isDestroyed()) this.popup.destroy();
  }

  /** Opens the list next to the cursor, or closes it when it is already open. */
  async toggle() {
    if (this.popup && !this.popup.isDestroyed() && this.popup.isVisible()) {
      this.popup.hide();
      return;
    }
    // Remember where to paste before the popup takes focus.
    const target = await this.backend<{ handle: string }>({ type: "window.info" }, 1500);
    this.targetHandle = target.ok ? target.data.handle : "";
    const popup = this.ensurePopup();
    const cursor = screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint(cursor).workArea;
    popup.setBounds({
      x: Math.min(Math.max(cursor.x - 24, area.x + 8), area.x + area.width - POPUP.width - 8),
      y: Math.min(Math.max(cursor.y - 24, area.y + 8), area.y + area.height - POPUP.height - 8),
      ...POPUP
    });
    popup.webContents.send("clips:open");
    popup.show();
    popup.focus();
    popup.setContentProtection(this.options.hideFromCapture());
  }

  private async choose(id: string) {
    const entry = this.entries.find((item) => item.id === id);
    if (!entry) return;
    const image = this.images.get(id);
    if (entry.kind === "image" && image) clipboard.writeImage(image);
    else clipboard.writeText(entry.text);
    this.touch(entry);
    // Hiding the popup gives focus back to the window underneath.
    this.popup?.hide();
    if (this.targetHandle) await this.backend({ type: "window.paste", payload: { handle: this.targetHandle } }, 3000);
  }

  private async poll() {
    if (this.polling || !this.options.enabled()) return;
    this.polling = true;
    try {
      const result = await this.backend<{ sequence: number }>({ type: "window.clipboardSeq" }, 1500);
      if (!result.ok || result.data.sequence === this.lastSequence) return;
      const first = this.lastSequence === null;
      this.lastSequence = result.data.sequence;
      // Start with an empty list: what was copied before the app ran isn't ours to keep.
      if (!first) this.capture();
    } finally {
      this.polling = false;
    }
  }

  private capture() {
    const text = clipboard.readText();
    if (text.trim()) {
      if (text.length > MAX_TEXT || text === this.unlisted) return;
      return this.add({ kind: "text", text, key: `t:${text}`, preview: "", width: 0, height: 0 });
    }
    if (!clipboard.availableFormats().some((format) => format.startsWith("image/"))) return;
    const image = clipboard.readImage();
    if (image.isEmpty()) return;
    const size = image.getSize();
    const key = `i:${size.width}x${size.height}:${crypto.createHash("sha1").update(image.toBitmap()).digest("hex")}`;
    const thumb = size.width > 336 ? image.resize({ width: 336, quality: "good" }) : image;
    this.add({ kind: "image", text: "", key, preview: `data:image/jpeg;base64,${thumb.toJPEG(82).toString("base64")}`, width: size.width, height: size.height }, image);
  }

  private add(entry: Omit<Entry, "id" | "at">, image?: NativeImage) {
    const existing = this.entries.find((item) => item.key === entry.key);
    if (existing) return this.touch(existing);
    const id = crypto.randomUUID();
    this.entries.unshift({ ...entry, id, at: Date.now() });
    if (image) this.images.set(id, image);
    // Pictures are large, so far fewer of them are kept.
    const pictures = this.entries.filter((item) => item.kind === "image");
    for (const extra of pictures.slice(MAX_IMAGES)) this.drop(extra.id);
    for (const extra of this.entries.slice(MAX_ENTRIES)) this.drop(extra.id);
    this.notify();
  }

  private touch(entry: Entry) {
    entry.at = Date.now();
    this.entries = [entry, ...this.entries.filter((item) => item !== entry)];
    this.notify();
  }

  private drop(id: string) {
    this.entries = this.entries.filter((item) => item.id !== id);
    this.images.delete(id);
  }

  private notify() {
    if (this.popup && !this.popup.isDestroyed() && this.popup.isVisible()) this.popup.webContents.send("clips:changed");
  }

  private isPopup(event: IpcMainEvent | IpcMainInvokeEvent) {
    return Boolean(this.popup && !this.popup.isDestroyed() && this.popup.webContents.id === event.sender.id);
  }

  private ensurePopup() {
    if (this.popup && !this.popup.isDestroyed()) return this.popup;
    const popup = this.createWindow({
      ...POPUP,
      show: false,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: "#11131e"
    }, "/clips");
    popup.setAlwaysOnTop(true, "pop-up-menu");
    popup.on("blur", () => {
      if (!popup.isDestroyed()) popup.hide();
    });
    popup.on("closed", () => {
      if (this.popup === popup) this.popup = null;
    });
    this.popup = popup;
    return popup;
  }
}
