import { clipboard, ipcMain, net, session, type IpcMainInvokeEvent } from "electron";
import fs from "node:fs";
import path from "node:path";
import { NetHistory, type NetDay, type NetOutage, type NetSample } from "./netHistory";

export type NetSettings = { enabled: boolean; everySeconds: number; showIp: boolean; alert: boolean };
export type NetState = { settings: NetSettings; status: "off" | "checking" | "online" | "offline"; /** The last answer, in milliseconds. */ ms: number | null; /** An answer that takes this long is slow for this connection. */ slowMs: number; since: number; ip: string; country: string; today: NetDay; recent: NetSample[] };
export type NetDetails = { samples: NetSample[]; outages: NetOutage[]; days: NetDay[] };
type Deps = {
  dataDir: () => string;
  isMain: (event: IpcMainInvokeEvent) => boolean;
  changed: (state: NetState) => void;
  /** The connection dropped or came back. `downMs` is how long it was gone. */
  turned: (online: boolean, downMs: number) => void;
};

/** Small answers made for exactly this question. The second is only asked when the first is silent. */
const HOSTS = ["https://www.gstatic.com/generate_204", "https://cp.cloudflare.com/generate_204"];
const IP_HOST = "https://www.cloudflare.com/cdn-cgi/trace";
const TIMEOUT_MS = 4000;
const EVERY = [2, 5, 10, 30];
const IP_EVERY_MS = 30 * 60_000;
const SAVE_EVERY_MS = 60_000;
const RECENT = 24;
const DEFAULTS: NetSettings = { enabled: true, everySeconds: 5, showIp: true, alert: false };

/** Watches whether the internet can be reached, how fast it answers, and remembers when it did not. */
export class NetMonitor {
  private settings: NetSettings = { ...DEFAULTS };
  private history = new NetHistory();
  private status: NetState["status"] = "off";
  private ms: number | null = null;
  private since = 0;
  private ip = "";
  private country = "";
  private ipAt = 0;
  private savedAt = 0;
  private timer: NodeJS.Timeout | null = null;
  /** Goes up when watching starts or stops, so that answers to older questions are dropped. */
  private run = 0;
  private asleep = false;

  constructor(private deps: Deps) {
    const guard = (event: IpcMainInvokeEvent) => { if (!this.deps.isMain(event)) throw new Error("Not allowed"); };
    ipcMain.handle("net:state", (event) => { guard(event); return this.state(); });
    ipcMain.handle("net:details", (event) => { guard(event); return this.details(); });
    ipcMain.handle("net:set", (event, patch: Partial<NetSettings>) => { guard(event); return this.set(patch ?? {}); });
    ipcMain.handle("net:clear", (event) => { guard(event); this.history.clear(); this.save(); this.tell(); });
    ipcMain.handle("net:copyIp", (event) => { guard(event); if (this.ip) clipboard.writeText(this.ip); return Boolean(this.ip); });
  }

  /** One question to the internet: how long the answer took, or null. Replaced in tests. */
  ask = async (host: string): Promise<number | null> => {
    const from = performance.now();
    const response = await this.fetch(host).catch(() => null);
    return response?.status === 204 ? Math.max(1, Math.round(performance.now() - from)) : null;
  };

