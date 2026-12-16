import { ExternalLink, Pause, Play, Square, X } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { CaptionEvent, TranscriberStatus } from "@shared/contracts";
import { formatElapsed } from "@/lib/recorderEngine";

const KEEP = 8;
const LABEL: Record<TranscriberStatus, string> = { off: "Stopped", loading: "Getting ready", listening: "Listening", hearing: "Transcribing", paused: "Paused", error: "Stopped" };

/**
 * The panel at the right edge of the screen while a transcript is written.
 * It shows the words as they are understood and holds pause, stop and "open the transcript".
 * It can be dragged by its bar.
 */
export function CaptionsPage() {
  const [shown, setShown] = useState(false);
  const [status, setStatus] = useState<TranscriberStatus>("listening");
  const [lines, setLines] = useState<{ key: number; text: string }[]>([]);
  const [partial, setPartial] = useState("");
  const [startedAt, setStartedAt] = useState(0);
  const [, setTick] = useState(0);
  const meterRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const bridge = window.tt?.transcriber;

  useEffect(() => {
    document.documentElement.classList.add("dark");
    document.body.style.background = "#14161b";
    const found = window.tt?.transcriber;
    if (!found) return;
    let key = 0;
    let session = 0;
    const off = found.onCaption((event: CaptionEvent) => {
      if (event.type === "show") {
        // A new transcript starts with an empty panel.
        if (event.startedAtMs !== session) {
          session = event.startedAtMs;
          setStartedAt(event.startedAtMs);
          setLines([]);
          setPartial("");
        }
        setShown(true);
      } else if (event.type === "hide") setShown(false);
      else if (event.type === "state") setStatus(event.status);
      else if (event.type === "partial") setPartial(event.text);
      else if (event.type === "final") {
        setPartial("");
        setLines((current) => [...current, { key: ++key, text: event.text }].slice(-KEEP));
      } else if (event.type === "level") meterRef.current?.style.setProperty("--level", String(event.value));
    });
    void found.captionsReady();
    return off;
  }, []);

  useEffect(() => {
    if (!shown || status === "paused") return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [shown, status]);

  useEffect(() => {
    const body = bodyRef.current;
    if (body) body.scrollTop = body.scrollHeight;
  }, [lines, partial]);

  // The bar drags the panel. The window follows the pointer from the main process: marking
  // the bar as a drag region made the buttons on it unreliable.
  const press = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  function barDown(event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    press.current = { x: event.screenX, y: event.screenY, dragging: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function barMove(event: ReactPointerEvent<HTMLElement>) {
    const held = press.current;
    if (!held || held.dragging || Math.abs(event.screenX - held.x) + Math.abs(event.screenY - held.y) < 4) return;
    held.dragging = true;
    bridge?.captionAction("dragStart");
  }
  function barUp() {
    if (press.current?.dragging) bridge?.captionAction("dragEnd");
    press.current = null;
  }

  const paused = status === "paused";
  const live = status === "hearing";
  const empty = lines.length === 0 && !partial;

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#14161b]">
      <section
        className="flex h-full flex-col overflow-hidden text-white"
        style={{ opacity: shown ? 1 : 0, transition: "opacity 0.2s ease-out" }}
        aria-label="Live transcript"
      >
        <header className="flex h-11 shrink-0 cursor-grab select-none items-center gap-2 border-b border-white/10 pl-3.5 pr-1.5 active:cursor-grabbing" onPointerDown={barDown} onPointerMove={barMove} onPointerUp={barUp} onLostPointerCapture={barUp}>
          <span className={`h-2 w-2 rounded-full ${paused ? "bg-amber-400" : live ? "rec-dot bg-red-500" : "bg-emerald-400"}`} />
          <span className="text-[12px] font-semibold">{LABEL[status]}</span>
          {startedAt > 0 && <span className="text-[12px] tabular-nums text-white/45">{formatElapsed(Date.now() - startedAt)}</span>}
          <div ref={meterRef} className="rec-meter ml-1 flex h-5 items-center gap-[2px]" style={{ opacity: paused ? 0.25 : 1 }} aria-hidden>
            <i style={{ "--weight": 0.5 } as React.CSSProperties} /><i style={{ "--weight": 0.9 } as React.CSSProperties} /><i style={{ "--weight": 1 } as React.CSSProperties} /><i style={{ "--weight": 0.7 } as React.CSSProperties} /><i style={{ "--weight": 0.4 } as React.CSSProperties} />
          </div>
          <div className="ml-auto flex items-center gap-0.5">
            <PanelButton label={paused ? "Resume" : "Pause"} onClick={() => bridge?.captionAction(paused ? "resume" : "pause")}>{paused ? <Play size={15} /> : <Pause size={15} />}</PanelButton>
            <button className="mx-0.5 flex h-7 items-center gap-1.5 rounded-[8px] bg-red-500 px-2.5 text-[12px] font-semibold text-white outline-none transition hover:bg-red-400 focus-visible:ring-2 focus-visible:ring-white/70" onClick={() => bridge?.captionAction("stop")}><Square size={10} fill="currentColor" />Stop</button>
            <PanelButton label="Open the transcript" onClick={() => bridge?.captionAction("open")}><ExternalLink size={15} /></PanelButton>
            <PanelButton label="Hide" onClick={() => bridge?.captionAction("hide")}><X size={16} /></PanelButton>
          </div>
        </header>
        <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col overflow-hidden px-3.5 pb-3 pt-1">
          <div className="mt-auto space-y-1 text-[15px] leading-[1.4]">
            {lines.map((line, index) => (
              <p key={line.key} className="anim-fade" style={{ opacity: index === lines.length - 1 && !partial ? 1 : 0.5, transition: "opacity 0.3s" }}>{line.text}</p>
            ))}
            {partial && <p className="text-white/90">{partial}<span className="rec-dot ml-0.5 inline-block h-[14px] w-[2px] translate-y-[2px] bg-white/70" /></p>}
            {empty && (
              <div className="flex items-center gap-1.5 pb-1" aria-hidden>
                {[0, 1, 2].map((dot) => <span key={dot} className="rec-dot h-1.5 w-1.5 rounded-full bg-white/40" style={{ animationDelay: `${dot * 0.2}s` }} />)}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

function PanelButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return <button className="flex h-8 w-8 items-center justify-center rounded-[8px] text-white/70 outline-none transition hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/70" aria-label={label} title={label} onClick={onClick}>{children}</button>;
}
