/**
 * Updates over the local network. One computer serves the built files; every copy of the
 * app asks it now and then whether there is a newer version, fetches it, checks it and
 * installs it. Any copy of the app can be that server. On the computer the builds are made
 * on, the folder with them is read directly when no server answers.
 */
import { app, dialog, ipcMain, type BrowserWindow } from "electron";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { compareVersions, isUpdateFileName, readSignedManifest, type UpdateFile, type UpdateManifest } from "./updateManifest";

/** The computer the builds are made on. */
export const DEFAULT_UPDATE_SERVER = "http://192.168.129.54:47615";
const PORT = 47615;
const CHECK_EVERY_MS = 30 * 60_000;
const FIRST_CHECK_MS = 30_000;
const ANSWER_WITHIN_MS = 8_000;
/** No update file is anywhere near this big; a server that sends more is not believed. */
const LARGEST_FILE = 1024 * 1024 * 1024;

type Kind = "installed" | "portable" | "dev";
type State = "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "offline" | "error";
export type UpdateStatus = {
  version: string;
  kind: Kind;
  server: string;
  defaultServer: string;
  auto: boolean;
  state: State;
  /** The version the server has, when it answered. */
  latest: string | null;
  /** 0 to 1 while downloading. */
  progress: number;
  message: string;
  checkedAtMs: number | null;
  /** What was found came from a folder on this computer, not from the server. */
  local: boolean;
  serving: { on: boolean; running: boolean; folder: string; port: number; addresses: string[]; version: string | null; error: string };
};
type Saved = { server: string; auto: boolean; serve: boolean; folder: string };
type IpcEvent = Electron.IpcMainInvokeEvent;
type Deps = {
  dataDir: () => string;
  publicKey: () => string;
  isMain: (event: IpcEvent) => boolean;
  mainWindow: () => BrowserWindow | null;
  notify: (status: UpdateStatus) => void;
  quit: () => void;
  log: (message: string) => void;
};

export class Updater {
  private saved: Saved = { server: DEFAULT_UPDATE_SERVER, auto: true, serve: false, folder: "" };
  private state: State = "idle";
  private latest: string | null = null;
  private progress = 0;
  private message = "";
  private checkedAtMs: number | null = null;
  private manifest: UpdateManifest | null = null;
  /** The folder `manifest` was read from, or null when the server sent it. */
  private source: string | null = null;
  /** The downloaded, checked file of `manifest`. */
  private ready: string | null = null;
  private busy: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private server: http.Server | null = null;
  private serveError = "";

  constructor(private deps: Deps) {
    this.load();
    const fromApp = <A extends unknown[], R>(handler: (...args: A) => R) => (event: IpcEvent, ...args: A) => {
      if (!deps.isMain(event)) throw new Error("not allowed");
      return handler(...args);
    };
    ipcMain.handle("updates:status", fromApp(() => this.status()));
    ipcMain.handle("updates:check", fromApp(async () => {
      await this.check(false);
      return this.status();
    }));
    ipcMain.handle("updates:download", fromApp(async () => {
      await this.check(true);
      return this.status();
    }));
    ipcMain.handle("updates:install", fromApp(() => this.install()));
    ipcMain.handle("updates:set", fromApp(async (patch: Partial<Saved>) => {
      await this.set(patch);
      return this.status();
    }));
    ipcMain.handle("updates:chooseFolder", fromApp(async () => {
      const parent = deps.mainWindow();
      const options: Electron.OpenDialogOptions = { properties: ["openDirectory"], defaultPath: this.saved.folder || undefined };
      const choice = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
      if (!choice.canceled && choice.filePaths[0]) await this.set({ folder: choice.filePaths[0] });
      return this.status();
    }));
  }

  /** Called once the app is up: serves if asked to, and looks for an update now and then. */
  start() {
    this.findFolder();
    if (this.saved.serve) this.listen();
    if (this.kind() === "dev") return;
    this.timer = setTimeout(() => {
      void this.check(this.saved.auto);
      this.timer = setInterval(() => void this.check(this.saved.auto), CHECK_EVERY_MS);
    }, FIRST_CHECK_MS);
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.server?.close();
    this.server = null;
  }

  /** The version that is downloaded and waiting to be installed, or null. */
  waiting() {
    return this.state === "ready" ? this.latest : null;
  }

