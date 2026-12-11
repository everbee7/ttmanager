import { AlertCircle, Check, FolderOpen, Mic, MicOff, Pause, Play, RotateCcw, Scissors, Square, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { RecorderCommand, RecorderJob, RecordingFile } from "@shared/contracts";
import { formatBytes, formatElapsed, openCapture, type Capture } from "@/lib/recorderEngine";

type Phase = "opening" | "countdown" | "recording" | "paused" | "saving" | "saved" | "error";
const WIDTHS: Record<Phase, number> = { opening: 220, countdown: 250, recording: 396, paused: 396, saving: 220, saved: 510, error: 430 };

/**
 * The bar that floats over the screen while recording. It does the recording
 * itself (this window stays open for exactly as long as the recording runs)
 * and holds the controls: pause, stop, mute, throw away.
 */
export function RecorderBarPage() {
  const [phase, setPhase] = useState<Phase>("opening");
  const [count, setCount] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [bytes, setBytes] = useState(0);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [hasMic, setHasMic] = useState(false);
  const [hasAudio, setHasAudio] = useState(false);
  const [kind, setKind] = useState<RecorderJob["kind"]>("screen");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saved, setSaved] = useState<RecordingFile | null>(null);
  const [error, setError] = useState("");
  const [hover, setHover] = useState(false);
  const meterRef = useRef<HTMLDivElement>(null);
  const control = useRef<(command: RecorderCommand) => void>(() => undefined);

  useEffect(() => {
    document.documentElement.classList.add("dark");
    document.body.style.background = "transparent";
    const found = window.tt?.recorder;
    if (!found) return;
    const bridge = found;
    let capture: Capture | null = null;
    let ended = false;
    let discarded = false;
    let muted = false;
    const elapsedNow = () => capture?.elapsedMs() ?? 0;
    const timers: number[] = [];
    let status: Phase = "opening";

    const report = (next: "countdown" | "recording" | "paused" | "saving") => bridge.event({ type: "state", status: next, elapsedMs: elapsedNow(), micMuted: muted, hasMic: Boolean(capture?.hasMic) });
    const go = (next: Phase) => { status = next; setPhase(next); };
    const fail = (message: string) => {
      ended = true;
      capture?.close();
      setError(message);
      go("error");
      bridge.event({ type: "error", message });
    };

    function begin() {
      if (ended || !capture) return;
      capture.start();
      go("recording");
      report("recording");
    }

    async function finish() {
      if (discarded || !capture) return;
      const format = capture.format;
      try {
        await capture.stop();
      } catch (failure) {
        capture.close();
        setError(failure instanceof Error && failure.message ? `Couldn't finish the recording: ${failure.message}` : "Couldn't finish the recording");
        go("error");
        bridge.event({ type: "error", message: "failed" });
        return;
      }
      capture.close();
      if (discarded) return;
      const result = await bridge.finish(format);
      if (!result || typeof result === "string") {
        setError(result || "Nothing was recorded");
        go("error");
        return;
      }
      setSaved(result);
      go("saved");
    }

    function stop() {
      if (ended) return;
      ended = true;
      capture?.pause();
      go("saving");
      report("saving");
      void finish();
    }

    function discard(again = false) {
      discarded = true;
      ended = true;
      capture?.close();
      if (again) bridge.restart();
      else bridge.abort();
    }

    control.current = (command) => {
      if (command === "discard") return discard();
      if (command === "restart") return discard(true);
      if (ended) return;
      if (command === "stop") return status === "countdown" || status === "opening" ? discard() : stop();
      if (command === "toggleMic") {
        if (!capture?.hasMic) return;
        muted = !muted;
        capture.setMicMuted(muted);
        setMicMuted(muted);
        if (status === "recording" || status === "paused") report(status);
        return;
      }
      if (command === "pause" && status === "recording") {
        capture?.pause();
        go("paused");
        report("paused");
      } else if (command === "resume" && status === "paused") {
        capture?.resume();
        go("recording");
        report("recording");
      }
    };
    const offCommand = bridge.onCommand((command) => control.current(command));

    void (async () => {
      const job = await bridge.job();
      if (!job) return bridge.close();
      setKind(job.kind);
      try {
        capture = await openCapture(job, (data, position) => { if (!discarded) bridge.chunk(data, position); });
      } catch (failure) {
        return fail(failure instanceof Error && failure.message ? failure.message : "Couldn't start recording");
      }
      if (ended) return capture.close();
      setHasMic(capture.hasMic);
      setHasAudio(capture.hasAudio);
      capture.onEnded(() => stop());
      capture.onError((message) => fail(message));
      if (job.countdownSeconds > 0) {
        go("countdown");
        report("countdown");
        setCount(job.countdownSeconds);
        for (let second = 1; second <= job.countdownSeconds; second++) {
          timers.push(window.setTimeout(() => (second === job.countdownSeconds ? begin() : setCount(job.countdownSeconds - second)), second * 1000));
        }
      } else {
        begin();
      }
    })();

    // The clock and the sound meter.
    const tick = window.setInterval(() => {
      setElapsed(elapsedNow());
      setBytes(capture?.bytes() ?? 0);
      const level = capture && status === "recording" ? capture.level() : 0;
      meterRef.current?.style.setProperty("--level", String(level));
    }, 100);

    return () => {
      offCommand();
      window.clearInterval(tick);
      timers.forEach((timer) => window.clearTimeout(timer));
      ended = true;
      capture?.close();
    };
  }, []);

  // The window is only as wide as what it shows.
  useEffect(() => window.tt?.recorder?.barSize(WIDTHS[phase]), [phase]);

  // A finished bar goes away on its own, unless the pointer is on it.
  useEffect(() => {
    if ((phase !== "saved" && phase !== "error") || hover) return;
    const timer = window.setTimeout(() => window.tt?.recorder?.close(), phase === "saved" ? 9000 : 12_000);
    return () => window.clearTimeout(timer);
  }, [phase, hover]);

  useEffect(() => {
    if (!confirmDiscard && !confirmRestart) return;
    const timer = window.setTimeout(() => { setConfirmDiscard(false); setConfirmRestart(false); }, 3000);
    return () => window.clearTimeout(timer);
  }, [confirmDiscard, confirmRestart]);

  const send = (command: RecorderCommand) => control.current(command);
  const live = phase === "recording" || phase === "paused";

  return (
    <div className="flex h-screen w-screen items-center justify-center overflow-hidden" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <div className="note-drag anim-rise flex h-[46px] w-[calc(100%-10px)] items-center gap-1.5 rounded-full border border-white/15 bg-[#11131e]/95 px-2.5 text-white shadow-[0_8px_28px_rgba(0,0,0,.45)]">
        {phase === "opening" && <><Spinner /><span className="px-1 text-[13px] font-medium">Getting ready…</span></>}

        {phase === "countdown" && (
          <>
            <span key={count} className="anim-rise flex h-8 w-8 items-center justify-center rounded-full bg-accent text-[17px] font-bold tabular-nums text-[#11131e]">{count}</span>
            <span className="flex-1 px-1 text-[13px] font-medium">Recording starts…</span>
            <BarButton label="Cancel" onClick={() => send("discard")}><X size={16} /></BarButton>
          </>
        )}

        {live && (
          <>
            <span className={`ml-1 h-2.5 w-2.5 shrink-0 rounded-full ${phase === "recording" ? "rec-dot bg-red-500" : "bg-amber-400"}`} />
            <span className="shrink-0 leading-none">
              <span className="block w-[62px] text-[15px] font-semibold tabular-nums">{formatElapsed(elapsed)}</span>
              <span className={`mt-[3px] block text-[10px] tabular-nums ${phase === "paused" ? "font-medium text-amber-300" : "text-white/55"}`}>{phase === "paused" ? "Paused" : bytes > 0 ? formatBytes(bytes) : "\u00a0"}</span>
            </span>
            <div ref={meterRef} className={`rec-meter flex h-5 flex-1 items-center gap-[3px] ${hasAudio ? "" : "opacity-0"}`} aria-hidden="true">
              {Array.from({ length: 9 }, (_, index) => <i key={index} style={{ "--weight": METER_SHAPE[index] } as React.CSSProperties} />)}
            </div>
            {confirmDiscard || confirmRestart ? (
              <>
                <span className="text-[12px] text-white/80">{confirmRestart ? "Start over?" : "Throw it away?"}</span>
                <button className="note-no-drag rounded-full bg-red-500 px-2.5 py-1 text-[12px] font-semibold hover:bg-red-400" onClick={() => send(confirmRestart ? "restart" : "discard")}>{confirmRestart ? "Start over" : "Discard"}</button>
                <BarButton label="Keep recording" onClick={() => { setConfirmDiscard(false); setConfirmRestart(false); }}><X size={15} /></BarButton>
              </>
            ) : (
              <>
                {hasMic && <BarButton label={micMuted ? "Unmute microphone" : "Mute microphone"} active={micMuted} onClick={() => send("toggleMic")}>{micMuted ? <MicOff size={16} /> : <Mic size={16} />}</BarButton>}
                <BarButton label={phase === "paused" ? "Resume" : "Pause"} onClick={() => send(phase === "paused" ? "resume" : "pause")}>{phase === "paused" ? <Play size={16} /> : <Pause size={16} />}</BarButton>
                <button className="note-no-drag flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-500 transition hover:bg-red-400" aria-label="Stop and save" title="Stop and save" onClick={() => send("stop")}><Square size={13} fill="currentColor" /></button>
                <BarButton label="Start over" onClick={() => setConfirmRestart(true)}><RotateCcw size={15} /></BarButton>
                <BarButton label="Discard" onClick={() => setConfirmDiscard(true)}><Trash2 size={15} /></BarButton>
              </>
            )}
          </>
        )}

        {phase === "saving" && <><Spinner /><span className="px-1 text-[13px] font-medium">Saving…</span></>}

        {phase === "saved" && saved && (
          <>
            <span className="ml-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-green-500/20 text-green-400"><Check size={16} strokeWidth={3} /></span>
            <span className="min-w-0 flex-1 truncate px-1 text-[13px]" title={saved.name}><span className="font-semibold">Saved</span> <span className="text-white/70">· {formatElapsed(elapsed)} · {formatBytes(saved.size)}</span></span>
            <button className="note-no-drag shrink-0 rounded-full bg-accent px-3 py-1 text-[12px] font-semibold text-[#11131e] hover:opacity-90" onClick={() => { void window.tt?.recorder?.open(saved.path); window.tt?.recorder?.close(); }}>{kind === "audio" ? "Play" : "Watch"}</button>
            {kind === "screen" && <BarButton label="Edit" onClick={() => window.tt?.recorder?.edit(saved.path)}><Scissors size={16} /></BarButton>}
            <BarButton label="Show in folder" onClick={() => void window.tt?.recorder?.reveal(saved.path)}><FolderOpen size={16} /></BarButton>
            <BarButton label="Close" onClick={() => window.tt?.recorder?.close()}><X size={16} /></BarButton>
          </>
        )}

        {phase === "error" && (
          <>
            <AlertCircle size={18} className="ml-1 shrink-0 text-red-400" />
            <span className="min-w-0 flex-1 truncate px-1 text-[13px]" title={error}>{error}</span>
            <BarButton label="Close" onClick={() => window.tt?.recorder?.close()}><X size={16} /></BarButton>
          </>
        )}
      </div>
    </div>
  );
}

/** How tall each bar of the meter gets: higher in the middle, like a voice. */
const METER_SHAPE = [0.45, 0.7, 0.9, 0.65, 1, 0.6, 0.85, 0.7, 0.4];

function BarButton({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={`note-no-drag flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:bg-white/15 ${active ? "bg-white/15 text-red-300" : "text-white/85"}`} aria-label={label} title={label} onClick={onClick}>
      {children}
    </button>
  );
}

function Spinner() {
  return <span className="ml-1 h-4 w-4 shrink-0 rounded-full border-2 border-accent border-t-transparent anim-spin" />;
}
