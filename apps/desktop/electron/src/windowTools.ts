import { BrowserWindow, clipboard, globalShortcut, nativeImage, screen } from "electron";

type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
type Backend = <T>(request: { type: string; payload?: unknown }, timeoutMs?: number) => Promise<ApiResponse<T>>;

export const WINDOW_ACTIONS = ["pin", "opacityUp", "opacityDown", "copyText", "screenshot", "reset"] as const;
export type WindowAction = (typeof WINDOW_ACTIONS)[number];
export type WindowToolsConfig = { enabled: boolean; opacityStep: number; hotkeys: Record<WindowAction, string> };
export type HotkeyState = "active" | "unassigned" | "in-use" | "invalid" | "off" | "paused";
type TargetWindow = { handle: string; title: string; process: string; pinned: boolean; opacity: number; x: number; y: number; width: number; height: number };

type Icon = "pin" | "unpin" | "opacity" | "text" | "image" | "reset" | "error" | "busy";

/**
 * Global shortcuts that act on whichever window has focus: keep it on top,
 * change its opacity, copy its text or a screenshot, or reset it.
 * The Go service does the Win32 work; this class owns the hotkeys and feedback.
 */
export class WindowTools {
  private config: WindowToolsConfig | null = null;
  private registered: string[] = [];
  private states: Record<WindowAction, HotkeyState> = Object.fromEntries(WINDOW_ACTIONS.map((action) => [action, "off"])) as Record<WindowAction, HotkeyState>;
  private paused = false;
  private busy = false;
  private osd: Osd;

  constructor(private backend: Backend, hideFromCapture: () => boolean) {
    this.osd = new Osd(hideFromCapture);
  }

  apply(config: WindowToolsConfig | undefined) {
    if (!config) return;
    if (this.config && JSON.stringify(this.config) === JSON.stringify(config)) return;
    this.config = config;
    this.register();
  }

  /** Suspend shortcuts while the user records a new one in the app. */
  setPaused(paused: boolean) {
    if (this.paused === paused) return;
    this.paused = paused;
    this.register();
  }

  hotkeyStates() {
    return { ...this.states };
  }

  /** Put every changed window back to normal; called when the app quits. */
  async restoreAll() {
    this.unregister();
    await this.backend({ type: "window.resetAll" }, 3000);
  }

  dispose() {
    this.unregister();
    this.osd.destroy();
  }

  private unregister() {
    for (const accelerator of this.registered) globalShortcut.unregister(accelerator);
    this.registered = [];
  }

  private register() {
    this.unregister();
    const config = this.config;
    for (const action of WINDOW_ACTIONS) {
      const accelerator = config?.hotkeys[action]?.trim() ?? "";
      if (!config?.enabled) {
        this.states[action] = "off";
        continue;
      }
      if (!accelerator) {
        this.states[action] = "unassigned";
        continue;
      }
      if (this.paused) {
        this.states[action] = "paused";
        continue;
      }
      try {
        const ok = globalShortcut.register(accelerator, () => void this.run(action));
        if (ok) this.registered.push(accelerator);
        this.states[action] = ok ? "active" : "in-use";
      } catch {
        this.states[action] = "invalid";
      }
    }
  }

  private async run(action: WindowAction) {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.perform(action);
    } finally {
      this.busy = false;
    }
  }

  private async perform(action: WindowAction) {
    const step = this.config?.opacityStep ?? 10;
    switch (action) {
      case "pin": {
        const result = await this.backend<TargetWindow>({ type: "window.togglePin" });
        if (!result.ok) return this.osd.show("error", result.error.message);
        return this.osd.show(result.data.pinned ? "pin" : "unpin", result.data.pinned ? "Pinned on top" : "Unpinned", result.data);
      }
      case "opacityUp":
      case "opacityDown": {
        const delta = action === "opacityUp" ? step : -step;
        const result = await this.backend<TargetWindow>({ type: "window.adjustOpacity", payload: { delta } });
        if (!result.ok) return this.osd.show("error", result.error.message);
        return this.osd.show("opacity", `Opacity ${result.data.opacity}%`, result.data, result.data.opacity);
      }
      case "reset": {
        const result = await this.backend<TargetWindow>({ type: "window.reset" });
        if (!result.ok) return this.osd.show("error", result.error.message);
        return this.osd.show("reset", "Window reset", result.data);
      }
      case "screenshot": {
        const result = await this.backend<{ window: TargetWindow; png: string; width: number; height: number }>({ type: "window.screenshot" }, 20_000);
        if (!result.ok) return this.osd.show("error", result.error.message);
        clipboard.writeImage(nativeImage.createFromBuffer(Buffer.from(result.data.png, "base64")));
        return this.osd.show("image", `Screenshot copied · ${result.data.width}×${result.data.height}`, result.data.window);
      }
      case "copyText": {
        // Remember the target before showing anything, then report progress.
        const target = await this.backend<TargetWindow>({ type: "window.info" });
        if (!target.ok) return this.osd.show("error", target.error.message);
        this.osd.show("busy", "Reading text...", target.data, undefined, 30_000);
        const result = await this.backend<{ text: string; source: "ui" | "ocr" }>({ type: "window.copyText", payload: { handle: target.data.handle } }, 50_000);
        if (!result.ok) return this.osd.show("error", result.error.message, target.data);
        clipboard.writeText(result.data.text);
        const count = result.data.text.length.toLocaleString();
        return this.osd.show("text", `Text copied · ${count} chars${result.data.source === "ocr" ? " (OCR)" : ""}`, target.data);
      }
    }
  }
}

