import { z } from "zod";

export const PrioritySchema = z.enum(["urgent", "high", "medium", "low", "none"]);
export const TaskStatusSchema = z.enum(["open", "completed", "archived"]);
export const PeriodStatusSchema = z.enum(["planned", "active", "completed", "skipped"]);
export const RecurrenceFrequencySchema = z.enum(["none", "daily", "weekdays", "weekly", "monthly", "custom"]);
export const RecurrenceEditScopeSchema = z.enum(["this", "following", "series"]);

export const RecurrenceRuleSchema = z.object({
  id: z.string().optional(),
  ownerType: z.enum(["task", "period"]).optional(),
  ownerId: z.string().optional(),
  frequency: RecurrenceFrequencySchema,
  intervalCount: z.number().int().min(1).default(1),
  weekdays: z.array(z.number().int().min(0).max(6)).default([]),
  monthRule: z.string().nullable().default(null),
  startsOn: z.string().nullable().default(null),
  endsOn: z.string().nullable().default(null),
  occurrenceCount: z.number().int().min(1).nullable().default(null)
});

export const TaskSchema = z.object({
  id: z.string(),
  title: z.string().min(1),
  content: z.string().nullable().default(null),
  priority: PrioritySchema,
  typeId: z.string().nullable(),
  dueAtUtc: z.string().nullable(),
  status: TaskStatusSchema,
  stepId: z.string().nullish().transform((value) => value ?? null),
  linkedPeriodIds: z.array(z.string()),
  recurrenceRule: RecurrenceRuleSchema.nullable().default(null),
  createdAtUtc: z.string(),
  updatedAtUtc: z.string()
});

export const TaskTypeSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
  icon: z.string()
});

export const CreateTaskTypeSchema = z.object({
  name: z.string().min(1),
  color: z.string().default("#2563eb"),
  icon: z.string().default("tag")
});

export const UpdateTaskTypeSchema = CreateTaskTypeSchema.partial().extend({
  id: z.string()
});

export const TimePeriodSchema = z.object({
  id: z.string(),
  title: z.string().min(1),
  description: z.string().nullable(),
  startAtUtc: z.string(),
  endAtUtc: z.string(),
  sourceTimezone: z.string(),
  category: z.string(),
  color: z.string(),
  status: PeriodStatusSchema,
  linkedTaskCount: z.number(),
  notes: z.string().nullable()
  ,
  recurrenceRule: RecurrenceRuleSchema.nullable().default(null)
});

export const SMART_STEP_IDS = ["overdue", "today", "planned", "inbox", "done"] as const;
export type SmartStepId = (typeof SMART_STEP_IDS)[number];

export const BoardStepSchema = z.object({
  id: z.string(),
  label: z.string(),
  hint: z.string().default(""),
  color: z.string(),
  kind: z.enum(["smart", "custom"]),
  hidden: z.boolean().default(false)
});

export const DEFAULT_BOARD_STEPS: z.infer<typeof BoardStepSchema>[] = [
  { id: "overdue", label: "Overdue", hint: "Due date has passed", color: "#dd2c22", kind: "smart", hidden: false },
  { id: "today", label: "Today", hint: "Due today or urgent", color: "#ffc61a", kind: "smart", hidden: false },
  { id: "planned", label: "Planned", hint: "Scheduled or linked work", color: "#ff8c00", kind: "smart", hidden: false },
  { id: "inbox", label: "Inbox", hint: "No schedule yet", color: "#9aa1b9", kind: "smart", hidden: false },
  { id: "done", label: "Done", hint: "Completed work", color: "#22c55e", kind: "smart", hidden: false }
];

export const AppSettingsSchema = z.object({
  theme: z.enum(["light", "dark", "system"]),
  defaultTimezone: z.string(),
  startWithWindows: z.boolean(),
  minimizeToTray: z.boolean(),
  closeToTray: z.boolean(),
  snapIntervalMinutes: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(30), z.literal(60)]),
  timeFormat: z.enum(["12h", "24h"]),
  notificationsEnabled: z.boolean(),
  periodNotifications: z.boolean(),
  taskNotifications: z.boolean(),
  quietHoursEnabled: z.boolean(),
  quietHoursStart: z.string(),
  quietHoursEnd: z.string(),
  defaultSnoozeMinutes: z.number().int().min(5),
  boardSteps: z.array(BoardStepSchema).nullish().transform((value) => value?.length ? value : DEFAULT_BOARD_STEPS),
  intervalReminders: z.array(z.lazy(() => IntervalReminderSchema)).nullish().transform((value) => value ?? []),
  hideAlertsFromCapture: z.boolean().default(true),
  activityTrackingEnabled: z.boolean().default(true),
  activityIdleMinutes: z.number().int().default(10),
  windowTools: z.lazy(() => WindowToolsSchema).optional().transform((value) => value ?? DEFAULT_WINDOW_TOOLS),
  showWeeklyPlan: z.boolean().default(false),
  /** Null until the list is changed for the first time. */
  worldClocks: z.array(z.object({ id: z.string(), zone: z.string(), label: z.string().default("") })).nullish().transform((value) => value ?? null)
});
export type WorldClock = { id: string; zone: string; label: string };

