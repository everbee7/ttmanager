import { ipcMain, screen, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { ALARM_SOUNDS, dueAt, isZone, wallClock, type Alarm, type AlarmView, type RingingAlarm } from "./alarmTime";

type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
type Deps = {
  backend: <T>(request: { type: string; payload?: unknown }) => Promise<ApiResponse<T>>;
  createWindow: (options: Electron.BrowserWindowConstructorOptions, route: string) => BrowserWindow;
  isMain: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean;
  hideFromCapture: () => boolean;
  /** The alarms or the next ring changed. */
  changed: (alarms: AlarmView[]) => void;
  log: (message: string) => void;
};

const MAX_ALARMS = 100;
/** Later than this (the computer slept, or the app was closed) an alarm is reported as missed instead of ringing. */
const LATE_MS = 10 * 60_000;
/** Clocks are set and computers sleep, so a long wait is taken in steps. */
const LONGEST_WAIT_MS = 15_000;
const WINDOW = { width: 420, height: 372 };

/**
 * The alarms: keeps the list, rings on time and shows the ringing window.
 * It is the only one that changes the list, so a page saving an alarm can never undo
 * what a ring or a snooze has just changed.
 */
export class Alarms {
  private alarms: Alarm[] = [];
  private loaded = false;
  private timer: NodeJS.Timeout | null = null;
  private ringing: RingingAlarm[] = [];
  private win: BrowserWindow | null = null;
  private saving: Promise<void> = Promise.resolve();

  constructor(private deps: Deps) {
    const fromApp = <A extends unknown[], R>(handler: (...args: A) => R) => (event: IpcMainInvokeEvent, ...args: A) => {
      if (!deps.isMain(event)) throw new Error("not allowed");
      return handler(...args);
    };
    const fromWindow = <A extends unknown[], R>(handler: (...args: A) => R) => (event: IpcMainInvokeEvent, ...args: A) => {
      if (!this.win || this.win.isDestroyed() || event.sender.id !== this.win.webContents.id) throw new Error("not allowed");
      return handler(...args);
    };
    ipcMain.handle("alarms:list", fromApp(() => this.list()));
    ipcMain.handle("alarms:save", fromApp((input: Partial<Alarm>) => this.save(input)));
    ipcMain.handle("alarms:remove", fromApp((id: string) => {
      this.stop(String(id));
      return this.change((list) => list.filter((alarm) => alarm.id !== String(id)));
    }));
    ipcMain.handle("alarms:enable", fromApp((id: string, enabled: boolean) => this.enable(String(id), Boolean(enabled))));
    ipcMain.handle("alarms:skip", fromApp((id: string, skip: boolean) => this.skip(String(id), Boolean(skip))));
    ipcMain.handle("alarms:ringing", fromWindow(() => this.ringing));
    ipcMain.handle("alarms:stop", fromWindow((id: string) => this.stop(String(id))));
    ipcMain.handle("alarms:snooze", fromWindow((id: string, minutes: number) => this.snooze(String(id), Number(minutes))));
  }

  /** Takes the stored list over: at the start, and after a backup was restored. */
  load(stored: Alarm[] | undefined) {
    this.alarms = (stored ?? []).filter((alarm) => alarm && typeof alarm.id === "string");
    this.loaded = true;
    this.tick();
    this.deps.changed(this.list());
  }

  isLoaded() {
    return this.loaded;
  }

  list(): AlarmView[] {
    return this.alarms.map((alarm) => ({ ...alarm, nextMs: dueAt(alarm) }));
  }

  /** The alarm that rings next. */
  next() {
    return this.list().filter((alarm) => alarm.nextMs !== null).sort((a, b) => a.nextMs! - b.nextMs!)[0] ?? null;
  }

  applyCaptureProtection() {
    if (this.win && !this.win.isDestroyed()) this.win.setContentProtection(this.deps.hideFromCapture());
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const win = this.win;
    this.win = null;
    if (win && !win.isDestroyed()) win.destroy();
  }

  /** Rings what is due and waits for the next one. Also called when the computer wakes up. */
  tick(now = Date.now()) {
    if (!this.loaded) return;
    if (this.timer) clearTimeout(this.timer);
    // The clock of the computer was set back: count from now, or the alarms would wait for the old time.
    if (this.alarms.some((alarm) => alarm.fromMs > now + 60_000)) this.alarms = this.alarms.map((alarm) => (alarm.fromMs > now + 60_000 ? { ...alarm, fromMs: now } : alarm));
    const due = this.alarms.map((alarm) => ({ alarm, at: dueAt(alarm) })).filter((item): item is { alarm: Alarm; at: number } => item.at !== null && item.at <= now);
    if (due.length) {
      const ids = new Set(due.map((item) => item.alarm.id));
      for (const { alarm, at } of due) {
        const shown = this.ringing.find((item) => item.alarm.id === alarm.id);
        const ring = { alarm, at, missed: now - at > LATE_MS };
        // One that is still on screen from its last time just rings again.
        if (shown) Object.assign(shown, ring);
        else this.ringing.push(ring);
      }
      void this.change((list) => list.map((alarm) => (ids.has(alarm.id) ? rung(alarm, now) : alarm))).catch((error) => this.deps.log(`alarms: ${String(error)}`));
      this.show();
    }
    const next = this.next()?.nextMs ?? null;
    const wait = next === null ? LONGEST_WAIT_MS : Math.min(LONGEST_WAIT_MS, Math.max(0, next - Date.now()));
    this.timer = setTimeout(() => this.tick(), wait);
  }

  private async save(input: Partial<Alarm>) {
    const now = Date.now();
    const known = this.alarms.find((alarm) => alarm.id === input?.id);
    const alarm = clean({ ...(known ?? {}), ...input, id: known?.id ?? newId() }, now);
    if (alarm.enabled && dueAt(alarm) === null) throw new Error("That time has already passed");
    if (!known && this.alarms.length >= MAX_ALARMS) throw new Error("There are too many alarms");
    await this.change((list) => (known ? list.map((one) => (one.id === alarm.id ? alarm : one)) : [...list, alarm]));
    return this.list();
  }

  private async enable(id: string, enabled: boolean) {
    const now = Date.now();
    if (!enabled) this.stop(id);
    await this.change((list) => list.map((alarm) => {
      if (alarm.id !== id) return alarm;
      const next = { ...alarm, enabled, fromMs: now, snoozeUntilMs: 0, skipDate: "" };
      // Switched on again after its day is over, it rings the next time the clock shows its time.
      if (enabled && dueAt(next) === null) next.date = "";
      return next;
    }));
    return this.list();
  }

  /** Leaves out the next ring of a repeating alarm, or puts it back. */
  private async skip(id: string, skip: boolean) {
    await this.change((list) => list.map((alarm) => {
      if (alarm.id !== id || !alarm.days.length) return alarm;
      const next = dueAt({ ...alarm, skipDate: "", snoozeUntilMs: 0 });
      return { ...alarm, skipDate: skip && next !== null ? wallClock(next, alarm.zone).date : "" };
    }));
    return this.list();
  }

  private stop(id: string) {
    if (!this.ringing.some((item) => item.alarm.id === id)) return;
    this.ringing = this.ringing.filter((item) => item.alarm.id !== id);
    this.show();
  }

  private async snooze(id: string, minutes: number) {
    const item = this.ringing.find((ring) => ring.alarm.id === id);
    if (!item) return;
    const wait = Math.min(120, Math.max(1, Math.round(minutes) || item.alarm.snoozeMinutes || 5));
    this.stop(id);
    await this.change((list) => list.map((alarm) => (alarm.id === id ? { ...alarm, snoozeUntilMs: Date.now() + wait * 60_000 } : alarm)));
  }

  /** Changes the list at once and stores it; a list that cannot be stored is put back. */
  private change(edit: (list: Alarm[]) => Alarm[]): Promise<AlarmView[]> {
    if (!this.loaded) return Promise.reject(new Error("The alarms are still loading"));
    const before = this.alarms;
    const after = edit(before);
    this.alarms = after;
    const settle = () => {
      this.deps.changed(this.list());
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => this.tick(), 0);
    };
    settle();
    const run = this.saving.then(async () => {
      const result = await this.deps.backend({ type: "settings.update", payload: { alarms: this.alarms } });
      if (result.ok) return;
      // A ring keeps its effect for this run even when it could not be stored.
      if (this.alarms === after) {
        this.alarms = before.map((alarm) => after.find((one) => one.id === alarm.id && one.fromMs > alarm.fromMs) ?? alarm);
        settle();
      }
      throw new Error(result.error.message);
    });
    this.saving = run.catch(() => undefined);
    return run.then(() => this.list());
  }

  private show() {
    if (!this.ringing.length) {
      const win = this.win;
      this.win = null;
      if (win && !win.isDestroyed()) win.destroy();
      return;
    }
    if (this.win && !this.win.isDestroyed()) {
      this.win.webContents.send("alarms:ring", this.ringing);
      if (!this.win.isVisible()) this.win.showInactive();
      this.win.flashFrame(true);
      return;
    }
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const win = this.deps.createWindow({
      ...WINDOW,
      x: Math.round(area.x + (area.width - WINDOW.width) / 2),
      y: Math.round(area.y + (area.height - WINDOW.height) / 3),
      show: false,
      frame: false,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      title: "Alarm",
      backgroundColor: "#12141f",
      // Sound starts without a click, and goes on while the window is behind something.
      webPreferences: { backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" }
    }, "/alarm");
    this.win = win;
    win.setAlwaysOnTop(true, "screen-saver");
    win.once("ready-to-show", () => {
      if (win.isDestroyed()) return;
      // Without taking the keyboard: whoever is typing must not stop the alarm by accident.
      win.showInactive();
      win.setContentProtection(this.deps.hideFromCapture());
      win.flashFrame(true);
    });
    win.on("closed", () => {
      if (this.win !== win) return;
      // Closed from the taskbar: that stops what was ringing.
      this.win = null;
      this.ringing = [];
    });
  }
}

/** An alarm after its ring: the next one is counted from now, and one that rings once is done. */
function rung(alarm: Alarm, now: number): Alarm {
  const snoozed = alarm.snoozeUntilMs > 0;
  return { ...alarm, fromMs: now, snoozeUntilMs: 0, skipDate: snoozed ? alarm.skipDate : "", enabled: alarm.days.length > 0 ? alarm.enabled : snoozed && alarm.enabled };
}

const newId = () => `alarm-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** An alarm from a page, with everything in range. */
function clean(input: Partial<Alarm> & { id: string }, now: number): Alarm {
  const time = String(input.time ?? "");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("Choose a time");
  const zone = String(input.zone ?? "");
  if (!isZone(zone)) throw new Error("That time zone is not known");
  const days = Array.isArray(input.days) ? [0, 1, 2, 3, 4, 5, 6].filter((day) => input.days!.includes(day)) : [];
  const date = !days.length && /^\d{4}-\d{2}-\d{2}$/.test(String(input.date ?? "")) ? String(input.date) : "";
  const number = (value: unknown, least: number, most: number, fallback: number) => (Number.isFinite(Number(value)) ? Math.min(most, Math.max(least, Math.round(Number(value)))) : fallback);
  return {
    id: input.id,
    time,
    label: String(input.label ?? "").trim().slice(0, 120),
    days,
    date,
    zone,
    enabled: input.enabled !== false,
    sound: ALARM_SOUNDS.includes(input.sound as never) ? input.sound! : "chime",
    volume: number(input.volume, 5, 100, 70),
    gradual: input.gradual !== false,
    snoozeMinutes: number(input.snoozeMinutes, 0, 60, 10),
    skipDate: "",
    fromMs: now,
    snoozeUntilMs: 0
  };
}
