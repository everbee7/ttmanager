import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AppWindow, AudioLines, Blend, Camera, Captions, CirclePause, ClipboardList, Mic, Video, Crop, Eye, EyeOff, Images, Lock, MousePointerClick, Pin, Pipette, QrCode, RotateCcw, ScanText, Search, ShieldCheck, StickyNote, Type, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DEFAULT_WINDOW_TOOLS, WINDOW_ACTIONS, type HotkeyState, type WindowAction, type WindowToolsSettings, type WindowToolsState } from "@shared/contracts";
import { getSnapshot, updateSettings } from "@/lib/api";
import { captureHotkey, hotkeyParts, sameHotkey } from "@/lib/hotkeys";
import { PageHeader } from "@/components/PageHeader";
import { Choices, DesktopOnlyNotice, Switch } from "@/components/ui";

const ACTIONS: Record<WindowAction, { label: string; icon: typeof Pin }> = {
  pin: { label: "Pin on top", icon: Pin },
  clickThrough: { label: "Click-through", icon: MousePointerClick },
  opacityUp: { label: "More opaque", icon: Blend },
  opacityDown: { label: "More transparent", icon: Blend },
  reset: { label: "Reset window", icon: RotateCcw },
  copyText: { label: "Copy text", icon: Type },
  screenshot: { label: "Copy screenshot", icon: Camera },
  regionText: { label: "Copy text from region", icon: ScanText },
  regionShot: { label: "Screenshot & annotate", icon: Crop },
  pinShot: { label: "Pin region on screen", icon: Images },
  colorPick: { label: "Pick color", icon: Pipette },
  qrScan: { label: "Scan QR code", icon: QrCode },
  authenticator: { label: "Open Authenticator", icon: ShieldCheck },
  clipHistory: { label: "Clipboard history", icon: ClipboardList },
  newNote: { label: "New sticky note", icon: StickyNote },
  showNotes: { label: "Show sticky notes", icon: Eye },
  hideNotes: { label: "Hide sticky notes", icon: EyeOff },
  toggleNotes: { label: "Hide or show sticky notes", icon: EyeOff },
  showApp: { label: "Open TT Manager", icon: AppWindow },
  lockApp: { label: "Lock TT Manager", icon: Lock },
  recordScreen: { label: "Record screen (again to stop)", icon: Video },
  recordAudio: { label: "Record audio (again to stop)", icon: Mic },
  recordPause: { label: "Pause or resume recording", icon: CirclePause },
  transcribe: { label: "Start or stop transcription", icon: AudioLines },
  liveCaptions: { label: "Windows live captions", icon: Captions }
};
const WINDOW_GROUP: WindowAction[] = ["pin", "clickThrough", "opacityUp", "opacityDown", "reset", "copyText", "screenshot"];
const CAPTURE_GROUP: WindowAction[] = ["regionShot", "regionText", "pinShot", "colorPick", "qrScan"];
const NOTES_GROUP: WindowAction[] = ["newNote", "showNotes", "hideNotes", "toggleNotes", "clipHistory"];
const APP_GROUP: WindowAction[] = ["showApp", "lockApp", "authenticator"];
const MEDIA_GROUP: WindowAction[] = ["recordScreen", "recordAudio", "recordPause", "transcribe", "liveCaptions"];
const STEPS = [5, 10, 20, 25];