export const WINDOW_ACTIONS = ["pin", "clickThrough", "opacityUp", "opacityDown", "reset", "copyText", "screenshot", "regionText", "regionShot", "pinShot", "colorPick", "clipHistory", "newNote", "toggleNotes", "showApp", "recordScreen", "recordAudio", "recordPause", "transcribe", "liveCaptions", "lockApp", "showNotes", "hideNotes", "qrScan", "authenticator"] as const;
export type WindowAction = (typeof WINDOW_ACTIONS)[number];

export const COLOR_FORMATS = ["hex", "rgb", "hsl"] as const;
export type ColorFormat = (typeof COLOR_FORMATS)[number];

export const WindowToolsSchema = z.object({
  version: z.number().int().default(8),
  enabled: z.boolean(),
  opacityStep: z.number().int(),
  hotkeys: z.object({
    pin: z.string().default(""),
    clickThrough: z.string().default(""),
    opacityUp: z.string().default(""),
    opacityDown: z.string().default(""),
    reset: z.string().default(""),
    copyText: z.string().default(""),
    screenshot: z.string().default(""),
    regionText: z.string().default(""),
    regionShot: z.string().default(""),
    pinShot: z.string().default(""),
    colorPick: z.string().default(""),
    clipHistory: z.string().default(""),
    newNote: z.string().default(""),
    toggleNotes: z.string().default(""),
    showApp: z.string().default(""),
    recordScreen: z.string().default(""),
    recordAudio: z.string().default(""),
    recordPause: z.string().default(""),
    transcribe: z.string().default(""),
    liveCaptions: z.string().default(""),
    lockApp: z.string().default(""),
    showNotes: z.string().default(""),
    hideNotes: z.string().default(""),
    qrScan: z.string().default(""),
    authenticator: z.string().default("")
  }),
  colorFormat: z.enum(COLOR_FORMATS).default("hex"),
  hideFromCapture: z.boolean().default(true),
  clipboardHistory: z.boolean().default(true)
});

export const DEFAULT_WINDOW_TOOLS: z.infer<typeof WindowToolsSchema> = {
  version: 9,
  enabled: true,
  opacityStep: 10,
  hotkeys: {
    pin: "Ctrl+Alt+T", clickThrough: "Ctrl+Alt+G", opacityUp: "Ctrl+Alt+=", opacityDown: "Ctrl+Alt+-", reset: "Ctrl+Alt+0",
    copyText: "Ctrl+Alt+C", screenshot: "Ctrl+Alt+P", regionText: "Ctrl+Alt+X", regionShot: "Ctrl+Alt+Z", pinShot: "Ctrl+Alt+F",
    colorPick: "Ctrl+Alt+I", clipHistory: "Ctrl+Alt+V", newNote: "Ctrl+Alt+N", toggleNotes: "", showApp: "Ctrl+Alt+M",
    recordScreen: "Ctrl+Alt+R", recordAudio: "Ctrl+Alt+U", recordPause: "Ctrl+Alt+B", transcribe: "Ctrl+Alt+J", liveCaptions: "Ctrl+Alt+L",
    lockApp: "Ctrl+Alt+K", showNotes: "Alt+S", hideNotes: "Alt+H",
    qrScan: "Ctrl+Alt+Q", authenticator: "Ctrl+Alt+Y"
  },
  colorFormat: "hex",
  hideFromCapture: true,
  clipboardHistory: true
};

export const IntervalReminderSchema = z.object({
  id: z.string(),
  title: z.string(),
  message: z.string().default(""),
  intervalMinutes: z.number().int().min(1),
  maxIntervalMinutes: z.number().int().min(0).default(0),
  enabled: z.boolean(),
  onlyWhenActive: z.boolean().default(true),
  activeStart: z.string().default(""),
  activeEnd: z.string().default(""),
  days: z.array(z.number().int().min(0).max(6)).nullish().transform((value) => value ?? [])
});