  start() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file(), "utf8"));
      this.settings = normalize(raw.settings);
      this.history = new NetHistory(raw.history);
    } catch {
      // The first run, or a file that can't be read: start over.
    }
    if (this.settings.enabled) this.watch();
    else this.tell();
  }

  state(): NetState {
    return { settings: { ...this.settings }, status: this.status, ms: this.ms, slowMs: this.history.slow(), since: this.since, ip: this.settings.showIp ? this.ip : "", country: this.settings.showIp ? this.country : "", today: this.history.today(Date.now()), recent: this.history.samples.slice(-RECENT) };
  }

  suspend() {
    this.asleep = true;
    this.stop();
  }

  resume() {
    this.asleep = false;
    if (this.settings.enabled) this.watch();
  }

  dispose() {
    this.stop();
    this.save();
  }

  private details(): NetDetails {
    return { samples: this.history.samples, outages: this.history.outages, days: this.history.days };
  }

  private set(patch: Partial<NetSettings>) {
    const before = this.settings;
    this.settings = normalize({ ...before, ...patch });
    if (this.settings.showIp && !before.showIp) this.ipAt = 0;
    if (!this.settings.showIp) this.ip = this.country = "";
    if (this.settings.enabled !== before.enabled || this.settings.everySeconds !== before.everySeconds) {
      this.stop();
      if (this.settings.enabled) this.watch();
      else this.status = "off";
    } else if (this.settings.showIp && !before.showIp) void this.findIp(this.run);
    this.save();
    this.tell();
    return this.state();
  }

  private watch() {
    if (this.asleep) return;
    this.stop();
    this.status = "checking";
    this.since = Date.now();
    this.tell();
    void this.loop(++this.run);
  }

  private stop() {
    this.run++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.ms = null;
    this.history.pause();
  }

  private async loop(run: number) {
    const from = Date.now();
    let ms = await this.reach();
    // The first answer also sets up the connection; how fast it is shows in the next one.
    if (ms !== null && this.status !== "online" && run === this.run) ms = (await this.reach()) ?? ms;
    // One lost answer is not an outage yet.
    if (ms === null && this.status !== "offline" && run === this.run) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (run === this.run) ms = await this.reach();
    }
    if (run !== this.run) return;
    const gap = Math.max(60_000, this.settings.everySeconds * 4000);
    if (ms === null && this.status !== "offline") this.history.add(from, null, gap);
    const now = Date.now();
    this.history.add(now, ms, gap);
    this.ms = ms;
    const next = ms === null ? "offline" : "online";
    if (next !== this.status) {
      const before = this.status;
      const outage = this.history.outages.at(-1);
      this.status = next;
      this.since = next === "offline" ? from : now;
      this.ipAt = 0;
      if (before !== "checking") this.deps.turned(next === "online", next === "online" && outage?.to ? outage.to - outage.from : 0);
      this.save();
    } else if (now - this.savedAt > SAVE_EVERY_MS) this.save();
    if (next === "online" && this.settings.showIp && now - this.ipAt > IP_EVERY_MS) void this.findIp(run);
    this.tell();
    // While it is gone it is looked for more often, so its return shows at once.
    this.timer = setTimeout(() => void this.loop(run), Math.max(500, (ms === null ? Math.min(3, this.settings.everySeconds) : this.settings.everySeconds) * 1000 - (now - from)));
  }

  private async reach() {
    // No network at all: nobody to ask.
    if (!net.isOnline()) return null;
    for (const host of HOSTS) {
      const ms = await this.ask(host);
      if (ms !== null) return ms;
    }
    return null;
  }

  private async findIp(run: number) {
    this.ipAt = Date.now();
    const text = await this.fetch(IP_HOST).then((response) => response.text()).catch(() => "");
    if (run !== this.run || !this.settings.showIp) return;
    const ip = /^ip=([0-9a-f.:]{3,45})$/im.exec(text)?.[1];
    // Without an answer, the next check asks again in a minute.
    if (!ip) { this.ipAt = Date.now() - IP_EVERY_MS + 60_000; return; }
    this.ip = ip;
    this.country = /^loc=([A-Z]{2})$/m.exec(text)?.[1] ?? "";
    this.tell();
  }

  /** A plain request with nothing about this app or its user in it. */
  private fetch(url: string) {
    const quiet = session.fromPartition("net-monitor");
    quiet.setUserAgent("Mozilla/5.0");
    return quiet.fetch(url, { cache: "no-store", credentials: "omit", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
  }

  private tell() {
    this.deps.changed(this.state());
  }

  private file() {
    return path.join(this.deps.dataDir(), "internet.json");
  }

  private save() {
    this.savedAt = Date.now();
    try {
      const temp = `${this.file()}.tmp`;
      fs.mkdirSync(this.deps.dataDir(), { recursive: true });
      fs.writeFileSync(temp, JSON.stringify({ settings: this.settings, history: this.history.saved() }));
      fs.renameSync(temp, this.file());
    } catch {
      // It is tried again in a minute.
    }
  }
}

function normalize(raw: Partial<NetSettings> | undefined): NetSettings {
  const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
  return { enabled: bool(raw?.enabled, DEFAULTS.enabled), everySeconds: EVERY.includes(Number(raw?.everySeconds)) ? Number(raw?.everySeconds) : DEFAULTS.everySeconds, showIp: bool(raw?.showIp, DEFAULTS.showIp), alert: bool(raw?.alert, DEFAULTS.alert) };
}
