import { app, dialog, shell, type BrowserWindow, type OpenDialogOptions, type SaveDialogOptions } from "electron";
import fs from "node:fs";
import path from "node:path";

type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
type Backend = <T>(request: { type: string; payload?: unknown }) => Promise<ApiResponse<T>>;

export type TransferResult =
  | { status: "saved"; path: string }
  | { status: "restored"; path: string; safetyBackupPath: string }
  | { status: "canceled" }
  | { status: "error"; message: string };

type ExportKind = "json" | "csv" | "backup";

const KINDS: Record<ExportKind, { title: string; label: string; ext: string; filter: string; rpc: string }> = {
  json: { title: "Export TT Manager data", label: "export", ext: "json", filter: "JSON file", rpc: "data.export" },
  csv: { title: "Export tasks and periods as CSV", label: "export", ext: "csv", filter: "CSV file", rpc: "data.export" },
  backup: { title: "Back up TT Manager database", label: "backup", ext: "db", filter: "TT Manager backup", rpc: "data.backup" }
};

/**
 * Export, backup and restore with native file dialogs. The main process picks
 * every path through a dialog the user confirmed; the renderer never passes a
 * filesystem path to write to.
 */
export class DataTransfer {
  private savedPaths = new Set<string>();

  constructor(private window: () => BrowserWindow | null, private backend: Backend) {}

  async save(kind: ExportKind): Promise<TransferResult> {
    const spec = KINDS[kind];
    const options: SaveDialogOptions = {
      title: spec.title,
      buttonLabel: kind === "backup" ? "Save backup" : "Export",
      defaultPath: path.join(this.lastFolder(), defaultFileName(spec.label, spec.ext)),
      filters: [{ name: spec.filter, extensions: [spec.ext] }],
      properties: ["showOverwriteConfirmation", "createDirectory"]
    };
    const parent = this.window();
    const choice = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (choice.canceled || !choice.filePath) return { status: "canceled" };
    const target = ensureExtension(choice.filePath, spec.ext);
    const payload = kind === "backup" ? { path: target } : { format: kind, path: target };
    const response = await this.backend<{ path: string }>({ type: spec.rpc, payload });
    if (!response.ok) return { status: "error", message: response.error.message };
    this.remember(response.data.path);
    return { status: "saved", path: response.data.path };
  }

  async restore(): Promise<TransferResult> {
    const parent = this.window();
    const options: OpenDialogOptions = {
      title: "Restore TT Manager backup",
      defaultPath: this.lastFolder(),
      buttonLabel: "Restore",
      filters: [{ name: "TT Manager backup", extensions: ["db", "json"] }],
      properties: ["openFile"]
    };
    const choice = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    if (choice.canceled || !choice.filePaths[0]) return { status: "canceled" };
    const source = choice.filePaths[0];
    const confirm = {
      type: "warning" as const,
      title: "Restore backup",
      message: "Replace all current data with this backup?",
      detail: `${path.basename(source)}\n\nYour tasks, periods, settings and work log will be replaced. A safety backup of the current data is saved first, so this can be undone.`,
      buttons: ["Restore", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    };
    const answer = parent ? await dialog.showMessageBox(parent, confirm) : await dialog.showMessageBox(confirm);
    if (answer.response !== 0) return { status: "canceled" };
    const response = await this.backend<{ restored: boolean; safetyBackupPath: string }>({ type: "data.restore", payload: { path: source } });
    if (!response.ok) return { status: "error", message: response.error.message };
    this.remember(source);
    this.savedPaths.add(response.data.safetyBackupPath);
    return { status: "restored", path: source, safetyBackupPath: response.data.safetyBackupPath };
  }

  /** Only reveals files this session saved or restored, never arbitrary paths. */
  showInFolder(filePath: string) {
    if (typeof filePath !== "string" || !this.savedPaths.has(filePath)) return false;
    if (fs.existsSync(filePath)) shell.showItemInFolder(filePath);
    else void shell.openPath(path.dirname(filePath));
    return true;
  }

  private remember(filePath: string) {
    this.savedPaths.add(filePath);
    try {
      fs.writeFileSync(prefsPath(), JSON.stringify({ lastFolder: path.dirname(filePath) }));
    } catch {
      // Remembering the folder is a convenience; never fail the export over it.
    }
  }

  private lastFolder() {
    try {
      const saved = JSON.parse(fs.readFileSync(prefsPath(), "utf8"))?.lastFolder;
      if (typeof saved === "string" && fs.existsSync(saved) && fs.statSync(saved).isDirectory()) return saved;
    } catch {
      // No saved folder yet.
    }
    return app.getPath("documents");
  }
}

/** Requests from the renderer must not choose where files are written. */
export function stripRendererPaths(request: { type: string; payload?: unknown }) {
  // Reading or changing other apps' windows is only done by the main process
  // (global hotkeys and the validated windowTools IPC), never by a raw request.
  if (typeof request?.type !== "string" || request.type.startsWith("window.")) return { type: "__blocked", payload: {} };
  if ((request.type === "data.export" || request.type === "data.backup" || request.type === "data.restore") && request.payload && typeof request.payload === "object") {
    if (request.type === "data.restore") return { type: "__blocked", payload: {} };
    const { path: _ignored, ...rest } = request.payload as Record<string, unknown>;
    return { ...request, payload: rest };
  }
  return request;
}

function prefsPath() {
  return path.join(app.getPath("userData"), "file-dialogs.json");
}

function defaultFileName(label: string, ext: string) {
  const now = new Date();
  const pad = (value: number) => value.toString().padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `TT Manager ${label} ${stamp}.${ext}`;
}

function ensureExtension(filePath: string, ext: string) {
  return path.extname(filePath).toLowerCase() === `.${ext}` ? filePath : `${filePath}.${ext}`;
}
