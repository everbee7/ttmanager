import { desktopCapturer, screen, session, webContents, type DesktopCapturerSource } from "electron";

type Grant = { sources: DesktopCapturerSource[]; audio: boolean; expires: number };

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
      const source = grant && grant.expires >= Date.now() ? grant.sources.shift() : undefined;
      if (sender && (!source || !grant?.sources.length)) this.grants.delete(sender.id);
      if (!grant || !source) {
        // No stream: the page's request is refused.
        try { callback({}); } catch { /* refused */ }
        return;
      }
      callback({ video: source, ...(grant.audio && request.audioRequested ? { audio: "loopback" as const } : {}) });
    });
  }

  /**
   * Lets one window capture one display (and the computer's sound) once, within
   * the next seconds. With several displays, the window asks once for each and
   * gets them in the order given here.
   */
  async grant(webContentsId: number, display: number | null | number[], audio: boolean) {
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });
    const granted = (Array.isArray(display) ? display : [display]).map((displayId) => {
      const wanted = String(displayId ?? screen.getPrimaryDisplay().id);
      const source = sources.find((item) => item.display_id === wanted) ?? (sources.length === 1 || displayId === null ? sources[0] : undefined);
      if (!source) throw new Error("Couldn't find that screen");
      return source;
    });
    this.grants.set(webContentsId, { sources: granted, audio, expires: Date.now() + 20_000 });
  }

  revoke(webContentsId: number) {
    this.grants.delete(webContentsId);
  }
}
