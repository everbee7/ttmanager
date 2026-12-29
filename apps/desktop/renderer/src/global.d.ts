/// <reference types="vite/client" />

import type { AiChat, AiChatInfo, AiResult, AiRewriteOptions, AiSet, AiState, AiTool, CaptionEvent, MediaSettings, RecorderCommand, RecorderEvent, RecorderJob, RecorderSettings, RecorderState, RecordingFile, RecordingKind, VideoFile, LockState, NetDetails, NetSettings, NetState, OtpAccountInput, OtpAdded, OtpState, UpdateStatus, NoteLabel, DesktopNotes, Transcript, TranscriberState, TranscriptionSettings, Note, NotePatch, PlanItem, PlanItemInput, PlanItemPatch, ApiResponse, CreatePeriodInput, CreateTaskInput, CreateTaskTypeInput, DataTransferResult, ClipEntry, OverlayFrame, OverlayResult, ReminderRuntimeStatus, Snapshot, StickerInfo, TimerState, UpdatePeriodInput, UpdateTaskInput, UpdateTaskTypeInput, WindowToolsState, WorklogStatus } from "../../../../packages/shared-types/src/contracts";
import type { Alarm, AlarmView, RingingAlarm } from "../../electron/src/alarmTime";

/** What the hidden listening window is told to do. */
export type ListenCommand =
  | { type: "capture"; active: boolean; source: "mic" | "system" | "both"; micDeviceId: string }
  | { type: "decode"; job: number; url: string };

