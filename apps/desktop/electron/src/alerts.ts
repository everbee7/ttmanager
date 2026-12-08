import { BrowserWindow, shell } from "electron";

export type AlertTone = "primary" | "secondary" | "danger";
export type AlertAction = { id: string; label: string; tone: AlertTone };
export type AlertSpec = {
  key: string;
  eyebrow: string;
  kind: string;
  title: string;
  body: string;
  meta?: string;
  status?: string;
  mark?: string;
  actions: AlertAction[];
  /** When false the window cannot be closed except through an action. */
  closable: boolean;
  beeps?: number;
};
export type AlertContext = {
  iconPath: () => string;
  hideFromCapture: () => boolean;
  isQuitting: () => boolean;
};

const ACTION_SCHEME = "ttmanager-alarm://";

/**
 * Frameless, always-on-top alert windows shared by every reminder type.
 * With "hide from screen sharing" on, windows use Windows display affinity
 * (WDA_EXCLUDEFROMCAPTURE), so they stay visible to you but are left out of
 * screen shares, recordings and screenshots.
 */
export class AlertWindows {
  private windows = new Map<string, BrowserWindow>();

  constructor(private ctx: AlertContext) {}

  has(key: string) {
    const win = this.windows.get(key);
    return Boolean(win && !win.isDestroyed());
  }

  show(spec: AlertSpec, onAction: (actionId: string) => void | Promise<void>) {
    const existing = this.windows.get(spec.key);
    if (existing && !existing.isDestroyed()) {
      this.attention(existing, spec.beeps ?? 1);
      return;
    }
    const alarm = new BrowserWindow({
      width: 540,
      height: alertHeight(spec.body),
      resizable: false,
      frame: false,
      maximizable: false,
      minimizable: true,
      alwaysOnTop: true,
      skipTaskbar: false,
      show: false,
      title: "TT Manager Alarm",
      icon: this.ctx.iconPath(),
      backgroundColor: "#0b0d16",
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
    });
    this.windows.set(spec.key, alarm);
    alarm.setMenu(null);
    alarm.setContentProtection(this.ctx.hideFromCapture());
    alarm.setAlwaysOnTop(true, "screen-saver");
    alarm.on("close", (event) => {
      if (this.ctx.isQuitting() || this.windows.get(spec.key) !== alarm) return;
      if (!spec.closable) {
        event.preventDefault();
        this.attention(alarm, 1);
        return;
      }
      this.windows.delete(spec.key);
      void onAction("close");
    });
    alarm.on("closed", () => {
      if (this.windows.get(spec.key) === alarm) this.windows.delete(spec.key);
    });
    alarm.webContents.on("will-navigate", (event, url) => {
      if (!url.startsWith(ACTION_SCHEME)) return;
      event.preventDefault();
      void onAction(new URL(url).hostname);
    });
    alarm.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    void alarm.loadURL(alertHtmlURL(spec)).then(() => {
      if (alarm.isDestroyed()) return;
      this.attention(alarm, spec.beeps ?? 1);
    });
  }

  focus(key: string) {
    const alarm = this.windows.get(key);
    if (alarm && !alarm.isDestroyed()) this.attention(alarm, 1);
  }

  close(key: string) {
    const alarm = this.windows.get(key);
    this.windows.delete(key);
    if (alarm && !alarm.isDestroyed()) {
      alarm.removeAllListeners("close");
      alarm.close();
    }
  }

  /** Re-apply the capture setting to windows that are already open. */
  applyCaptureProtection() {
    const hide = this.ctx.hideFromCapture();
    for (const alarm of this.windows.values()) {
      if (!alarm.isDestroyed()) alarm.setContentProtection(hide);
    }
  }

  private attention(alarm: BrowserWindow, beeps: number) {
    alarm.show();
    // Windows ignores display affinity set while the window is still hidden,
    // so (re)apply it once the window is on screen.
    alarm.setContentProtection(this.ctx.hideFromCapture());
    alarm.focus();
    alarm.flashFrame(true);
    for (let i = 0; i < Math.max(1, beeps); i++) setTimeout(() => shell.beep(), i * 450);
  }
}

/** Size the window to the message: no message, a short one, or a long task note. */
function alertHeight(body: string) {
  const text = body.trim();
  if (!text) return 330;
  const lines = text.split(/\r?\n/).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 58)), 0);
  return Math.min(560, 360 + Math.min(lines, 9) * 21);
}

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char] ?? char));
}