  status(): UpdateStatus {
    return {
      version: app.getVersion(),
      kind: this.kind(),
      server: this.saved.server,
      defaultServer: DEFAULT_UPDATE_SERVER,
      auto: this.saved.auto,
      state: this.state,
      latest: this.latest,
      progress: this.progress,
      message: this.message,
      checkedAtMs: this.checkedAtMs,
      local: this.source !== null,
      serving: { on: this.saved.serve, running: Boolean(this.server?.listening), folder: this.saved.folder, port: port(), addresses: addresses(), version: this.servedVersion(), error: this.serveError }
    };
  }

  /** Asks the server what it has. With `fetch`, a newer version is downloaded and checked too. */
  check(fetchIt: boolean): Promise<void> {
    if (this.busy) return this.busy;
    const run = this.run(fetchIt).finally(() => {
      this.busy = null;
    });
    this.busy = run;
    return run;
  }

  /** Starts the downloaded version and quits this one. Resolves with what went wrong, or null. */
  install(): string | null {
    const file = this.ready;
    const kind = this.kind();
    if (!file || this.state !== "ready" || !fs.existsSync(file)) return "Nothing to install yet";
    if (kind === "dev") return "This copy was not installed";
    try {
      if (kind === "portable") {
        // The new exe goes next to the one that was started; when that folder can't be written, it runs from where it is.
        const folder = process.env.PORTABLE_EXECUTABLE_DIR ?? "";
        let start = file;
        try {
          const beside = path.join(folder, path.basename(file));
          if (folder && path.resolve(beside) !== path.resolve(file)) {
            fs.copyFileSync(file, beside);
            start = beside;
          }
        } catch (error) {
          this.deps.log(`update-copy ${String(error)}`);
        }
        spawn(start, [], { detached: true, stdio: "ignore" }).unref();
      } else {
        // The installer replaces the app where it is and starts it again.
        spawn(file, ["/S", "--updated", "--force-run"], { detached: true, stdio: "ignore" }).unref();
      }
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    setTimeout(() => this.deps.quit(), 400);
    return null;
  }

  private async set(patch: Partial<Saved>) {
    const before = this.saved;
    const next: Saved = { ...before };
    if (typeof patch?.server === "string") next.server = cleanServer(patch.server) ?? before.server;
    if (typeof patch?.auto === "boolean") next.auto = patch.auto;
    if (typeof patch?.serve === "boolean") next.serve = patch.serve;
    if (typeof patch?.folder === "string") next.folder = patch.folder.slice(0, 500);
    this.saved = next;
    this.save();
    this.findFolder();
    if (next.serve && !this.server) this.listen();
    else if (!next.serve && this.server) {
      this.server.close();
      this.server = null;
      this.serveError = "";
    }
    if (next.server !== before.server) {
      // Another server: what was found on the old one no longer counts.
      this.manifest = null;
      this.source = null;
      this.ready = null;
      this.latest = null;
      this.change("idle", "");
      await this.check(false);
    } else {
      this.deps.notify(this.status());
    }
  }

  private kind(): Kind {
    if (process.env.PORTABLE_EXECUTABLE_FILE) return "portable";
    return app.isPackaged ? "installed" : "dev";
  }

  /**
   * A portable copy started from the build folder has the updates right beside it. The place
   * is kept, so that an installed copy on the same computer knows it too.
   */
  private findFolder() {
    const beside = process.env.PORTABLE_EXECUTABLE_DIR;
    if (!beside || (this.saved.folder && fs.existsSync(path.join(this.saved.folder, "update.json")))) return;
    const folder = path.join(beside, "updates");
    if (!fs.existsSync(path.join(folder, "update.json"))) return;
    this.saved = { ...this.saved, folder };
    this.save();
  }

  /** What the server has or, when it gives nothing, what the folder on this computer has. Both have to be signed. */
  private async look(): Promise<{ manifest: UpdateManifest; source: string | null }> {
    try {
      return { manifest: readSignedManifest(await getText(`${this.saved.server}/update.json`), this.deps.publicKey()), source: null };
    } catch (error) {
      const folder = this.saved.folder;
      if (!folder) throw error;
      try {
        return { manifest: readSignedManifest(fs.readFileSync(path.join(folder, "update.json"), "utf8"), this.deps.publicKey()), source: folder };
      } catch {
        throw error;
      }
    }
  }

  private change(state: State, message = "") {
    this.state = state;
    this.message = message;
    this.deps.notify(this.status());
  }

  private async run(fetchIt: boolean) {
    // Something already downloaded stays ready; a look at the server must not throw it away.
    const had = this.state === "ready" ? { latest: this.latest, manifest: this.manifest } : null;
    this.change("checking");
    let manifest: UpdateManifest;
    try {
      const found = await this.look();
      manifest = found.manifest;
      this.source = found.source;
    } catch (error) {
      this.checkedAtMs = Date.now();
      const offline = error instanceof Offline;
      if (had && this.ready) {
        this.latest = had.latest;
        this.manifest = had.manifest;
        return this.change("ready");
      }
      this.latest = null;
      this.source = null;
      return this.change(offline ? "offline" : "error", offline ? "" : error instanceof Error ? error.message : String(error));
    }
    this.checkedAtMs = Date.now();
    this.latest = manifest.version;
    if (compareVersions(manifest.version, app.getVersion()) <= 0) {
      this.manifest = null;
      this.ready = null;
      return this.change("current");
    }
    const file = this.kind() === "portable" ? manifest.files.portable : manifest.files.installer;
    if (!file) return this.change("error", "The server has no file for this kind of copy");
    if (had && this.ready && had.manifest?.version === manifest.version) {
      this.manifest = manifest;
      return this.change("ready");
    }
    this.manifest = manifest;
    this.ready = null;
    if (!fetchIt || this.kind() === "dev") return this.change("available");
    try {
      this.progress = 0;
      this.change("downloading");
      this.ready = await this.download(file);
      this.change("ready");
    } catch (error) {
      this.change("error", error instanceof Error ? error.message : String(error));
    }
  }

  /** Fetches one file into the app's own folder and resolves with where it is, once it is proven to be the right one. */
  private async download(file: UpdateFile): Promise<string> {
    const folder = path.join(this.deps.dataDir(), "updates");
    fs.mkdirSync(folder, { recursive: true });
    // Older downloads are of no use any more.
    for (const name of fs.readdirSync(folder)) if (name !== file.name) fs.rmSync(path.join(folder, name), { force: true });
    const target = path.join(folder, file.name);
    if (fs.existsSync(target) && fs.statSync(target).size === file.size && (await sha512(target)) === file.sha512) return target;
    const part = `${target}.part`;
    let last = 0;
    if (this.source) await fs.promises.copyFile(path.join(this.source, file.name), part);
    else await getFile(`${this.saved.server}/files/${encodeURIComponent(file.name)}`, part, file.size, (done) => {
      this.progress = Math.min(1, done / file.size);
      if (Date.now() - last > 250) {
        last = Date.now();
        this.deps.notify(this.status());
      }
    });
    if (fs.statSync(part).size !== file.size || (await sha512(part)) !== file.sha512) {
      fs.rmSync(part, { force: true });
      throw new Error("The downloaded file is not the one that was signed");
    }
    fs.renameSync(part, target);
    this.progress = 1;
    return target;
  }

  // ------------------------------------------------------------ serving

  /** The version in the folder that is served, read without checking: this computer made it. */
  private servedVersion(): string | null {
    if (!this.saved.serve || !this.saved.folder) return null;
    try {
      const version = JSON.parse(JSON.parse(fs.readFileSync(path.join(this.saved.folder, "update.json"), "utf8")).manifest).version;
      return typeof version === "string" ? version : null;
    } catch {
      return null;
    }
  }

  private listen() {
    this.serveError = "";
    const server = http.createServer((request, response) => this.answer(request, response));
    server.on("error", (error: NodeJS.ErrnoException) => {
      this.deps.log(`update-serve ${String(error)}`);
      if (this.server !== server) return;
      this.server = null;
      this.serveError = error.code === "EADDRINUSE" ? "Another program uses the port" : error.message;
      this.deps.notify(this.status());
    });
    server.listen(port(), process.env.TTMANAGER_UPDATE_BIND || "0.0.0.0", () => this.deps.notify(this.status()));
    this.server = server;
  }

  /** Only the manifest and the files it could name are given out: never anything else from the folder. */
  private answer(request: http.IncomingMessage, response: http.ServerResponse) {
    const send = (code: number, text: string) => {
      response.writeHead(code, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      response.end(text);
    };
    if (request.method !== "GET" && request.method !== "HEAD") return send(405, "Not allowed");
    let wanted = "";
    try {
      wanted = decodeURIComponent((request.url ?? "/").split("?")[0]);
    } catch {
      return send(400, "Bad request");
    }
    if (wanted === "/") return send(200, `TT Manager updates${this.servedVersion() ? `: ${this.servedVersion()}` : ""}`);
    const list = wanted === "/update.json";
    const name = list ? "update.json" : wanted.startsWith("/files/") ? wanted.slice(7) : "";
    if (!this.saved.folder || !(list || isUpdateFileName(name))) return send(404, "Not found");
    const file = path.join(this.saved.folder, name);
    fs.stat(file, (error, stats) => {
      if (error || !stats.isFile()) return send(404, "Not found");
      response.writeHead(200, { "content-type": name === "update.json" ? "application/json" : "application/octet-stream", "content-length": stats.size, "cache-control": "no-store" });
      if (request.method === "HEAD") return response.end();
      fs.createReadStream(file).on("error", () => response.destroy()).pipe(response);
    });
  }

  // ------------------------------------------------------------ kept between runs

  private file() {
    return path.join(this.deps.dataDir(), "updates.json");
  }

  private load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file(), "utf8")) as Partial<Saved>;
      this.saved = {
        server: (typeof raw.server === "string" && cleanServer(raw.server)) || DEFAULT_UPDATE_SERVER,
        auto: raw.auto !== false,
        serve: raw.serve === true,
        folder: typeof raw.folder === "string" ? raw.folder : ""
      };
    } catch {
      // Nothing kept yet.
    }
  }

  private save() {
    try {
      fs.mkdirSync(this.deps.dataDir(), { recursive: true });
      fs.writeFileSync(this.file(), JSON.stringify(this.saved));
    } catch (error) {
      this.deps.log(`update-save ${String(error)}`);
    }
  }
}