/** Small badge shown over the target window; never takes focus. */
class Osd {
  private win: BrowserWindow | null = null;
  private hideTimer: NodeJS.Timeout | null = null;
  private ready: Promise<void> | null = null;

  constructor(private hideFromCapture: () => boolean) {}

  async show(icon: Icon, message: string, target?: TargetWindow, percent?: number, durationMs = 1400) {
    const win = this.ensure();
    await this.ready;
    if (win.isDestroyed()) return;
    const width = 320;
    const height = 64;
    const area = this.placement(target, width, height);
    win.setBounds({ x: area.x, y: area.y, width, height });
    win.setContentProtection(this.hideFromCapture());
    await win.webContents.executeJavaScript(`render(${JSON.stringify(icon)}, ${JSON.stringify(message)}, ${percent ?? "null"})`).catch(() => undefined);
    if (!win.isVisible()) win.showInactive();
    win.setAlwaysOnTop(true, "screen-saver");
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      if (!win.isDestroyed()) win.hide();
    }, icon === "error" ? Math.max(durationMs, 3200) : durationMs);
  }

  destroy() {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
  }

  private placement(target: TargetWindow | undefined, width: number, height: number) {
    if (target && target.width > 0) {
      // Window rectangles come from the service in physical pixels.
      const rect = screen.screenToDipRect(null, { x: target.x, y: target.y, width: target.width, height: target.height });
      const display = screen.getDisplayMatching(rect).workArea;
      const x = Math.round(rect.x + rect.width / 2 - width / 2);
      const y = Math.round(rect.y + 28);
      return {
        x: Math.min(Math.max(x, display.x + 8), display.x + display.width - width - 8),
        y: Math.min(Math.max(y, display.y + 8), display.y + display.height - height - 8)
      };
    }
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    return { x: Math.round(display.x + display.width / 2 - width / 2), y: display.y + 40 };
  }

  private ensure() {
    if (this.win && !this.win.isDestroyed()) return this.win;
    const win = new BrowserWindow({
      width: 320,
      height: 64,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
    });
    win.setIgnoreMouseEvents(true);
    win.setVisibleOnAllWorkspaces(true);
    this.ready = win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(OSD_HTML)}`).catch(() => undefined);
    this.win = win;
    return win;
  }
}

const ICONS: Record<Icon, string> = {
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  unpin: '<path d="M12 17v5"/><path d="M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89"/><path d="m2 2 20 20"/><path d="M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11"/>',
  opacity: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
  text: '<path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  reset: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  error: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  busy: '<path d="M21 12a9 9 0 1 1-6.22-8.56"/>'
};

const OSD_HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>
  html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; font-family: "Segoe UI Variable", "Segoe UI", sans-serif; user-select: none; }
  .pill { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); display: flex; align-items: center; gap: 10px; max-width: 300px;
    padding: 10px 16px; border-radius: 999px; background: rgba(17, 19, 30, .92); color: #f8fafc; border: 1px solid rgba(255,255,255,.12);
    box-shadow: 0 8px 28px rgba(0,0,0,.35); font-size: 14px; font-weight: 600; white-space: nowrap; animation: pop .14s ease-out; }
  .pill.error { background: rgba(60, 14, 14, .94); border-color: rgba(248,113,113,.4); }
  svg { width: 18px; height: 18px; flex: none; stroke: #ff9a1f; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .error svg { stroke: #f87171; }
  .busy svg { animation: spin .8s linear infinite; }
  .text { overflow: hidden; text-overflow: ellipsis; }
  .bar { width: 56px; height: 6px; border-radius: 3px; background: rgba(255,255,255,.15); overflow: hidden; flex: none; }
  .bar i { display: block; height: 100%; background: #ff9a1f; border-radius: 3px; }
  @keyframes pop { from { opacity: 0; transform: translate(-50%, -40%); } }
  @keyframes spin { to { transform: rotate(360deg); } }
</style></head><body><div id="pill" class="pill"></div>
<script>
  const ICONS = ${JSON.stringify(ICONS)};
  function render(icon, message, percent) {
    const pill = document.getElementById("pill");
    pill.className = "pill " + icon;
    const bar = typeof percent === "number" ? '<span class="bar"><i style="width:' + percent + '%"></i></span>' : "";
    pill.innerHTML = '<svg viewBox="0 0 24 24">' + ICONS[icon] + '</svg><span class="text"></span>' + bar;
    pill.querySelector(".text").textContent = message;
    pill.style.animation = "none"; void pill.offsetWidth; pill.style.animation = "";
  }
</script></body></html>`;
