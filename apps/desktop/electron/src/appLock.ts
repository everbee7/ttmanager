import { ipcMain, type IpcMainInvokeEvent } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type LockState = { hasPin: boolean; locked: boolean; /** Wrong PINs were tried: no new try before this many milliseconds have passed. */ waitMs: number };
type Saved = { salt: string; hash: string; locked: boolean };
type Deps = {
  dataDir: () => string;
  isMain: (event: IpcMainInvokeEvent) => boolean;
  /** The lock was closed or opened, or a PIN was set or removed. */
  changed: (state: LockState) => void;
};

const MIN_PIN = 4;
const MAX_PIN = 32;
const FREE_TRIES = 5;
const WAIT_MS = 30_000;

/**
 * Locks the app behind a PIN: while it is locked the main window shows only a
 * lock screen and the notes on the desktop are put away. It keeps the app
 * from being read by someone at the computer; it does not encrypt the data.
 * The PIN itself is never stored, only a slow hash of it, and the app stays
 * locked over a restart.
 */
export class AppLock {
  private saved: Saved | null = null;
  private loaded = false;
  private wrong = 0;
  private waitUntil = 0;

  constructor(private deps: Deps) {
    const guard = <T>(fallback: T, run: (...args: any[]) => T) => (event: IpcMainInvokeEvent, ...args: any[]) => (this.deps.isMain(event) ? run(...args) : fallback);
    ipcMain.handle("lock:state", () => this.state());
    ipcMain.handle("lock:lock", guard<LockState>(this.state(), () => this.lock()));
    ipcMain.handle("lock:unlock", guard<LockState>(this.state(), (pin: unknown) => this.unlock(String(pin ?? ""))));
    ipcMain.handle("lock:setPin", guard<string | null>("Not allowed", (current: unknown, next: unknown) => this.setPin(String(current ?? ""), String(next ?? ""))));
    ipcMain.handle("lock:removePin", guard<string | null>("Not allowed", (current: unknown) => this.removePin(String(current ?? ""))));
  }

  state(): LockState {
    const saved = this.read();
    return { hasPin: Boolean(saved), locked: Boolean(saved?.locked), waitMs: Math.max(0, this.waitUntil - Date.now()) };
  }

  isLocked() {
    return Boolean(this.read()?.locked);
  }

  /** Locks the app. Without a PIN there is nothing to lock with. */
  lock(): LockState {
    const saved = this.read();
    if (saved && !saved.locked) {
      this.write({ ...saved, locked: true });
      this.deps.changed(this.state());
    }
    return this.state();
  }

  private unlock(pin: string): LockState {
    const saved = this.read();
    if (!saved || !saved.locked) return this.state();
    if (this.check(pin)) {
      this.write({ ...saved, locked: false });
      this.deps.changed(this.state());
    }
    return this.state();
  }

  /** Sets the first PIN, or changes it when the current one is given. Returns an error text, or null. */
  private setPin(current: string, next: string) {
    const saved = this.read();
    if (saved && !this.check(current)) return this.refusal();
    if (next.length < MIN_PIN) return `Use at least ${MIN_PIN} characters`;
    if (next.length > MAX_PIN) return "That PIN is too long";
    const salt = crypto.randomBytes(16).toString("hex");
    this.write({ salt, hash: hashOf(next, salt), locked: false });
    this.deps.changed(this.state());
    return null;
  }

  private removePin(current: string) {
    if (!this.read()) return null;
    if (!this.check(current)) return this.refusal();
    this.saved = null;
    try {
      fs.rmSync(this.file(), { force: true });
    } catch {
      return "Couldn't remove the PIN";
    }
    this.deps.changed(this.state());
    return null;
  }

  /** Asks for the PIN once more before something private is given out. Returns an error text, or null when it is right or there is none. */
  confirm(pin: string) {
    return !this.read() || this.check(pin) ? null : this.refusal();
  }

  private refusal() {
    const wait = Math.ceil(Math.max(0, this.waitUntil - Date.now()) / 1000);
    return wait > 0 ? `Too many tries. Wait ${wait} seconds` : "Wrong PIN";
  }

  /** Compares a PIN with the saved one. After a few wrong tries each further one has to wait. */
  private check(pin: string) {
    const saved = this.read();
    if (!saved || Date.now() < this.waitUntil) return false;
    const given = Buffer.from(hashOf(pin, saved.salt), "hex");
    const wanted = Buffer.from(saved.hash, "hex");
    if (given.length === wanted.length && crypto.timingSafeEqual(given, wanted)) {
      this.wrong = 0;
      this.waitUntil = 0;
      return true;
    }
    this.wrong++;
    if (this.wrong >= FREE_TRIES) this.waitUntil = Date.now() + WAIT_MS;
    return false;
  }

  private file() {
    return path.join(this.deps.dataDir(), "app-lock.json");
  }

  private read() {
    if (this.loaded) return this.saved;
    this.loaded = true;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file(), "utf8")) as Partial<Saved>;
      if (typeof raw.salt === "string" && typeof raw.hash === "string" && /^[0-9a-f]{32}$/.test(raw.salt) && /^[0-9a-f]{64}$/.test(raw.hash)) this.saved = { salt: raw.salt, hash: raw.hash, locked: raw.locked === true };
    } catch {
      this.saved = null;
    }
    return this.saved;
  }

  private write(next: Saved) {
    this.saved = next;
    this.loaded = true;
    try {
      fs.mkdirSync(this.deps.dataDir(), { recursive: true });
      const temp = `${this.file()}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(next));
      fs.renameSync(temp, this.file());
    } catch {
      // It still holds for this run of the app.
    }
  }
}

function hashOf(pin: string, salt: string) {
  return crypto.scryptSync(pin.normalize("NFKC"), Buffer.from(salt, "hex"), 32).toString("hex");
}
