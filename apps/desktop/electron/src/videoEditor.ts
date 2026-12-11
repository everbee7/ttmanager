import { BrowserWindow, dialog, ipcMain, shell, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import fs from "node:fs";
import path from "node:path";

export type VideoFile = { path: string; name: string; size: number; modifiedAtMs: number };
type Output = { temp: string; source: string; fd: number; bytes: number; failed: Error | null; writing: Promise<void> };
type Deps = {
  isMain: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean;
  mainWindow: () => BrowserWindow | null;
  /** Where recordings go; an edited video lands there when it cannot be put next to its original. */
  recordingsFolder: () => string;
  /** A new video exists: the list of recordings shows it. */
  saved: (file: string) => void;
};

const VIDEO_EXT = new Set([".mp4", ".m4v", ".mov"]);
const MAX_READ = 16 * 1024 * 1024;
const MAX_CHUNK = 64 * 1024 * 1024;
const MAX_FILE = 64 * 1024 * 1024 * 1024;

/**
 * The file side of the video editor. The editor's page reads the video in
 * pieces and hands back the edited one in pieces; this class owns the files.
 * The original is only ever read: the edited video is a new file next to it.
 */
export class VideoEditor {
  /** Videos the user opened; only these may be read. */
  private opened = new Set<string>();
  private readers = new Map<string, Promise<fs.promises.FileHandle>>();
  private output: Output | null = null;

  constructor(private deps: Deps) {
    const guard = <T>(fallback: T, run: (event: IpcMainInvokeEvent, ...args: any[]) => T | Promise<T>) => (event: IpcMainInvokeEvent, ...args: any[]) => (this.deps.isMain(event) ? run(event, ...args) : fallback);
    ipcMain.handle("ved:choose", guard<VideoFile | null>(null, () => this.choose()));
    ipcMain.handle("ved:open", guard<VideoFile | null>(null, (_event, file: unknown) => this.open(file)));
    ipcMain.handle("ved:read", guard<Uint8Array | null>(null, (_event, file: unknown, offset: unknown, length: unknown) => this.read(file, Number(offset), Number(length))));
    ipcMain.handle("ved:close", guard<void>(undefined, (_event, file: unknown) => this.release(file)));
    ipcMain.handle("ved:begin", guard<string | null>("Not allowed", (_event, file: unknown) => this.begin(file)));
    ipcMain.on("ved:chunk", (event, chunk: Uint8Array, position: number) => { if (this.deps.isMain(event)) this.write(chunk, Number(position)); });
    ipcMain.handle("ved:finish", guard<VideoFile | string>("Not allowed", () => this.finish()));
    ipcMain.handle("ved:cancel", guard<void>(undefined, () => this.cancel()));
    ipcMain.handle("ved:reveal", guard<void>(undefined, (_event, file: unknown) => { if (typeof file === "string" && this.opened.has(file)) shell.showItemInFolder(file); }));
  }

  /** Called when the app quits: a half-written video is of no use to anyone. */
  async shutdown() {
    await this.cancel();
    for (const reader of this.readers.values()) await reader.then((handle) => handle.close()).catch(() => undefined);
    this.readers.clear();
  }

  private async choose() {
    const parent = this.deps.mainWindow();
    const options: Electron.OpenDialogOptions = { title: "Open a video", defaultPath: this.deps.recordingsFolder(), filters: [{ name: "Videos", extensions: ["mp4", "m4v", "mov"] }], properties: ["openFile"] };
    const choice = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    if (choice.canceled || !choice.filePaths[0]) return null;
    return this.describe(choice.filePaths[0]);
  }

  /** A recording from the app's list, a video opened before, or one dropped onto the editor. */
  private async open(file: unknown) {
    if (typeof file !== "string" || !path.isAbsolute(file) || !VIDEO_EXT.has(path.extname(file).toLowerCase())) return null;
    return this.describe(path.normalize(file));
  }

  private async describe(file: string): Promise<VideoFile | null> {
    const stat = await fs.promises.stat(file).catch(() => null);
    if (!stat?.isFile()) return null;
    this.opened.add(file);
    return { path: file, name: path.basename(file), size: stat.size, modifiedAtMs: stat.mtimeMs };
  }

  private async read(file: unknown, offset: number, length: number) {
    if (typeof file !== "string" || !this.opened.has(file)) return null;
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length <= 0 || length > MAX_READ) return null;
    let reader = this.readers.get(file);
    if (!reader) {
      reader = fs.promises.open(file, "r");
      this.readers.set(file, reader);
      reader.catch(() => this.readers.delete(file));
    }
    const handle = await reader;
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    return new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead);
  }

  private async release(file: unknown) {
    if (typeof file !== "string") return;
    const reader = this.readers.get(file);
    this.readers.delete(file);
    await reader?.then((handle) => handle.close()).catch(() => undefined);
  }

  /** Starts the edited copy of a video. Resolves with an error text when it cannot be started. */
  private async begin(file: unknown) {
    if (typeof file !== "string" || !this.opened.has(file)) return "That video isn't open";
    if (this.output) await this.cancel();
    const stamp = Date.now().toString(36);
    // Next to the original; when that folder cannot be written to, with the recordings.
    for (const folder of [path.dirname(file), this.deps.recordingsFolder()]) {
      try {
        fs.mkdirSync(folder, { recursive: true });
        const temp = path.join(folder, `Edited ${stamp}.part`);
        this.output = { temp, source: file, fd: fs.openSync(temp, "w"), bytes: 0, failed: null, writing: Promise.resolve() };
        this.throttle(false);
        return null;
      } catch {
        // Try the next place.
      }
    }
    return "Couldn't create the edited video";
  }

  private write(chunk: Uint8Array, position: number) {
    const output = this.output;
    if (!output || !chunk || !chunk.byteLength || chunk.byteLength > MAX_CHUNK) return;
    if (!Number.isSafeInteger(position) || position < 0 || position > MAX_FILE) return;
    output.bytes = Math.max(output.bytes, position + chunk.byteLength);
    const data = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    output.writing = output.writing.then(() => new Promise<void>((resolve) => {
      if (output.failed) return resolve();
      fs.write(output.fd, data, 0, data.length, position, (error) => {
        if (error) output.failed = error;
        resolve();
      });
    }));
  }

  /** The edited video is complete: give it its name. Returns the file, or an error text. */
  private async finish(): Promise<VideoFile | string> {
    const output = this.output;
    this.output = null;
    this.throttle(true);
    if (!output) return "Nothing was saved";
    await closeOutput(output);
    if (output.failed || !output.bytes) {
      await removeFile(output.temp);
      return output.failed ? `Couldn't save the video: ${output.failed.message}` : "Nothing was saved";
    }
    const folder = path.dirname(output.temp);
    const base = path.basename(output.source, path.extname(output.source)).replace(/ \(edited(?: \d+)?\)$/, "");
    let target = path.join(folder, `${base} (edited).mp4`);
    for (let n = 2; fs.existsSync(target) && n < 1000; n++) target = path.join(folder, `${base} (edited ${n}).mp4`);
    try {
      await renameWithRetry(output.temp, target);
    } catch (error) {
      await removeFile(output.temp);
      return `Couldn't save the video: ${(error as Error).message}`;
    }
    this.deps.saved(target);
    return (await this.describe(target)) ?? "Couldn't save the video";
  }

  /** A window in the background works slowly; while a video is being saved it must not. */
  private throttle(allowed: boolean) {
    const win = this.deps.mainWindow();
    if (win) win.webContents.setBackgroundThrottling(allowed);
  }

  private async cancel() {
    const output = this.output;
    this.output = null;
    this.throttle(true);
    if (!output) return;
    await closeOutput(output);
    await removeFile(output.temp);
  }
}

async function closeOutput(output: Output) {
  await output.writing;
  await new Promise<void>((resolve) => fs.close(output.fd, () => resolve()));
}

/** A virus scanner can hold a new file for a moment, so it is tried a few times. */
function removeFile(file: string) {
  return fs.promises.rm(file, { force: true, maxRetries: 20, retryDelay: 150 }).catch(() => undefined);
}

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