export function WindowsPage() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const saved = data?.settings.windowTools;
  const desktop = Boolean(window.tt?.windowTools);
  const [tools, setTools] = useState<WindowToolsSettings>(DEFAULT_WINDOW_TOOLS);
  const [state, setState] = useState<WindowToolsState | null>(null);
  const [recording, setRecording] = useState<WindowAction | null>(null);
  const [query, setQuery] = useState("");
  const save = useMutation({
    mutationFn: updateSettings,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["snapshot"] }),
    // Never show a hotkey that isn't actually stored.
    onError: () => { if (saved) setTools(saved); }
  });

  const savedJson = saved ? JSON.stringify(saved) : "";
  useEffect(() => {
    if (saved) setTools(saved);
  }, [savedJson]);

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    const load = () => window.tt?.windowTools.state().then((next) => { if (alive) setState(next); }).catch(() => undefined);
    void load();
    const handle = window.setInterval(load, 1500);
    return () => {
      alive = false;
      window.clearInterval(handle);
    };
  }, [desktop]);

  function change(next: WindowToolsSettings) {
    setTools(next);
    save.mutate({ windowTools: next });
  }
  const setHotkey = (action: WindowAction, accelerator: string) => change({ ...tools, hotkeys: { ...tools.hotkeys, [action]: accelerator } });
  const isDefault = WINDOW_ACTIONS.every((action) => sameHotkey(tools.hotkeys[action], DEFAULT_WINDOW_TOOLS.hotkeys[action]));

  const wanted = query.trim().toLowerCase();
  // The name of a tool finds it, and so do its keys.
  const found = (action: WindowAction) => !wanted || ACTIONS[action].label.toLowerCase().includes(wanted) || tools.hotkeys[action].toLowerCase().replace(/\+/g, " ").includes(wanted.replace(/\+/g, " "));
  const nothing = !WINDOW_ACTIONS.some(found);

  const rows = (actions: WindowAction[]) => (
    <div className={`divide-y divide-line transition-opacity ${tools.enabled ? "" : "opacity-50"}`}>
      {actions.map((action) => (
        <HotkeyRow
          key={action}
          action={action}
          value={tools.hotkeys[action]}
          state={state?.hotkeys[action]}
          recording={recording === action}
          usedBy={(accelerator) => WINDOW_ACTIONS.find((other) => other !== action && sameHotkey(tools.hotkeys[other], accelerator)) ?? null}
          onRecord={(on) => setRecording(on ? action : null)}
          onChange={(accelerator) => setHotkey(action, accelerator)}
        />
      ))}
    </div>
  );
  /** A card of tools, with the options that go with them at its foot. */
  const card = (title: string, icon: ReactNode, actions: WindowAction[], options?: ReactNode) => {
    const shown = actions.filter(found);
    if (!shown.length) return null;
    return (
      <section className="overflow-hidden rounded-[14px] border border-line bg-panel shadow-panel">
        <h2 className="flex items-center gap-2 border-b border-line px-4 py-3 text-[14px] font-semibold"><span className="text-accent">{icon}</span>{title}</h2>
        <div className="px-4 py-1">{rows(shown)}</div>
        {options && !wanted && <div className="divide-y divide-line border-t border-line bg-surface/50 px-4">{options}</div>}
      </section>
    );
  };
  const option = (label: string, control: ReactNode) => <div className="flex min-h-[44px] items-center justify-between gap-4 py-1.5 text-[13px]"><span>{label}</span>{control}</div>;

  return (
    <div className="h-full overflow-auto p-5">
      <PageHeader title="Windows">
        {save.isError && <span className="text-[12px] text-urgent" title={save.error.message}>Not saved</span>}
        {!isDefault && <button className="focus-ring rounded-[10px] border border-line px-3 py-1.5 text-[13px] text-muted hover:bg-surface hover:text-ink" onClick={() => change({ ...tools, hotkeys: DEFAULT_WINDOW_TOOLS.hotkeys })}>Reset all</button>}
        <label className="input flex !w-[240px] items-center gap-2 !py-1.5">
          <Search size={14} className="shrink-0 text-muted" />
          <input className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" type="search" aria-label="Search tools" placeholder="Search" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <label className="flex items-center gap-2 rounded-[10px] border border-line px-3 py-1.5 text-[13px]">
          Hotkeys
          <Switch label="Hotkeys" checked={tools.enabled} onChange={(enabled) => change({ ...tools, enabled })} />
        </label>
      </PageHeader>

      {!desktop && <DesktopOnlyNotice />}

      {nothing ? <p className="rounded-[12px] border border-dashed border-line p-6 text-center text-[13px] text-muted">Nothing found</p> : (
        <div className="grid max-w-[1160px] items-start gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            {card("Focused window", <AppWindow size={16} />, WINDOW_GROUP, option("Opacity step", <Choices label="Opacity step" value={tools.opacityStep} onChange={(opacityStep) => change({ ...tools, opacityStep })} options={STEPS.map((value) => ({ value, label: `${value}%` }))} />))}
            {card("TT Manager", <Lock size={16} />, APP_GROUP)}
          </div>
          <div className="space-y-4">
            {card("Capture", <Crop size={16} />, CAPTURE_GROUP, option("Hide tool windows from screen capture", <Switch label="Hide tool windows from screen capture" checked={tools.hideFromCapture} onChange={(hideFromCapture) => change({ ...tools, hideFromCapture })} />))}
            {card("Notes and clipboard", <StickyNote size={16} />, NOTES_GROUP, option("Keep clipboard history", <Switch label="Keep clipboard history" checked={tools.clipboardHistory} onChange={(clipboardHistory) => change({ ...tools, clipboardHistory })} />))}
            {card("Record and transcribe", <Video size={16} />, MEDIA_GROUP)}
          </div>
        </div>
      )}
    </div>
  );
}