/** Task content is HTML from the rich text editor; alarms show plain text. */
export function richTextToPlain(content: string) {
  const trimmed = content.trim();
  if (!trimmed.includes("<")) return trimmed;
  return trimmed
    .replace(/<\/p>\s*<\/li>/gi, "</li>")
    .replace(/<li[^>]*data-checked="true"[^>]*>/gi, "\n[x] ")
    .replace(/<li[^>]*data-checked="false"[^>]*>/gi, "\n[ ] ")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<br\s*\/?>|<\/(p|div|h[1-6]|blockquote|pre)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function alertHtmlURL(spec: AlertSpec) {
  const buttons = spec.actions
    .map((action, index) => `<button class="${action.tone}${index === 0 && spec.actions.length % 2 === 1 ? " wide" : ""}" onclick="location.href='${ACTION_SCHEME}${encodeURIComponent(action.id)}'">${escapeHtml(action.label)}</button>`)
    .join("");
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
  <title>TT Manager Alarm</title>
  <style>
    /* The alarm must stay usable even when the browser's built-in styles are missing. */
    head, title, meta, style, script { display: none; }
    main, div, h1 { display: block; }
    button { text-align: center; }
    * { box-sizing: border-box; }
    html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; font-family: "Segoe UI Variable", "Segoe UI", sans-serif; color: #f8fafc;
      background: radial-gradient(circle at top left, rgba(255, 153, 0, .22), transparent 34%), #0b0d16; display: grid; place-items: center; }
    .card { width: calc(100% - 28px); height: calc(100% - 28px); border: 1px solid rgba(255,255,255,.12); border-radius: 16px;
      background: linear-gradient(180deg, rgba(28,32,48,.96), rgba(12,14,24,.98)); box-shadow: 0 24px 80px rgba(0,0,0,.48), inset 0 1px 0 rgba(255,255,255,.08);
      padding: 22px; display: flex; flex-direction: column; overflow: hidden; }
    .top { display: flex; align-items: center; gap: 12px; -webkit-app-region: drag; }
    .mark { width: 42px; height: 42px; border-radius: 13px; background: linear-gradient(135deg, #ffb000, #ff6b00); display: grid; place-items: center;
      color: #111827; font-weight: 900; font-size: 20px; box-shadow: 0 12px 30px rgba(255, 136, 0, .28); }
    .eyebrow { color: #facc15; font-size: 12px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }
    h1 { flex: 0 0 auto; margin: 16px 0 0; font-size: 23px; line-height: 1.22; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .body { margin-top: 12px; padding: 14px; border: 1px solid rgba(148,163,184,.18); border-radius: 14px; background: rgba(2,6,23,.42); color: #cbd5e1;
      font-size: 14px; line-height: 1.5; flex: 0 1 auto; min-height: 0; overflow: hidden; white-space: pre-wrap; }
    .spacer { flex: 1; }
    .top, .meta, .actions { flex: 0 0 auto; }
    .meta { margin-top: 12px; display: flex; justify-content: space-between; gap: 10px; color: #94a3b8; font-size: 12px; }
    .actions { margin-top: 16px; display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    button { border: 0; border-radius: 12px; min-height: 44px; font: inherit; font-weight: 800; cursor: pointer; -webkit-app-region: no-drag; }
    .wide { grid-column: 1 / -1; min-height: 50px; }
    .primary { background: linear-gradient(135deg, #ffb000, #ff8700); color: #111827; }
    .secondary { background: rgba(148,163,184,.12); color: #e2e8f0; border: 1px solid rgba(148,163,184,.2); }
    .danger { background: rgba(239,68,68,.16); color: #fecaca; border: 1px solid rgba(239,68,68,.28); }
    button:focus { outline: 2px solid #facc15; outline-offset: 2px; }
  </style>
</head>
<body>
  <main class="card">
    <div class="top">
      <div class="mark">${escapeHtml(spec.mark ?? "!")}</div>
      <div>
        <div class="eyebrow">${escapeHtml(spec.eyebrow)}</div>
        <div style="color:#94a3b8;font-size:13px;margin-top:2px;">${escapeHtml(spec.kind)}</div>
      </div>
    </div>
    <h1>${escapeHtml(spec.title)}</h1>
    ${spec.body.trim() ? `<div class="body">${escapeHtml(spec.body)}</div>` : ""}
    <div class="spacer"></div>
    <div class="meta"><span>${escapeHtml(spec.meta ?? "")}</span><span>${escapeHtml(spec.status ?? "")}</span></div>
    <div class="actions">${buttons}</div>
  </main>
  <script>document.querySelector("button")?.focus();</script>
</body>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