declare global {
  interface Window {
    tt?: {
      snapshot: () => Promise<ApiResponse<Snapshot>>;
      createTask: (payload: CreateTaskInput) => Promise<ApiResponse<unknown>>;
      updateTask: (payload: UpdateTaskInput) => Promise<ApiResponse<unknown>>;
      completeTask: (id: string, completed: boolean) => Promise<ApiResponse<unknown>>;
      deleteTasks: (ids: string[]) => Promise<ApiResponse<unknown>>;
      restoreTasks: (ids: string[]) => Promise<ApiResponse<unknown>>;
      deleteTask: (id: string) => Promise<ApiResponse<unknown>>;
      createTaskType: (payload: CreateTaskTypeInput) => Promise<ApiResponse<unknown>>;
      updateTaskType: (payload: UpdateTaskTypeInput) => Promise<ApiResponse<unknown>>;
      deleteTaskType: (id: string) => Promise<ApiResponse<unknown>>;
      createPeriod: (payload: CreatePeriodInput) => Promise<ApiResponse<unknown>>;
      updatePeriod: (payload: UpdatePeriodInput) => Promise<ApiResponse<unknown>>;
      completePeriod: (id: string) => Promise<ApiResponse<unknown>>;
      skipPeriod: (id: string) => Promise<ApiResponse<unknown>>;
      deletePeriod: (id: string, scope?: "this" | "following" | "series") => Promise<ApiResponse<unknown>>;
      linkTaskPeriod: (taskId: string, periodId: string) => Promise<ApiResponse<unknown>>;
      unlinkTaskPeriod: (taskId: string, periodId: string) => Promise<ApiResponse<unknown>>;
      updateSettings: (payload: Partial<import("../../../../packages/shared-types/src/contracts").AppSettings>) => Promise<ApiResponse<unknown>>;
      clearData: () => Promise<ApiResponse<unknown>>;
      data: {
        exportTo: (format: "json" | "csv") => Promise<DataTransferResult>;
        backupTo: () => Promise<DataTransferResult>;
        restoreFrom: () => Promise<DataTransferResult>;
        showInFolder: (path: string) => Promise<boolean>;
      };
      listTemplates: () => Promise<ApiResponse<import("../../../../packages/shared-types/src/contracts").DailyTemplate[]>>;
      saveTemplate: (name: string, date: string) => Promise<ApiResponse<unknown>>;
      applyTemplate: (templateId: string, date: string) => Promise<ApiResponse<unknown>>;
      getSettings: () => Promise<ApiResponse<unknown>>;
      listActivity: (fromUtc: string, toUtc: string) => Promise<ApiResponse<unknown>>;
      deleteActivity: (id: string) => Promise<ApiResponse<unknown>>;
      plans?: {
        list: (from?: string, to?: string) => Promise<ApiResponse<PlanItem[]>>;
        create: (payload: PlanItemInput) => Promise<ApiResponse<PlanItem>>;
        update: (payload: PlanItemPatch) => Promise<ApiResponse<PlanItem>>;
        remove: (id: string) => Promise<ApiResponse<unknown>>;
      };
      settingsChanged: () => Promise<void>;
      reminders: {
        status: () => Promise<ReminderRuntimeStatus[]>;
        test: (id: string) => Promise<void>;
        restart: (id: string) => Promise<void>;
        hold: (id: string, held: boolean) => Promise<void>;
      };
      alarms?: {
        list: () => Promise<AlarmView[]>;
        save: (alarm: Partial<Alarm>) => Promise<AlarmView[]>;
        remove: (id: string) => Promise<AlarmView[]>;
        enable: (id: string, enabled: boolean) => Promise<AlarmView[]>;
        skip: (id: string, skip: boolean) => Promise<AlarmView[]>;
        onChange: (handler: (alarms: AlarmView[]) => void) => () => void;
        ringing: () => Promise<RingingAlarm[]>;
        stop: (id: string) => Promise<void>;
        snooze: (id: string, minutes: number) => Promise<void>;
        onRing: (handler: (ringing: RingingAlarm[]) => void) => () => void;
      };
      worklog: { status: () => Promise<WorklogStatus> };
      windowTools: {
        state: () => Promise<WindowToolsState>;
        pause: (paused: boolean) => Promise<void>;
      };
      colors: {
        list: () => Promise<string[]>;
        add: (color: string) => Promise<void>;
        remove: (color: string) => Promise<void>;
        clear: () => Promise<void>;
        pick: () => Promise<void>;
        onChange: (handler: (colors: string[]) => void) => () => void;
      };
      overlay: {
        ready: () => Promise<void>;
        shown: (session: number) => void;
        result: (session: number, result: OverlayResult) => void;
        onFrame: (handler: (frame: OverlayFrame) => void) => () => void;
        onClear: (handler: () => void) => () => void;
      };
      sticker: {
        get: () => Promise<StickerInfo | null>;
        drag: (phase: "start" | "move" | "end") => void;
        zoom: (steps: number) => void;
        opacity: (steps: number) => void;
        menu: () => void;
        close: () => void;
      };
      clips: {
        list: () => Promise<ClipEntry[]>;
        choose: (id: string) => Promise<void>;
        remove: (id: string) => void;
        clear: () => void;
        close: () => void;
        onOpen: (handler: () => void) => () => void;
        onChange: (handler: () => void) => () => void;
      };
      notes: {
        list: (trashed?: boolean) => Promise<Note[]>;
        get: (id: string) => Promise<Note>;
        create: (input: { title?: string; content?: string; color?: string; labels?: string[]; sticky?: boolean }) => Promise<Note>;
        update: (id: string, patch: NotePatch) => Promise<Note>;
        remove: (id: string) => Promise<void>;
        restore: (id: string) => Promise<Note>;
        purge: (id: string) => Promise<void>;
        emptyTrash: () => Promise<void>;
        discardIfEmpty: (id: string) => Promise<void>;
        /** Takes a desktop note off the screen. It stays a desktop note. */
        closeSticky: (id: string) => Promise<void>;
        /** Shows a desktop note that was closed. */
        showSticky: (id: string) => Promise<DesktopNotes>;
        /** From a desktop note: opens its menu under the point given, which is inside the note. */
        openMenu: (anchor: { x: number; y: number }) => Promise<void>;
        /** From the menu of a note: how tall it is. It is shown at that height. */
        menuSize: (height: number) => Promise<void>;
        /** From the menu of a note: closes it. "rename" goes on in the note. */
        menuDone: (action?: "rename") => Promise<void>;
        /** Tidies the notes on screen into a layout. Resolves with how many were moved. */
        arrange: (layout: "right" | "left" | "top" | "grid" | "cascade") => Promise<number>;
        putBack: () => Promise<number>;
        canPutBack: () => Promise<boolean>;
        /** In a desktop note: something its menu asked for. */
        onCommand: (handler: (command: "rename") => void) => () => void;
        openInApp: (id: string) => Promise<void>;
        labels: () => Promise<NoteLabel[]>;
        saveLabel: (label: { id?: string; name: string; color?: string }) => Promise<NoteLabel>;
        deleteLabel: (id: string) => Promise<void>;
        dragStart: () => Promise<void>;
        dragEnd: () => Promise<void>;
        front: () => Promise<void>;
        desktop: () => Promise<DesktopNotes>;
        setHidden: (hidden: boolean) => Promise<DesktopNotes>;
        onDesktop: (handler: (state: DesktopNotes) => void) => () => void;
        onChange: (handler: (change: { id?: string }) => void) => () => void;
      };
      media?: {
        get: () => Promise<MediaSettings>;
        update: (patch: { recorder?: Partial<RecorderSettings>; transcription?: Partial<TranscriptionSettings> }) => Promise<MediaSettings>;
        onChange: (handler: (settings: MediaSettings) => void) => () => void;
      };
      recorder?: {
        state: () => Promise<RecorderState>;
        /** Resolves with an error text when recording could not start. */
        start: (kind: RecordingKind) => Promise<string | null>;
        command: (command: RecorderCommand) => Promise<void>;
        files: () => Promise<RecordingFile[]>;
        folder: () => Promise<string>;
        chooseFolder: () => Promise<string>;
        open: (file: string) => Promise<string>;
        reveal: (file: string) => Promise<void>;
        rename: (file: string, name: string) => Promise<RecordingFile | string | null>;
        remove: (file: string) => Promise<boolean>;
        onState: (handler: (state: RecorderState) => void) => () => void;
        onFiles: (handler: () => void) => () => void;
        job: () => Promise<RecorderJob | null>;
        event: (event: RecorderEvent) => void;
        chunk: (chunk: Uint8Array, position: number) => void;
        finish: (format: "mp4" | "mp3") => Promise<RecordingFile | string | null>;
        abort: () => void;
        restart: () => void;
        close: () => void;
        barSize: (width: number) => void;
        /** From the recording bar: open the recording in the video editor. */
        edit: (file: string) => void;
        onCommand: (handler: (command: RecorderCommand) => void) => () => void;
      };
      updates?: {
        status: () => Promise<UpdateStatus>;
        check: () => Promise<UpdateStatus>;
        /** Checks, and fetches a newer version when there is one. */
        download: () => Promise<UpdateStatus>;
        /** Resolves with an error text, or null when the app is about to restart. */
        install: () => Promise<string | null>;
        set: (patch: { server?: string; auto?: boolean; serve?: boolean; folder?: string }) => Promise<UpdateStatus>;
        chooseFolder: () => Promise<UpdateStatus>;
        onStatus: (handler: (status: UpdateStatus) => void) => () => void;
      };
      lock?: {
        state: () => Promise<LockState>;
        lock: () => Promise<LockState>;
        /** Resolves with the state afterwards: still locked means the PIN was wrong. */
        unlock: (pin: string) => Promise<LockState>;
        /** Resolve with an error text, or null when done. */
        setPin: (current: string, next: string) => Promise<string | null>;
        removePin: (current: string) => Promise<string | null>;
        onState: (handler: (state: LockState) => void) => () => void;
        /** The lock shortcut was pressed with no PIN set. */
        onAsk: (handler: () => void) => () => void;
      };
      otp?: {
        list: () => Promise<OtpState>;
        /** Links from sites and exports of Google Authenticator, one on each line. */
        addText: (text: string) => Promise<OtpAdded>;
        add: (account: OtpAccountInput) => Promise<OtpAdded>;
        update: (id: string, patch: { issuer?: string; account?: string; pinned?: boolean }) => Promise<void>;
        remove: (id: string) => Promise<void>;
        order: (ids: string[]) => Promise<void>;
        copy: (id: string) => Promise<void>;
        next: (id: string) => Promise<void>;
        /** The link that moves an account to another app. Asks for the PIN when there is one. */
        link: (id: string, pin: string) => Promise<string>;
        /** False when no file was chosen. */
        backup: (password: string, pin: string) => Promise<boolean>;
        /** "password": the file is encrypted, `unlockImport` goes on. Null when no file was chosen. */
        importFile: () => Promise<OtpAdded | "password" | null>;
        unlockImport: (password: string) => Promise<OtpAdded>;
        onChange: (handler: () => void) => () => void;
      };
      qr?: {
        scan: () => Promise<void>;
        copy: (png: Uint8Array) => Promise<void>;
        save: (kind: "png" | "svg", data: Uint8Array) => Promise<string | null>;
      };
      ai?: {
        state: () => Promise<AiState>;
        set: (patch: AiSet) => Promise<AiState>;
        test: () => Promise<{ ok: boolean; message: string }>;
        /** Resolves when the text is finished; what is written until then comes through `onDelta`. */
        rewrite: (run: string, tool: AiTool, text: string, options: AiRewriteOptions) => Promise<AiResult>;
        stop: (run: string) => Promise<void>;
        saveAssistant: (assistant: { id?: string; name?: string; instructions: string }) => Promise<string>;
        removeAssistant: (id: string) => Promise<void>;
        chats: () => Promise<AiChatInfo[]>;
        chat: (id: string) => Promise<AiChat | null>;
        ask: (id: string | null, text: string, assistantId: string) => Promise<AiChat>;
        answer: (run: string, id: string) => Promise<AiResult & { chat: AiChat | null }>;
        renameChat: (id: string, title: string) => Promise<void>;
        removeChat: (id: string) => Promise<void>;
        onDelta: (handler: (piece: { run: string; text: string }) => void) => () => void;
        onChanged: (handler: (state: AiState) => void) => () => void;
        onChats: (handler: (chats: AiChatInfo[]) => void) => () => void;
      };
      net?: {
        state: () => Promise<NetState>;
        details: () => Promise<NetDetails>;
        set: (patch: Partial<NetSettings>) => Promise<NetState>;
        clear: () => Promise<void>;
        copyIp: () => Promise<boolean>;
        onChange: (handler: (state: NetState) => void) => () => void;
      };
      veditor?: {
        choose: () => Promise<VideoFile | null>;
        open: (file: string) => Promise<VideoFile | null>;
        pathOf: (file: File) => string;
        read: (file: string, offset: number, length: number) => Promise<Uint8Array | null>;
        close: (file: string) => Promise<void>;
        /** Starts the edited copy. Resolves with an error text when it could not be started. */
        begin: (file: string) => Promise<string | null>;
        chunk: (chunk: Uint8Array, position: number) => void;
        finish: () => Promise<VideoFile | string>;
        cancel: () => Promise<void>;
        reveal: (file: string) => Promise<void>;
      };
      transcriber?: {
        state: () => Promise<TranscriberState>;
        start: () => Promise<string | null>;
        stop: () => Promise<void>;
        pause: (paused: boolean) => Promise<void>;
        /** Reads a recording into a transcript. Resolves with the transcript id, or an error text. */
        transcribeFile: (file: string) => Promise<{ id: string } | string>;
        cancelFile: () => Promise<void>;
        list: (query?: string) => Promise<Transcript[]>;
        get: (id: string) => Promise<Transcript | null>;
        rename: (id: string, title: string) => Promise<Transcript | null>;
        remove: (id: string) => Promise<boolean>;
        exportText: (id: string) => Promise<DataTransferResult>;
        liveCaptions: () => Promise<string | null>;
        onState: (handler: (state: TranscriberState) => void) => () => void;
        onChange: (handler: (change: { id?: string }) => void) => () => void;
        listenReady: () => Promise<ListenCommand | null>;
        audio: (samples: Float32Array) => void;
        listenError: (message: string) => void;
        fileAudio: (result: { job: number; samples?: Float32Array; error?: string }) => void;
        onListen: (handler: (command: ListenCommand) => void) => () => void;
        captionsReady: () => Promise<void>;
        captionAction: (action: "pause" | "resume" | "stop" | "hide" | "open" | "dragStart" | "dragEnd") => void;
        onCaption: (handler: (event: CaptionEvent) => void) => () => void;
      };
      timer: {
        get: () => Promise<TimerState>;
        start: (durationMs: number, label: string) => Promise<TimerState>;
        pause: () => Promise<TimerState>;
        resume: () => Promise<TimerState>;
        reset: () => Promise<TimerState>;
        add: (ms: number) => Promise<TimerState>;
        onChange: (handler: (state: TimerState) => void) => () => void;
      };
      onNavigate: (handler: (path: string) => void) => () => void;
      window: { minimize: () => void; close: () => void };
    };
  }
}
