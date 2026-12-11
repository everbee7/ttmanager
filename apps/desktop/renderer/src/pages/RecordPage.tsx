import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, AudioLines, FolderOpen, Mic, Monitor, MonitorSpeaker, Music, Pause, Play, Scissors, Square, Timer, Trash2, Video } from "lucide-react";
import { format } from "date-fns";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { DEFAULT_MEDIA_SETTINGS, type MediaSettings, type RecorderSettings, type RecorderState, type RecordingFile, type WindowToolsState } from "@shared/contracts";
import { getSnapshot } from "@/lib/api";
import { fileUrl } from "@/lib/files";
import { hotkeyParts } from "@/lib/hotkeys";
import { formatBytes, formatElapsed } from "@/lib/recorderEngine";
import { toast } from "@/lib/toast";
import { DesktopOnlyNotice, PageHeader, Switch } from "@/components/ui";

type Filter = "all" | "video" | "audio";
const IDLE: RecorderState = { status: "idle", kind: null, elapsedMs: 0, updatedAtMs: 0, micMuted: false, hasMic: false };

/** The recorder's state, kept current, with a clock that runs while it records. */
export function useRecorderState() {
  const [state, setState] = useState<RecorderState>(IDLE);
  const [, setTick] = useState(0);
  useEffect(() => {
    const bridge = window.tt?.recorder;
    if (!bridge) return;
    void bridge.state().then(setState).catch(() => undefined);
    return bridge.onState(setState);
  }, []);
  useEffect(() => {
    if (state.status !== "recording") return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 500);
    return () => window.clearInterval(timer);
  }, [state.status]);
  const elapsedMs = state.status === "recording" ? state.elapsedMs + (Date.now() - state.updatedAtMs) : state.elapsedMs;
  return { ...state, elapsedMs };
}

export function useMediaSettings() {
  const [settings, setSettings] = useState<MediaSettings>(DEFAULT_MEDIA_SETTINGS);
  useEffect(() => {
    const bridge = window.tt?.media;
    if (!bridge) return;
    void bridge.get().then(setSettings).catch(() => undefined);
    return bridge.onChange(setSettings);
  }, []);
  const update = (patch: Parameters<NonNullable<NonNullable<Window["tt"]>["media"]>["update"]>[0]) => {
    setSettings((current) => ({ recorder: { ...current.recorder, ...patch.recorder }, transcription: { ...current.transcription, ...patch.transcription } }));
    void window.tt?.media?.update(patch).then(setSettings).catch(() => undefined);
  };
  return [settings, update] as const;
}

