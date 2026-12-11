import { desktopCapturer, screen, session, webContents, type DesktopCapturerSource } from "electron";

type Grant = { source: DesktopCapturerSource; audio: boolean; expires: number };

/**
 * Screen and computer-sound capture for the app's own windows. A page may only
 * capture after the main process has granted it a source, and each grant is
 * used once: nothing in the app can start capturing on its own.
 */
export class DisplayMedia {
  private grants = new Map<number, Grant>();
  private installed = false;

  install() {
    if (this.installed) return;
    this.installed = true;
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      const sender = request.frame ? webContents.fromFrame(request.frame) : null;
      const grant = sender ? this.grants.get(sender.id) : undefined;
      if (sender) this.grants.delete(sender.id);
      if (!grant || grant.expires < Date.now()) {
        // No stream: the page's request is refused.
        try { callback({}); } catch { /* refused */ }
        return;
      }
      callback({ video: grant.source, ...(grant.audio && request.audioRequested ? { audio: "loopback" as const } : {}) });
    });
  }

  /** Lets one window capture one display (and the computer's sound) once, within the next seconds. */
  async grant(webContentsId: number, displayId: number | null, audio: boolean) {
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });
    const wanted = String(displayId ?? screen.getPrimaryDisplay().id);
    const source = sources.find((item) => item.display_id === wanted) ?? (sources.length === 1 || displayId === null ? sources[0] : undefined);
    if (!source) throw new Error("Couldn't find that screen");
    this.grants.set(webContentsId, { source, audio, expires: Date.now() + 20_000 });
  }

  revoke(webContentsId: number) {
    this.grants.delete(webContentsId);
  }
}