export const ActivitySessionSchema = z.object({
  id: z.string(),
  startUtc: z.string(),
  endUtc: z.string()
});

export const CreateTaskSchema = z.object({
  title: z.string().min(1),
  content: z.string().nullable().default(null),
  priority: PrioritySchema.default("none"),
  typeId: z.string().nullable().default(null),
  dueAtUtc: z.string().nullable().default(null),
  stepId: z.string().nullable().optional(),
  linkedPeriodIds: z.array(z.string()).default([]),
  recurrenceRule: RecurrenceRuleSchema.nullable().default(null)
});

export const CreatePeriodSchema = z.object({
  title: z.string().min(1),
  description: z.string().nullable().default(null),
  startAtUtc: z.string(),
  endAtUtc: z.string(),
  sourceTimezone: z.string(),
  category: z.string().default("Work"),
  color: z.string().default("#2563eb"),
  notes: z.string().nullable().default(null),
  recurrenceRule: RecurrenceRuleSchema.nullable().default(null)
});

export const UpdateTaskSchema = CreateTaskSchema.partial().extend({
  id: z.string(),
  recurrenceEditScope: RecurrenceEditScopeSchema.optional()
});

export const UpdatePeriodSchema = CreatePeriodSchema.partial().extend({
  id: z.string(),
  recurrenceEditScope: RecurrenceEditScopeSchema.optional()
});

export const LinkTaskPeriodSchema = z.object({
  taskId: z.string(),
  periodId: z.string()
});

export const NotificationHistorySchema = z.object({
  id: z.string(),
  ownerType: z.enum(["task", "period"]),
  ownerId: z.string(),
  title: z.string(),
  sentAtUtc: z.string(),
  eventType: z.string()
});

export const SnapshotSchema = z.object({
  nowUtc: z.string(),
  settings: AppSettingsSchema,
  taskTypes: z.array(TaskTypeSchema).nullish().transform((value) => value ?? []),
  tasks: z.array(TaskSchema).nullish().transform((value) => value ?? []),
  periods: z.array(TimePeriodSchema).nullish().transform((value) => value ?? []),
  notificationHistory: z.array(NotificationHistorySchema).nullish().transform((value) => value ?? [])
});

export const DailyTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  periodCount: z.number(),
  createdAtUtc: z.string()
});

export type Task = z.infer<typeof TaskSchema>;
export type TaskType = z.infer<typeof TaskTypeSchema>;
export type CreateTaskTypeInput = z.infer<typeof CreateTaskTypeSchema>;
export type UpdateTaskTypeInput = z.infer<typeof UpdateTaskTypeSchema>;
export type TimePeriod = z.infer<typeof TimePeriodSchema>;
export type RecurrenceRule = z.infer<typeof RecurrenceRuleSchema>;
export type AppSettings = z.infer<typeof AppSettingsSchema>;
export type BoardStep = z.infer<typeof BoardStepSchema>;
export type IntervalReminder = z.infer<typeof IntervalReminderSchema>;
export type WindowToolsSettings = z.infer<typeof WindowToolsSchema>;
export type HotkeyState = "active" | "unassigned" | "in-use" | "invalid" | "off" | "paused";
export type WindowToolsState = { hotkeys: Record<WindowAction, HotkeyState> };

/** What a screen overlay is being used for. */
export type OverlayMode = "text" | "shot" | "pin" | "color" | "record" | "qr";
/** One screen's frozen picture, sent to its overlay window. Pixels are BGRA. */
/** `screens` is set when the picture joins several displays: where each one sits in the window, the pointer's first. */
export type OverlayFrame = { session: number; mode: OverlayMode; width: number; height: number; scale: number; screens?: Array<{ x: number; y: number; width: number; height: number }>; record?: OverlayRecord; pixels: Uint8Array };
type OverlayBox = { x: number; y: number; width: number; height: number };
/** What the area picker of the recorder starts from. Boxes are in pixels of the frozen picture. */
export type OverlayRecord = { mic: boolean; systemAudio: boolean; windows: OverlayBox[]; last: OverlayBox | null };
/** What to do with an edited screenshot. */
export type ShotAction = "copy" | "save" | "pin" | "text";
/** What to do with a QR code that was read. */
export type QrAction = "copy" | "open" | "add";
export type OverlayResult =
  | { kind: "cancel" }
  | { kind: "region"; x: number; y: number; width: number; height: number; action?: ShotAction; record?: { mic: boolean; systemAudio: boolean } }
  | { kind: "image"; action: ShotAction; x: number; y: number; width: number; height: number; png: Uint8Array }
  | { kind: "qr"; action: QrAction; text: string; x: number; y: number; width: number; height: number }
  | { kind: "color"; r: number; g: number; b: number; keepOpen: boolean };

