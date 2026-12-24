import { app, clipboard, dialog, ipcMain, safeStorage, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { checked, codeAt, otpLink, readOtpLinks, type OtpAccount } from "./otp";

type Entry = OtpAccount & { id: string; pinned: boolean };
/** What the page gets to see: the code of the moment, never the key behind it. */
export type OtpView = { id: string; issuer: string; account: string; kind: "totp" | "hotp"; digits: number; period: number; pinned: boolean; code: string; until: number };
export type OtpState = { status: "ready" | "locked" | "broken"; accounts: OtpView[] };
export type OtpAdded = { added: number; already: number };
type Deps = {
  dataDir: () => string;
  isMain: (event: IpcMainInvokeEvent) => boolean;
  window: () => BrowserWindow | null;
  locked: () => boolean;
  /** Checks the app's PIN. An error text, or null when it is right or there is none. */
  checkPin: (pin: string) => string | null;
  /** A code was copied: it does not belong in the clipboard history. */
  copied: (code: string) => void;
  changed: () => void;
};

const MAX_ACCOUNTS = 500;
const MAX_FILE = 5 * 1024 * 1024;
const MIN_PASSWORD = 8;

/**
 * One-time codes for signing in, like the phone apps make them. The keys are
 * encrypted with the Windows account of the user (DPAPI) and stay in this
 * process; pages only get the codes. Nothing is given out while the app is locked.
 */
export class Authenticator {
  private entries: Entry[] | null = null;
  /** The file is there but can't be read: it is kept as it is, and nothing is written over it. */
  private broken = false;
  /** An encrypted backup that waits for its password. */
  private waiting: string | null = null;

  constructor(private deps: Deps) {
    const handle = (channel: string, run: (...args: any[]) => unknown) => ipcMain.handle(channel, (event, ...args) => {
      if (!this.deps.isMain(event)) throw new Error("Not allowed");
      return run(...args);
    });
    handle("otp:list", () => this.state());
    handle("otp:addText", (text: unknown) => this.addText(String(text ?? "").slice(0, 200_000)));
    handle("otp:add", (raw: unknown) => this.add([checked((raw ?? {}) as Partial<OtpAccount>)]));
    handle("otp:update", (id: unknown, patch: unknown) => this.update(String(id), (patch ?? {}) as Partial<Entry>));
    handle("otp:remove", (id: unknown) => this.write(this.open().filter((entry) => entry.id !== id)));
    handle("otp:order", (ids: unknown) => this.order(Array.isArray(ids) ? ids.map(String) : []));
    handle("otp:copy", (id: unknown) => this.copy(String(id)));
    handle("otp:next", (id: unknown) => this.next(String(id)));
    handle("otp:link", (id: unknown, pin: unknown) => this.link(String(id), String(pin ?? "")));
    handle("otp:backup", (password: unknown, pin: unknown) => this.backup(String(password ?? ""), String(pin ?? "")));
    handle("otp:import", () => this.chooseImport());
    handle("otp:unlockImport", (password: unknown) => this.unlockImport(String(password ?? "")));
  }

  state(now = Date.now()): OtpState {
    if (this.deps.locked()) return { status: "locked", accounts: [] };
    const entries = this.read();
    if (this.broken) return { status: "broken", accounts: [] };
    return {
      status: "ready",
      accounts: entries.map((entry) => ({ id: entry.id, issuer: entry.issuer, account: entry.account, kind: entry.kind, digits: entry.digits, period: entry.period, pinned: entry.pinned, ...codeAt(entry, now) }))
    };
  }

  /** Adds the accounts of a scanned code or a pasted link. */
  addText(text: string): OtpAdded {
    return this.add(readOtpLinks(text));
  }

  private add(accounts: OtpAccount[]): OtpAdded {
    const entries = [...this.open()];
    let added = 0;
    for (const account of accounts) {
      if (entries.some((entry) => entry.secret === account.secret && entry.issuer === account.issuer && entry.account === account.account)) continue;
      entries.push({ ...account, id: crypto.randomUUID(), pinned: false });
      added++;
    }
    if (entries.length > MAX_ACCOUNTS) throw new Error("There are too many accounts");
    if (added) this.write(entries);
    return { added, already: accounts.length - added };
  }

  private update(id: string, patch: Partial<Entry>) {
    const text = (value: unknown, fallback: string) => (typeof value === "string" ? value.trim().slice(0, 200) : fallback);
    this.write(this.open().map((entry) => (entry.id === id ? { ...entry, issuer: text(patch.issuer, entry.issuer), account: text(patch.account, entry.account), pinned: typeof patch.pinned === "boolean" ? patch.pinned : entry.pinned } : entry)));
  }

  private order(ids: string[]) {
    const place = new Map(ids.map((id, index) => [id, index]));
    this.write([...this.open()].sort((a, b) => (place.get(a.id) ?? ids.length) - (place.get(b.id) ?? ids.length)));
  }

  private copy(id: string) {
    const entry = this.find(id);
    const { code } = codeAt(entry, Date.now());
    this.deps.copied(code);
    clipboard.writeText(code);
  }

  /** Codes that count instead of following the clock: on to the next one. */
  private next(id: string) {
    this.find(id);
    this.write(this.open().map((entry) => (entry.id === id && entry.kind === "hotp" ? { ...entry, counter: entry.counter + 1 } : entry)));
  }

  private link(id: string, pin: string) {
    const entry = this.find(id);
    this.confirmed(pin);
    return otpLink(entry);
  }

  private async backup(password: string, pin: string) {
    const entries = this.open();
    if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters`);
    this.confirmed(pin);
    const options = { title: "Save backup", defaultPath: path.join(app.getPath("documents"), `Authenticator backup ${new Date().toLocaleDateString("sv")}.ttauth`), filters: [{ name: "Authenticator backup", extensions: ["ttauth"] }] };
    const window = this.deps.window();
    const { canceled, filePath } = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
    if (canceled || !filePath) return false;
    if (this.deps.locked()) throw new Error("TT Manager is locked");
    fs.writeFileSync(filePath, sealed(entries.map(({ id: _id, ...entry }) => entry), password));
    return true;
  }

  /** Reads a backup of this app, or a text file with links from another one. */
  private async chooseImport(): Promise<OtpAdded | "password" | null> {
    this.open();
    const options = { title: "Import accounts", properties: ["openFile" as const], filters: [{ name: "Backups and link lists", extensions: ["ttauth", "txt"] }, { name: "All files", extensions: ["*"] }] };
    const window = this.deps.window();
    const { canceled, filePaths } = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    return canceled || !filePaths[0] ? null : this.importFile(filePaths[0]);
  }

  importFile(file: string): OtpAdded | "password" {
    if (fs.statSync(file).size > MAX_FILE) throw new Error("That file is too large");
    const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    if (!text.startsWith('{"ttauth":')) return this.addText(text);
    this.open();
    this.waiting = text;
    return "password";
  }

  private unlockImport(password: string): OtpAdded {
    if (!this.waiting) throw new Error("Choose the file again");
    const accounts = unsealed(this.waiting, password);
    const result = this.add(accounts.map(checked));
    this.waiting = null;
    return result;
  }

  private confirmed(pin: string) {
    const refusal = this.deps.checkPin(pin);
    if (refusal) throw new Error(refusal);
  }

  private find(id: string) {
    const entry = this.open().find((item) => item.id === id);
    if (!entry) throw new Error("That account is gone");
    return entry;
  }

  /** The accounts, for something that uses or changes them. */
  private open() {
    if (this.deps.locked()) throw new Error("TT Manager is locked");
    const entries = this.read();
    if (this.broken) throw new Error("The saved accounts can't be read");
    return entries;
  }

  private file() {
    return path.join(this.deps.dataDir(), "authenticator.json");
  }

  private read(): Entry[] {
    if (this.entries) return this.entries;
    const load = (file: string) => {
      const saved = JSON.parse(fs.readFileSync(file, "utf8")) as { data: string };
      const raw = JSON.parse(safeStorage.decryptString(Buffer.from(saved.data, "base64"))) as Partial<Entry>[];
      return raw.map((entry) => ({ ...checked(entry), id: String(entry.id || crypto.randomUUID()), pinned: entry.pinned === true }));
    };
    this.broken = false;
    let there = false;
    for (const file of [this.file(), `${this.file()}.bak`]) {
      if (!fs.existsSync(file)) continue;
      there = true;
      try { return (this.entries = load(file)); } catch { /* the copy, then */ }
    }
    if (there) {
      this.broken = true;
      return [];
    }
    return (this.entries = []);
  }

  private write(entries: Entry[]) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows can't encrypt the accounts right now");
    fs.mkdirSync(this.deps.dataDir(), { recursive: true });
    const temp = `${this.file()}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ version: 1, data: safeStorage.encryptString(JSON.stringify(entries)).toString("base64") }));
    // The copy is only ever made of a file that could be read.
    if (this.entries && fs.existsSync(this.file())) fs.copyFileSync(this.file(), `${this.file()}.bak`);
    fs.renameSync(temp, this.file());
    this.entries = entries;
    this.deps.changed();
  }
}

/** Encrypts accounts with a password, for a file that can leave this computer. */
export function sealed(accounts: unknown[], password: string) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyOf(password, salt), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(accounts), "utf8"), cipher.final()]);
  return JSON.stringify({ ttauth: 1, salt: salt.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") });
}

export function unsealed(text: string, password: string): Partial<OtpAccount>[] {
  let raw: { ttauth: number; salt: string; iv: string; tag: string; data: string };
  try { raw = JSON.parse(text); } catch { throw new Error("That file is damaged"); }
  if (raw.ttauth !== 1) throw new Error("That file comes from a newer version");
  try {
    const part = (value: string) => Buffer.from(value, "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", keyOf(password, part(raw.salt)), part(raw.iv), { authTagLength: 16 });
    decipher.setAuthTag(part(raw.tag));
    return JSON.parse(Buffer.concat([decipher.update(part(raw.data)), decipher.final()]).toString("utf8"));
  } catch {
    throw new Error("Wrong password");
  }
}

const keyOf = (password: string, salt: Buffer) => crypto.scryptSync(password.normalize("NFKC"), salt, 32, { N: 1 << 16, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
