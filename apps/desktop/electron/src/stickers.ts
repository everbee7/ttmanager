import { BrowserWindow, Menu, clipboard, dialog, ipcMain, screen, app, type IpcMainEvent, type IpcMainInvokeEvent, type NativeImage, type Rectangle } from "electron";
import fs from "node:fs/promises";
import path from "node:path";

type Sticker = { win: BrowserWindow; image: NativeImage; base: { width: number; height: number }; zoom: number; opacity: number; grab: { x: number; y: number } | null };

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;

/**
 * Screenshots pinned on screen as small always-on-top windows.
 * Drag to move, scroll to zoom, Ctrl+scroll for opacity, double-click or Esc to close.
 */
export class Stickers {
  private items = new Map<number, Sticker>();

  constructor(private createWindow: (options: Electron.BrowserWindowConstructorOptions, route: string) => BrowserWindow, private hideFromCapture: () => boolean) {
    ipcMain.handle("sticker:get", (event) => {
      const item = this.of(event);
      if (!item) return null;
      const size = item.image.getSize();
      return { dataUrl: item.image.toDataURL(), width: size.width, height: size.height };
    });
    ipcMain.on("sticker:drag", (event, phase: "start" | "move" | "end") => this.drag(event, phase));
    ipcMain.on("sticker:zoom", (event, steps: number) => {
      const item = this.of(event);
      if (item) this.setZoom(item, item.zoom * Math.pow(1.1, clampSteps(steps)));
    });
    ipcMain.on("sticker:opacity", (event, steps: number) => {
      const item = this.of(event);
      if (item) this.setOpacity(item, item.opacity + clampSteps(steps) * 0.1);
    });
    ipcMain.on("sticker:close", (event) => this.of(event)?.win.close());
    ipcMain.on("sticker:menu", (event) => {
      const item = this.of(event);
      if (item) this.menu(item);
    });
  }

  /** Pins a picture exactly where it was captured. */
  create(image: NativeImage, bounds: Rectangle) {
    const win = this.createWindow({
      ...bounds,
      show: false,
      frame: false,
      thickFrame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      backgroundColor: "#11131e"
    }, "/sticker");
    const item: Sticker = { win, image, base: { width: bounds.width, height: bounds.height }, zoom: 1, opacity: 1, grab: null };
    const id = win.webContents.id;
    this.items.set(id, item);
    win.setAlwaysOnTop(true, "floating");
    win.once("ready-to-show", () => {
      if (win.isDestroyed()) return;
      win.setBounds(bounds);
      win.show();
      // Display affinity only sticks once the window is on screen.
      win.setContentProtection(this.hideFromCapture());
    });
    win.on("closed", () => this.items.delete(id));
  }

  count() {
    return this.items.size;
  }

  applyCaptureProtection() {
    for (const item of this.items.values()) if (!item.win.isDestroyed()) item.win.setContentProtection(this.hideFromCapture());
  }

  closeAll() {
    for (const item of [...this.items.values()]) if (!item.win.isDestroyed()) item.win.destroy();
    this.items.clear();
  }

  private of(event: IpcMainEvent | IpcMainInvokeEvent) {
    const item = this.items.get(event.sender.id);
    return item && !item.win.isDestroyed() ? item : null;
  }

  private drag(event: IpcMainEvent, phase: "start" | "move" | "end") {
    const item = this.of(event);
    if (!item) return;
    const cursor = screen.getCursorScreenPoint();
    if (phase === "start") {
      const [x, y] = item.win.getPosition();
      item.grab = { x: cursor.x - x, y: cursor.y - y };
    } else if (phase === "move" && item.grab) {
      const bounds = item.win.getBounds();
      // Set the size too: moving between screens with different scaling must not resize the picture.
      item.win.setBounds({ x: cursor.x - item.grab.x, y: cursor.y - item.grab.y, width: bounds.width, height: bounds.height });
    } else {
      item.grab = null;
    }
  }

  private setZoom(item: Sticker, zoom: number) {
    item.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    const bounds = item.win.getBounds();
    const width = Math.max(16, Math.round(item.base.width * item.zoom));
    const height = Math.max(16, Math.round(item.base.height * item.zoom));
    // Grow and shrink around the centre.
    item.win.setBounds({ x: Math.round(bounds.x + (bounds.width - width) / 2), y: Math.round(bounds.y + (bounds.height - height) / 2), width, height });
  }

  private setOpacity(item: Sticker, opacity: number) {
    item.opacity = Math.min(1, Math.max(0.2, Math.round(opacity * 10) / 10));
    item.win.setOpacity(item.opacity);
  }

  private menu(item: Sticker) {
    Menu.buildFromTemplate([
      { label: "Copy", click: () => clipboard.writeImage(item.image) },
      { label: "Save as…", click: () => void this.save(item) },
      { type: "separator" },
      { label: "Actual size", enabled: item.zoom !== 1, click: () => this.setZoom(item, 1) },
      { label: "Opacity", submenu: [100, 80, 60, 40].map((percent) => ({ label: `${percent}%`, type: "radio" as const, checked: Math.round(item.opacity * 100) === percent, click: () => this.setOpacity(item, percent / 100) })) },
      { type: "separator" },
      { label: "Close", click: () => item.win.close() },
      { label: "Close all", enabled: this.items.size > 1, click: () => this.closeAll() }
    ]).popup({ window: item.win });
  }

  private async save(item: Sticker) {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    const result = await dialog.showSaveDialog(item.win, {
      defaultPath: path.join(app.getPath("pictures"), `Screenshot ${stamp}.png`),
      filters: [{ name: "PNG image", extensions: ["png"] }]
    });
    if (result.canceled || !result.filePath) return;
    try {
      await fs.writeFile(result.filePath, item.image.toPNG());
    } catch (error) {
      dialog.showErrorBox("Couldn't save the screenshot", error instanceof Error ? error.message : String(error));
    }
  }
}

function clampSteps(value: number) {
  const steps = Number(value);
  return Number.isFinite(steps) ? Math.min(5, Math.max(-5, steps)) : 0;
}