/** The server could not be reached at all, as opposed to answering with something wrong. */
class Offline extends Error {}

function port() {
  const asked = Number(process.env.TTMANAGER_UPDATE_PORT);
  return Number.isInteger(asked) && asked > 1023 && asked < 65536 ? asked : PORT;
}

/** The addresses other computers can reach this one at. */
function addresses() {
  const found: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const one of list ?? []) if (one.family === "IPv4" && !one.internal && !one.address.startsWith("169.254.")) found.push(`http://${one.address}:${port()}`);
  }
  return found;
}

/** An address as typed, made into "http://host:port", or null when it is not one. */
export function cleanServer(typed: string): string | null {
  const text = typed.trim();
  if (!text) return DEFAULT_UPDATE_SERVER;
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `http://${text}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname) return null;
    return `${url.protocol}//${url.hostname}:${url.port || (url.protocol === "https:" ? "443" : String(PORT))}`;
  } catch {
    return null;
  }
}

function sha512(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha512");
    fs.createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("error", reject).on("end", () => resolve(hash.digest("hex")));
  });
}

async function getText(url: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(ANSWER_WITHIN_MS), cache: "no-store" });
  } catch {
    throw new Offline("offline");
  }
  if (!response.ok) throw new Error(response.status === 404 ? "The server has no update to give" : `The update server answered ${response.status}`);
  const text = await response.text();
  if (text.length > 100_000) throw new Error("The update server sent something unreadable");
  return text;
}

/** Streams a file to disk. It stops when the server sends more than was promised, or nothing for a while. */
async function getFile(url: string, target: string, size: number, onProgress: (done: number) => void) {
  const stop = new AbortController();
  let quiet = setTimeout(() => stop.abort(), 30_000);
  const out = fs.createWriteStream(target);
  try {
    const response = await fetch(url, { signal: stop.signal, cache: "no-store" });
    if (!response.ok || !response.body) throw new Error(`The update server answered ${response.status}`);
    let done = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      clearTimeout(quiet);
      quiet = setTimeout(() => stop.abort(), 30_000);
      done += chunk.length;
      if (done > size || done > LARGEST_FILE) throw new Error("The server sent more than the update holds");
      if (!out.write(chunk)) await new Promise<void>((resolve) => out.once("drain", () => resolve()));
      onProgress(done);
    }
  } catch (error) {
    await new Promise((resolve) => out.close(resolve));
    fs.rmSync(target, { force: true });
    throw stop.signal.aborted ? new Error("The download stopped") : error instanceof Error ? error : new Error(String(error));
  } finally {
    clearTimeout(quiet);
  }
  await new Promise<void>((resolve, reject) => out.end((error?: Error | null) => (error ? reject(error) : resolve())));
}