function HotkeyRow({ action, value, state, recording, usedBy, onRecord, onChange }: { action: WindowAction; value: string; state?: HotkeyState; recording: boolean; usedBy: (accelerator: string) => WindowAction | null; onRecord: (on: boolean) => void; onChange: (accelerator: string) => void }) {
  const { label, icon: Icon } = ACTIONS[action];
  const [held, setHeld] = useState<string[]>([]);
  const [problem, setProblem] = useState("");
  const buttonRef = useRef<HTMLButtonElement>(null);
  const fallback = DEFAULT_WINDOW_TOOLS.hotkeys[action];

  // While recording, global shortcuts are paused so the keys reach this field.
  useEffect(() => {
    if (!recording) return;
    void window.tt?.windowTools.pause(true);
    setHeld([]);
    setProblem("");
    return () => { void window.tt?.windowTools.pause(false); };
  }, [recording]);

  function onKeyDown(event: React.KeyboardEvent) {
    if (!recording) return;
    event.preventDefault();
    event.stopPropagation();
    const plain = !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
    if (plain && event.key === "Escape") return stop();
    if (plain && (event.key === "Backspace" || event.key === "Delete")) {
      onChange("");
      return stop();
    }
    const capture = captureHotkey(event.nativeEvent);
    if (capture.kind === "pending") {
      setHeld(capture.modifiers);
      setProblem("");
    } else if (capture.kind === "invalid") {
      setProblem(capture.reason);
    } else {
      const other = usedBy(capture.accelerator);
      if (other) {
        setProblem(`Used by ${ACTIONS[other].label}`);
        return;
      }
      onChange(capture.accelerator);
      stop();
    }
  }

  function stop() {
    onRecord(false);
    buttonRef.current?.blur();
  }

  const warning = !recording && value ? (state === "in-use" ? "In use by another app" : state === "invalid" ? "Not supported" : "") : "";
  const parts = hotkeyParts(value);
  return (
    <div className="flex items-center gap-3 py-2">
      <Icon size={16} className={`shrink-0 text-muted ${action === "opacityDown" ? "opacity-50" : ""}`} />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-[13px]" title={label}>{label}</span>
        {(problem || warning) && <span className="block truncate text-[11px] text-urgent" title={problem || warning}>{problem || warning}</span>}
      </span>
      <button
        ref={buttonRef}
        className={`focus-ring flex h-8 min-w-[136px] items-center justify-center gap-1 rounded-[8px] border px-2 text-[12px] transition ${recording ? "border-accent bg-accent/10 text-accent" : warning ? "border-urgent/50 hover:bg-surface" : "border-line hover:bg-surface"}`}
        onClick={() => onRecord(!recording)}
        onKeyDown={onKeyDown}
        onBlur={() => { if (recording) onRecord(false); }}
        aria-label={`${label} hotkey`}
      >
        {recording ? (held.length ? <KeyCaps parts={[...held, "…"]} /> : "Press keys") : parts.length ? <KeyCaps parts={parts} /> : <span className="text-muted">Not set</span>}
      </button>
      <div className="flex w-[52px] shrink-0 justify-end">
        {value && <RowButton label="Clear" onClick={() => onChange("")}><X size={13} /></RowButton>}
        {!sameHotkey(value, fallback) && <RowButton label="Reset" onClick={() => onChange(fallback)}><RotateCcw size={13} /></RowButton>}
      </div>
    </div>
  );
}

function KeyCaps({ parts }: { parts: string[] }) {
  return (
    <>
      {parts.map((part, index) => (
        <kbd key={`${part}-${index}`} className="rounded-[5px] border border-line bg-panel px-1.5 py-0.5 font-sans text-[11px] font-medium leading-4 text-ink">{part}</kbd>
      ))}
    </>
  );
}

function RowButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={`focus-ring inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] transition hover:bg-surface text-muted hover:text-ink`} onClick={onClick} aria-label={label} title={label}>
      {children}
    </button>
  );
}
