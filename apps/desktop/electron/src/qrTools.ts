import { app, clipboard, dialog, ipcMain, nativeImage, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import fs from "node:fs/promises";
import path from "node:path";

const MAX_BYTES = 20 * 1024 * 1024;

/** Copies and saves the QR codes made on the QR page, and starts the scan of the screen. */
export class QrTools {
  private folder = "";

  constructor(deps: { isMain: (event: IpcMainInvokeEvent) => boolean; window: () => BrowserWindow | null; scan: () => void }) {
    const guard = (event: IpcMainInvokeEvent) => { if (!deps.isMain(event)) throw new Error("Not allowed"); };
    ipcMain.handle("qr:scan", (event) => { guard(event); deps.scan(); });
    ipcMain.handle("qr:copy", (event, png: Uint8Array) => {
      guard(event);
      const image = nativeImage.createFromBuffer(Buffer.from(png));
      if (image.isEmpty()) throw new Error("Couldn't copy the picture");
      clipboard.writeImage(image);
    });
    /** Resolves with the name of the file, or null when the user thought better of it. */
    ipcMain.handle("qr:save", async (event, kind: unknown, data: Uint8Array) => {
      guard(event);
      const type = kind === "svg" ? "svg" : "png";
      if (!data?.byteLength || data.byteLength > MAX_BYTES) throw new Error("Couldn't save the picture");
      const options = { title: "Save QR code", defaultPath: path.join(this.folder || app.getPath("pictures"), `QR code.${type}`), filters: [{ name: type === "svg" ? "SVG picture" : "PNG picture", extensions: [type] }] };
      const window = deps.window();
      const { canceled, filePath } = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
      if (canceled || !filePath) return null;
      await fs.writeFile(filePath, Buffer.from(data));
      this.folder = path.dirname(filePath);
      return path.basename(filePath);
    });
  }
}