/** An account in the authenticator, with its code of the moment. `until` is when the code runs out, 0 for one that counts. */
export type OtpView = { id: string; issuer: string; account: string; kind: "totp" | "hotp"; digits: number; period: number; pinned: boolean; code: string; until: number };
export type OtpState = { status: "ready" | "locked" | "broken"; accounts: OtpView[] };
export type OtpAdded = { added: number; already: number };
export type OtpAccountInput = { issuer: string; account: string; secret: string; kind: "totp" | "hotp"; algorithm: "SHA1" | "SHA256" | "SHA512"; digits: number; period: number };

/** The internet connection. `ms` is how long an answer took, null when none came. */
export type NetSettings = { enabled: boolean; everySeconds: number; showIp: boolean; alert: boolean };
export type NetSample = { at: number; ms: number | null };
export type NetOutage = { from: number; to: number | null };
export type NetDay = { day: string; upMs: number; downMs: number; drops: number; sum: number; count: number; max: number };
export type NetState = { settings: NetSettings; status: "off" | "checking" | "online" | "offline"; ms: number | null; /** An answer that takes this long is slow for this connection. */ slowMs: number; since: number; ip: string; country: string; today: NetDay; recent: NetSample[] };
export type NetDetails = { samples: NetSample[]; outages: NetOutage[]; days: NetDay[] };