/** Whether each shortcut is really in force: another program may have taken its keys. */
export function useHotkeyStates() {
  const [states, setStates] = useState<WindowToolsState["hotkeys"] | null>(null);
  useEffect(() => {
    const bridge = window.tt?.windowTools;
    if (!bridge) return;
    let alive = true;
    const load = () => void bridge.state().then((next) => { if (alive) setStates(next.hotkeys); }).catch(() => undefined);
    load();
    const timer = window.setInterval(load, 5000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);
  return states;
}

/** The keys of a shortcut. Keys another program has taken are struck through. */
export function HotkeyKeys({ hotkey, taken }: { hotkey?: string; taken?: boolean }) {
  const parts = hotkeyParts(hotkey ?? "");
  if (!parts.length) return null;
  return (
    <span className="flex shrink-0 items-center gap-1" title={taken ? "In use by another app" : undefined}>
      {taken && <AlertTriangle size={13} className="text-amber-400" aria-label="In use by another app" />}
      {parts.map((part) => <kbd key={part} className={`rounded-[5px] border bg-surface px-1.5 py-0.5 font-sans text-[11px] ${taken ? "border-amber-400/50 text-amber-400 line-through" : "border-line text-muted"}`}>{part}</kbd>)}
    </span>
  );
}

export function RecordPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const bridge = window.tt?.recorder;
  const state = useRecorderState();
  const [settings, update] = useMediaSettings();
  const recorder = settings.recorder;
  const set = (patch: Partial<RecorderSettings>) => update({ recorder: patch });
  const { data: snapshot } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const hotkeys = snapshot?.settings.windowTools.enabled ? snapshot.settings.windowTools.hotkeys : null;
  const hotkeyStates = useHotkeyStates();
  const files = useQuery({ queryKey: ["recordings"], queryFn: () => bridge?.files() ?? Promise.resolve([]), enabled: Boolean(bridge) });
  const folder = useQuery({ queryKey: ["recordings", "folder", recorder.folder], queryFn: () => bridge?.folder() ?? Promise.resolve(""), enabled: Boolean(bridge) });
  const [filter, setFilter] = useState<Filter>("all");
  const [playing, setPlaying] = useState<string | null>(null);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [reading, setReading] = useState<string | null>(null);

  useEffect(() => bridge?.onFiles(() => void qc.invalidateQueries({ queryKey: ["recordings"] })), [bridge, qc]);
  useEffect(() => {
    // Names are only known once the microphone was used; until then there is just the default one.
    const load = () => void navigator.mediaDevices?.enumerateDevices().then((devices) => setMics(devices.filter((device) => device.kind === "audioinput" && device.label && device.deviceId !== "default" && device.deviceId !== "communications"))).catch(() => undefined);
    load();
    navigator.mediaDevices?.addEventListener("devicechange", load);
    return () => navigator.mediaDevices?.removeEventListener("devicechange", load);
  }, [state.status]);

  const busy = state.status !== "idle";
  const list = useMemo(() => (files.data ?? []).filter((file) => filter === "all" || file.kind === filter), [files.data, filter]);

  async function start(kind: "screen" | "audio") {
    const problem = await bridge?.start(kind);
    if (problem) toast(problem, "error");
  }

  async function transcribe(file: RecordingFile) {
    const speech = window.tt?.transcriber;
    if (!speech || reading) return;
    setReading(file.path);
    const result = await speech.transcribeFile(file.path).catch(() => "Couldn't read that recording");
    setReading(null);
    if (typeof result === "string") toast(result, "error");
    else navigate(`/transcripts?id=${encodeURIComponent(result.id)}`);
  }

  return (
    <div className="h-full overflow-auto p-5">
      <PageHeader title="Record">
        {busy && (
          <div className="anim-fade flex items-center gap-2 rounded-[10px] border border-line px-2.5 py-1 text-[13px]">
            <span className={`h-2.5 w-2.5 rounded-full ${state.status === "recording" ? "rec-dot bg-red-500" : "bg-amber-400"}`} />
            <span className="min-w-[44px] font-semibold tabular-nums">{state.status === "picking" ? "Choose an area" : state.status === "countdown" ? "Starting" : state.status === "saving" ? "Saving" : formatElapsed(state.elapsedMs)}</span>
            {(state.status === "recording" || state.status === "paused") && (
              <>
                <HeaderButton label={state.status === "paused" ? "Resume" : "Pause"} onClick={() => void bridge?.command(state.status === "paused" ? "resume" : "pause")}>{state.status === "paused" ? <Play size={14} /> : <Pause size={14} />}</HeaderButton>
                <button className="focus-ring flex h-7 items-center gap-1.5 rounded-[8px] bg-red-500 px-2.5 text-[12px] font-semibold text-white hover:bg-red-400" onClick={() => void bridge?.command("stop")}><Square size={11} fill="currentColor" /> Stop</button>
              </>
            )}
          </div>
        )}
      </PageHeader>

      {!bridge && <DesktopOnlyNotice />}

      <div className="grid max-w-[1080px] grid-cols-[minmax(0,1fr)_340px] items-start gap-4">
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <StartCard icon={<Video size={22} />} title="Record screen" detail="Area or whole screen" hotkey={hotkeys?.recordScreen} taken={hotkeyStates?.recordScreen === "in-use"} disabled={busy || !bridge} onClick={() => void start("screen")} />
            <StartCard icon={<Mic size={22} />} title="Record audio" detail={recorder.mic && recorder.systemAudio ? "Microphone and computer" : recorder.mic ? "Microphone" : recorder.systemAudio ? "Computer sound" : "No sound source is on"} hotkey={hotkeys?.recordAudio} taken={hotkeyStates?.recordAudio === "in-use"} disabled={busy || !bridge || (!recorder.mic && !recorder.systemAudio)} onClick={() => void start("audio")} />
          </div>

          <section className="rounded-[14px] border border-line bg-panel shadow-panel">
            <div className="flex items-center gap-3 px-4 pb-2 pt-3.5">
              <h2 className="text-[15px] font-semibold">Recordings</h2>
              <div className="ml-auto flex rounded-[10px] border border-line bg-surface p-0.5" role="group" aria-label="Show">
                {(["all", "video", "audio"] as const).map((option) => (
                  <button key={option} className={`focus-ring rounded-[8px] px-2.5 py-0.5 text-[12px] capitalize transition ${filter === option ? "bg-accent font-semibold text-surface" : "text-muted hover:text-ink"}`} aria-pressed={filter === option} onClick={() => setFilter(option)}>{option}</button>
                ))}
              </div>
            </div>
            <div className="px-2 pb-2">
              {list.map((file) => (
                <RecordingRow
                  key={file.path}
                  file={file}
                  playing={playing === file.path}
                  reading={reading === file.path}
                  canTranscribe={Boolean(window.tt?.transcriber) && !reading}
                  onPlay={() => setPlaying(playing === file.path ? null : file.path)}
                  onTranscribe={() => void transcribe(file)}
                  onEdit={() => navigate(`/veditor?file=${encodeURIComponent(file.path)}`)}
                />
              ))}
              {!list.length && <div className="px-2 py-8 text-center text-[13px] text-muted">{files.isPending && bridge ? "" : "No recordings yet"}</div>}
            </div>
          </section>
        </div>

        <section className="rounded-[14px] border border-line bg-panel p-4 shadow-panel" aria-label="Recording options">
          <h2 className="mb-2 text-[15px] font-semibold">Options</h2>
          <OptionRow icon={<Mic size={15} />} label="Microphone"><Switch label="Microphone" checked={recorder.mic} onChange={(mic) => set({ mic })} /></OptionRow>
          {recorder.mic && mics.length > 1 && (
            <select className="input mb-1.5 w-full py-1 text-[13px]" aria-label="Which microphone" value={mics.some((mic) => mic.deviceId === recorder.micDeviceId) ? recorder.micDeviceId : ""} onChange={(event) => set({ micDeviceId: event.target.value })}>
              <option value="">Default microphone</option>
              {mics.map((mic) => <option key={mic.deviceId} value={mic.deviceId}>{mic.label}</option>)}
            </select>
          )}
          <OptionRow icon={<MonitorSpeaker size={15} />} label="Computer sound"><Switch label="Computer sound" checked={recorder.systemAudio} onChange={(systemAudio) => set({ systemAudio })} /></OptionRow>
          <OptionRow icon={<Timer size={15} />} label="3 second countdown"><Switch label="3 second countdown" checked={recorder.countdown} onChange={(countdown) => set({ countdown })} /></OptionRow>
          <OptionRow icon={<Monitor size={15} />} label="Video quality">
            <Segmented label="Video quality" value={recorder.quality} options={[["standard", "Standard"], ["high", "High"]]} onChange={(quality) => set({ quality })} />
          </OptionRow>
          <OptionRow icon={<Video size={15} />} label="Frames per second">
            <Segmented label="Frames per second" value={String(recorder.fps)} options={[["30", "30"], ["60", "60"]]} onChange={(fps) => set({ fps: fps === "60" ? 60 : 30 })} />
          </OptionRow>
          <div className="mt-2 border-t border-line pt-3">
            <div className="mb-1.5 flex items-center gap-2 text-[13px]"><FolderOpen size={15} className="text-muted" /> Saved in</div>
            <div className="truncate rounded-[8px] bg-surface px-2.5 py-1.5 text-[12px] text-muted" title={folder.data}>{folder.data || " "}</div>
            <div className="mt-2 flex gap-2">
              <button className="focus-ring flex-1 rounded-[9px] border border-line px-2 py-1.5 text-[12px] hover:bg-surface" onClick={() => void bridge?.chooseFolder().then(() => qc.invalidateQueries({ queryKey: ["recordings"] }))} disabled={!bridge}>Change…</button>
              <button className="focus-ring flex-1 rounded-[9px] border border-line px-2 py-1.5 text-[12px] hover:bg-surface" onClick={() => void bridge?.reveal("")} disabled={!bridge}>Open folder</button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function StartCard({ icon, title, detail, hotkey, taken, disabled, onClick }: { icon: React.ReactNode; title: string; detail: string; hotkey?: string; taken?: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button className="focus-ring group flex items-center gap-3.5 rounded-[14px] border border-line bg-panel p-4 text-left shadow-panel transition hover:border-accent/60 disabled:opacity-50 disabled:hover:border-line" disabled={disabled} onClick={onClick}>
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-red-500/10 text-red-400 transition group-hover:bg-red-500 group-hover:text-white group-disabled:bg-red-500/10 group-disabled:text-red-400">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{title}</span>
        <span className="block truncate text-[12px] text-muted">{detail}</span>
      </span>
      <HotkeyKeys hotkey={hotkey} taken={taken} />
    </button>
  );
}

function OptionRow({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 py-1.5 text-[13px]">
      <span className="text-muted">{icon}</span>
      <span className="flex-1">{label}</span>
      {children}
    </div>
  );
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
  return (
    <div className="flex rounded-[9px] border border-line bg-surface p-0.5" role="group" aria-label={label}>
      {options.map(([option, text]) => (
        <button key={option} className={`focus-ring rounded-[7px] px-2.5 py-0.5 text-[12px] transition ${value === option ? "bg-accent font-semibold text-surface" : "text-muted hover:text-ink"}`} aria-pressed={value === option} onClick={() => onChange(option)}>{text}</button>
      ))}
    </div>
  );
}

function HeaderButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return <button className="focus-ring flex h-7 w-7 items-center justify-center rounded-[8px] text-muted hover:bg-surface hover:text-ink" aria-label={label} title={label} onClick={onClick}>{children}</button>;
}

function RecordingRow({ file, playing, reading, canTranscribe, onPlay, onTranscribe, onEdit }: { file: RecordingFile; playing: boolean; reading: boolean; canTranscribe: boolean; onPlay: () => void; onTranscribe: () => void; onEdit: () => void }) {
  const bridge = window.tt?.recorder;
  const dot = file.name.lastIndexOf(".");
  const base = dot > 0 ? file.name.slice(0, dot) : file.name;
  const [name, setName] = useState(base);
  useEffect(() => setName(base), [base]);
  // The page itself must be a local file to play one; otherwise the system's player opens it.
  const inline = window.location.protocol === "file:";

  async function rename() {
    const next = name.trim();
    if (!next || next === base) return setName(base);
    const result = await bridge?.rename(file.path, next);
    if (typeof result === "string") {
      toast(result, "error");
      setName(base);
    }
  }

  return (
    <div className="group rounded-[10px] transition-colors hover:bg-surface/70 focus-within:bg-surface/70">
      <div className="flex items-center gap-2.5 px-2 py-1.5">
        <button className={`focus-ring flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition ${playing ? "bg-accent text-surface" : "bg-surface text-muted hover:bg-accent hover:text-surface"}`} aria-label={playing ? "Close player" : "Play"} title={playing ? "Close player" : "Play"} onClick={() => (inline ? onPlay() : void bridge?.open(file.path))}>
          {playing ? <Square size={12} fill="currentColor" /> : file.kind === "video" ? <Play size={15} /> : <Music size={15} />}
        </button>
        <div className="min-w-0 flex-1">
          <input
            className="w-full rounded-[7px] border border-transparent bg-transparent px-1.5 py-0.5 text-[14px] outline-none transition focus:border-accent"
            value={name}
            maxLength={120}
            aria-label="Name"
            onChange={(event) => setName(event.target.value)}
            onBlur={() => void rename()}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") { setName(base); event.stopPropagation(); }
            }}
          />
          <div className="px-1.5 text-[12px] tabular-nums text-muted">{format(file.modifiedAtMs, "MMM d, yyyy · h:mm a")} · {formatBytes(file.size)} · {file.kind === "video" ? "Video" : "Audio"}</div>
        </div>
        <div className="flex shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          {file.kind === "video" && /\.(mp4|m4v|mov)$/i.test(file.name) && <RowAction label="Edit" onClick={onEdit}><Scissors size={15} /></RowAction>}
          <RowAction label={reading ? "Reading…" : "Make a transcript"} disabled={!canTranscribe} busy={reading} onClick={onTranscribe}><AudioLines size={15} /></RowAction>
          <RowAction label="Show in folder" onClick={() => void bridge?.reveal(file.path)}><FolderOpen size={15} /></RowAction>
          <RowAction label="Delete" danger onClick={() => void bridge?.remove(file.path).then((ok) => { if (!ok) toast("Couldn't delete that recording", "error"); })}><Trash2 size={15} /></RowAction>
        </div>
      </div>
      {playing && (
        <div className="anim-fade px-2 pb-2.5 pl-[54px]">
          {file.kind === "video"
            ? <video className="max-h-[420px] w-full rounded-[10px] bg-black" src={fileUrl(file.path)} controls autoPlay />
            : <audio className="w-full" src={fileUrl(file.path)} controls autoPlay />}
        </div>
      )}
    </div>
  );
}

function RowAction({ label, danger, disabled, busy, onClick, children }: { label: string; danger?: boolean; disabled?: boolean; busy?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={`focus-ring inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-muted transition disabled:opacity-40 ${danger ? "hover:bg-urgent/10 hover:text-urgent" : "hover:bg-panel hover:text-ink"}`} aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {busy ? <span className="h-3.5 w-3.5 rounded-full border-2 border-accent border-t-transparent anim-spin" /> : children}
    </button>
  );
}