export const NOTE_COLORS = ["yellow", "orange", "red", "pink", "purple", "blue", "teal", "green", "lime", "brown", "gray", "white"] as const;
/** One of the named papers, or a colour of the user's own written "#rrggbb". */
export type NoteColor = (typeof NOTE_COLORS)[number] | `#${string}`;
/** A tag the user puts on notes to sort them: a status ("To do", "Done") or a kind ("Email template"). */
export const LABEL_COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];
export type NoteLabel = { id: string; name: string; color: LabelColor };
/** The notes on the desktop as a whole. */
/** `hidden`: none of them shows. `closed`: the ones closed one by one. */
export type DesktopNotes = { count: number; hidden: boolean; closed: string[] };
/** A note. `sticky` ones are also shown as small windows on the desktop. */
export type Note = {
  id: string;
  /** Optional: without one, the first line of the text stands in. */
  title: string;
  content: string;
  color: NoteColor;
  /** Ids of the labels on the note. */
  labels: string[];
  pinned: boolean;
  sticky: boolean;
  onTop: boolean;
  /** Rolled up: on the desktop only its title bar shows. */
  collapsed: boolean;
  createdAtUtc: string;
  updatedAtUtc: string;
  deletedAtUtc: string | null;
};
export type NotePatch = Partial<Pick<Note, "title" | "content" | "color" | "labels" | "pinned" | "sticky" | "onTop" | "collapsed">>;
/** One line of a weekly plan (`date` is that week's Monday) or of a daily plan. Times are HH:mm or "". */
export type PlanScope = "week" | "day";
export type PlanItem = {
  id: string;
  scope: PlanScope;
  date: string;
  text: string;
  done: boolean;
  startTime: string;
  endTime: string;
  position: number;
  createdAtUtc: string;
  updatedAtUtc: string;
  doneAtUtc: string | null;
};
export type PlanItemInput = Pick<PlanItem, "scope" | "date" | "text"> & Partial<Pick<PlanItem, "startTime" | "endTime">>;
export type PlanItemPatch = { id: string } & Partial<Pick<PlanItem, "text" | "done" | "date" | "startTime" | "endTime">>;
/** Screen and audio recording. */
export type RecordingKind = "screen" | "audio";
export type RecorderSettings = {
  /** Where recordings are saved; "" means the Videos folder. */
  folder: string;
  mic: boolean;
  /** "" is the default microphone. */
  micDeviceId: string;
  systemAudio: boolean;
  countdown: boolean;
  quality: "standard" | "high";
  fps: 30 | 60;
  /** The area of the last screen recording, on the desktop; offered again in the picker. */
  lastArea: { x: number; y: number; width: number; height: number } | null;
};
export type TranscriptSource = "mic" | "system" | "both";
export type TranscriptionSettings = {
  /** Keep listening and start a transcript whenever someone speaks. */
  auto: boolean;
  source: TranscriptSource;
  /** A language code such as "en", or "auto". */
  language: string;
  /** Show the live captions panel at the side of the screen. */
  overlay: boolean;
};
export type MediaSettings = { recorder: RecorderSettings; transcription: TranscriptionSettings };
export const DEFAULT_MEDIA_SETTINGS: MediaSettings = {
  recorder: { folder: "", mic: true, micDeviceId: "", systemAudio: true, countdown: true, quality: "standard", fps: 30, lastArea: null },
  transcription: { auto: false, source: "mic", language: "auto", overlay: true }
};
export type RecorderStatus = "idle" | "picking" | "countdown" | "recording" | "paused" | "saving";
/** `elapsedMs` was true at `updatedAtMs`; while recording it keeps growing from there. */
export type RecorderState = { status: RecorderStatus; kind: RecordingKind | null; elapsedMs: number; updatedAtMs: number; micMuted: boolean; hasMic: boolean };
export type RecordingFile = { path: string; name: string; kind: "video" | "audio"; size: number; modifiedAtMs: number };
/** What the recording window is asked to capture. `crop` is in screen pixels of the captured display. */
export type RecorderJob = {
  kind: RecordingKind;
  crop: { x: number; y: number; width: number; height: number } | null;
  /**
   * An area that reaches over several displays: what to take from each display
   * (in that display's own pixels) and where it goes in the recorded picture.
   */
  parts?: Array<{ crop: { x: number; y: number; width: number; height: number }; x: number; y: number }>;
  /** The size of the recorded picture when it is put together from parts. */
  size?: { width: number; height: number };
  mic: boolean;
  micDeviceId: string;
  systemAudio: boolean;
  countdownSeconds: number;
  fps: number;
  quality: "standard" | "high";
  /** Development only: record a moving test picture and a test tone instead of the screen and the microphone. */
  test?: boolean;
};
/** The app's own lock. `waitMs`: wrong PINs were tried, and no new try is taken before that long. */
/** Where the app stands with updates from the update server, and whether this copy serves them. */
export type UpdateStatus = {
  version: string;
  kind: "installed" | "portable" | "dev";
  server: string;
  defaultServer: string;
  auto: boolean;
  state: "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "offline" | "error";
  latest: string | null;
  progress: number;
  message: string;
  checkedAtMs: number | null;
  local: boolean;
  serving: { on: boolean; running: boolean; folder: string; port: number; addresses: string[]; version: string | null; error: string };
};
/** Claude: rewriting text and chats. */
export type AiTool = "humanize" | "simplify";
export type AiRewriteOptions = { tone?: string; length?: string; level?: string };
export type AiProxyMode = "system" | "direct" | "custom";
export type AiProxyScheme = "http" | "https" | "socks5";
export type AiAssistant = { id: string; name: string; instructions: string; builtIn: boolean; changed: boolean };
export type AiState = {
  hasKey: boolean;
  keyEnd: string;
  model: string;
  proxy: { mode: AiProxyMode; scheme: AiProxyScheme; address: string; username: string; hasPassword: boolean };
  assistants: AiAssistant[];
};
export type AiSet = { key?: string; model?: string; proxy?: { mode?: AiProxyMode; scheme?: AiProxyScheme; address?: string; username?: string; password?: string } };
export type AiMessage = { id: string; role: "user" | "assistant"; text: string; atMs: number; end?: "stopped" | "cut" | "refused" };
export type AiChatInfo = { id: string; title: string; assistantId: string; updatedAtMs: number };
export type AiChat = AiChatInfo & { messages: AiMessage[] };
export type AiResult = { status: "done" | "stopped" | "cut" | "refused" | "error"; text: string; message?: string };
export type LockState = { hasPin: boolean; locked: boolean; waitMs: number };
/** A video opened in the video editor. */
export type VideoFile = { path: string; name: string; size: number; modifiedAtMs: number };
export type RecorderCommand = "pause" | "resume" | "stop" | "discard" | "toggleMic" | "restart";
export type RecorderEvent =
  | { type: "state"; status: "countdown" | "recording" | "paused" | "saving"; elapsedMs: number; micMuted: boolean; hasMic: boolean }
  | { type: "error"; message: string };

/** Speech to text. */
export type TranscriptSegment = { id: number; atUtc: string; offsetMs: number; text: string };
export type Transcript = {
  id: string;
  title: string;
  source: TranscriptSource | "file";
  language: string;
  startedAtUtc: string;
  endedAtUtc: string | null;
  updatedAtUtc: string;
  segmentCount: number;
  preview: string;
  segments?: TranscriptSegment[];
};
export type TranscriberStatus = "off" | "loading" | "listening" | "hearing" | "paused" | "error";
export type TranscriberState = {
  status: TranscriberStatus;
  /** The transcript being written, if a session is open. */
  sessionId: string | null;
  sessionStartedAtMs: number | null;
  error: string;
  /** A recording being read: 0..1, or null. */
  fileProgress: number | null;
};
/** What the captions panel shows. */
export type CaptionEvent =
  | { type: "show"; startedAtMs: number }
  | { type: "hide" }
  | { type: "state"; status: TranscriberStatus }
  | { type: "partial"; text: string }
  | { type: "final"; text: string }
  | { type: "level"; value: number };
export type ClipEntry = { id: string; kind: "text" | "image"; text: string; preview: string; width: number; height: number; at: number };
export type StickerInfo = { dataUrl: string; width: number; height: number };
export type DataTransferResult =
  | { status: "saved"; path: string }
  | { status: "restored"; path: string; safetyBackupPath: string }
  | { status: "canceled" }
  | { status: "error"; message: string };
export type ActivitySession = z.infer<typeof ActivitySessionSchema>;

export type ReminderRuntimeState = "counting" | "paused" | "snoozed" | "alert" | "off-hours" | "disabled" | "muted";
export type ReminderRuntimeStatus = { id: string; state: ReminderRuntimeState; remainingMs: number; intervalMs: number; /** Paused by hand, until resumed. */ held?: boolean };
export type WorklogStatus = { enabled: boolean; state: "active" | "idle" | "locked" | "off"; idleSeconds: number; sessionStartUtc: string | null; lastInputUtc: string | null };
export type TimerState = { status: "idle" | "running" | "paused" | "finished"; label: string; durationMs: number; remainingMs: number; endsAtMs: number | null; updatedAtMs: number };
export type CreateTaskInput = z.infer<typeof CreateTaskSchema>;
export type CreatePeriodInput = z.infer<typeof CreatePeriodSchema>;
export type UpdateTaskInput = z.infer<typeof UpdateTaskSchema>;
export type UpdatePeriodInput = z.infer<typeof UpdatePeriodSchema>;
export type Snapshot = z.infer<typeof SnapshotSchema>;
export type DailyTemplate = z.infer<typeof DailyTemplateSchema>;
export type NotificationHistory = z.infer<typeof NotificationHistorySchema>;

export type ApiRequest =
  | { type: "snapshot" }
  | { type: "task.create"; payload: CreateTaskInput }
  | { type: "task.update"; payload: UpdateTaskInput }
  | { type: "task.complete"; payload: { id: string; completed: boolean } }
  | { type: "task.delete"; payload: { id: string } }
  | { type: "taskType.create"; payload: CreateTaskTypeInput }
  | { type: "taskType.update"; payload: UpdateTaskTypeInput }
  | { type: "taskType.delete"; payload: { id: string } }
  | { type: "period.create"; payload: CreatePeriodInput }
  | { type: "period.update"; payload: UpdatePeriodInput }
  | { type: "period.complete"; payload: { id: string } }
  | { type: "period.skip"; payload: { id: string } }
  | { type: "period.delete"; payload: { id: string; scope?: "this" | "following" | "series" } }
  | { type: "link.create"; payload: z.infer<typeof LinkTaskPeriodSchema> }
  | { type: "link.delete"; payload: z.infer<typeof LinkTaskPeriodSchema> }
  | { type: "settings.update"; payload: Partial<AppSettings> }
  | { type: "data.export"; payload: { format: "json" | "csv" } }
  | { type: "data.backup"; payload: Record<string, never> }
  | { type: "data.restore"; payload: { path: string } }
  | { type: "data.clear"; payload: Record<string, never> }
  | { type: "reminders.snooze"; payload: { id: string; minutes: number } }
  | { type: "templates.list" }
  | { type: "templates.save"; payload: { name: string; date: string } }
  | { type: "templates.apply"; payload: { templateId: string; date: string } };

export type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
