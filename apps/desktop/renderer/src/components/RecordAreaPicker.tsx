import { Columns2, History, Mic, MicOff, Monitor, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { OverlayFrame } from "@shared/contracts";
import { boxOf, placeToolbar, type Box, type Point } from "@/lib/annotate";

type Meta = Omit<OverlayFrame, "pixels">;
type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
type Drag =
  | { type: "select"; start: Point; moved: boolean }
  | { type: "move"; start: Point; orig: Box }
  | { type: "resize"; handle: Handle; orig: Box };

const HANDLES: Array<{ id: Handle; x: number; y: number; cursor: string }> = [
  { id: "nw", x: 0, y: 0, cursor: "nwse-resize" }, { id: "n", x: 0.5, y: 0, cursor: "ns-resize" }, { id: "ne", x: 1, y: 0, cursor: "nesw-resize" },
  { id: "w", x: 0, y: 0.5, cursor: "ew-resize" }, { id: "e", x: 1, y: 0.5, cursor: "ew-resize" },
  { id: "sw", x: 0, y: 1, cursor: "nesw-resize" }, { id: "s", x: 0.5, y: 1, cursor: "ns-resize" }, { id: "se", x: 1, y: 1, cursor: "nwse-resize" }
];
/** Smaller than this is a slip of the hand, not an area. */
const SMALLEST = 24;
const contains = (box: Box, point: Point) => point.x >= box.x && point.x < box.x + box.width && point.y >= box.y && point.y < box.y + box.height;

/**
 * Chooses what to record on the frozen picture of the screen: click a window
 * (or the desktop, for the whole screen), or drag an area. With several
 * displays the picture shows them all, and an area can reach from one to the
 * next. The area can then be moved and resized, and the sound switched, before
 * recording starts.
 */
export function RecordAreaPicker({ meta }: { meta: Meta }) {
  const scale = meta.scale;
  const screen = { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
  // The displays in the picture; the one the pointer was on comes first.
  const displays: Box[] = meta.screens?.length ? meta.screens : [screen];
  const displayAt = (point: Point | null) => (point && displays.find((box) => contains(box, point))) || displays[0];
  const windows = useMemo(() => (meta.record?.windows ?? []).map((box) => ({ x: box.x / scale, y: box.y / scale, width: box.width / scale, height: box.height / scale })), [meta.record, scale]);
  const last = useMemo(() => (meta.record?.last ? { x: meta.record.last.x / scale, y: meta.record.last.y / scale, width: meta.record.last.width / scale, height: meta.record.last.height / scale } : null), [meta.record, scale]);
  const [sel, setSel] = useState<Box | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [dragging, setDragging] = useState<Drag["type"] | null>(null);
  const [mic, setMic] = useState(meta.record?.mic ?? true);
  const [sound, setSound] = useState(meta.record?.systemAudio ?? true);
  const [barSize, setBarSize] = useState({ width: 420, height: 44 });
  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  /** What a click would take: the front window under the pointer, or the whole screen. */
  const target = (point: Point): Box => windows.find((box) => contains(box, point)) ?? displayAt(point);
  const cancel = () => window.tt?.overlay.result(meta.session, { kind: "cancel" });
  const record = (box: Box) => {
    if (box.width < SMALLEST || box.height < SMALLEST) return;
    window.tt?.overlay.result(meta.session, {
      kind: "region",
      x: Math.max(0, Math.round(box.x * scale)),
      y: Math.max(0, Math.round(box.y * scale)),
      width: Math.round(box.width * scale),
      height: Math.round(box.height * scale),
      record: { mic, systemAudio: sound }
    });
  };

  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keyHandler.current = (event) => {
    if (event.key === "Escape") return cancel();
    if (event.key === "Enter") return record(sel ?? displayAt(cursor));
    if (!sel) return;
    const step = event.shiftKey ? 10 : 1;
    const moves: Record<string, Point> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    setSel({ ...sel, x: Math.min(screen.width - sel.width, Math.max(0, sel.x + move.x)), y: Math.min(screen.height - sel.height, Math.max(0, sel.y + move.y)) });
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useLayoutEffect(() => {
    const box = barRef.current?.getBoundingClientRect();
    if (box && (Math.abs(box.width - barSize.width) > 1 || Math.abs(box.height - barSize.height) > 1)) setBarSize({ width: box.width, height: box.height });
  });

  function startDrag(next: Drag, event: React.PointerEvent) {
    drag.current = next;
    setDragging(next.type);
    rootRef.current?.setPointerCapture(event.pointerId);
  }

  function onPointerDown(event: React.PointerEvent) {
    if (event.button === 2) return cancel();
    if (event.button !== 0) return;
    const point = { x: event.clientX, y: event.clientY };
    if (sel && contains(sel, point)) return startDrag({ type: "move", start: point, orig: sel }, event);
    startDrag({ type: "select", start: point, moved: false }, event);
  }

  function onPointerMove(event: React.PointerEvent) {
    const point = { x: Math.min(screen.width, Math.max(0, event.clientX)), y: Math.min(screen.height, Math.max(0, event.clientY)) };
    setCursor(point);
    const current = drag.current;
    if (!current) return;
    if (current.type === "select") {
      if (!current.moved && Math.hypot(point.x - current.start.x, point.y - current.start.y) < 5) return;
      current.moved = true;
      setSel(boxOf(current.start, point));
    } else if (current.type === "move") {
      const { orig } = current;
      setSel({ ...orig, x: Math.min(screen.width - orig.width, Math.max(0, orig.x + point.x - current.start.x)), y: Math.min(screen.height - orig.height, Math.max(0, orig.y + point.y - current.start.y)) });
    } else {
      const { orig, handle } = current;
      const left = handle.includes("w") ? point.x : orig.x;
      const right = handle.includes("e") ? point.x : orig.x + orig.width;
      const top = handle.includes("n") ? point.y : orig.y;
      const bottom = handle.includes("s") ? point.y : orig.y + orig.height;
      setSel(boxOf({ x: left, y: top }, { x: right, y: bottom }));
    }
  }

  function onPointerUp(event: React.PointerEvent) {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    setDragging(null);
    // A click without a drag takes the window under the pointer.
    if (current.type === "select" && !current.moved) return setSel(target({ x: event.clientX, y: event.clientY }));
    setSel((box) => (box && box.width >= SMALLEST && box.height >= SMALLEST ? box : null));
  }

  const hover = !sel && !dragging && cursor ? target(cursor) : null;
  const shown = sel ?? hover;
  // The pill at the top and the toolbar stay on one display, where they can be read.
  const home = displayAt(cursor);
  const selHome = sel ? displayAt({ x: Math.min(sel.x + sel.width - 1, Math.max(sel.x, sel.x + sel.width - barSize.width / 2)), y: sel.y + sel.height - 1 }) : home;
  const placed = sel ? placeToolbar({ ...sel, x: sel.x - selHome.x, y: sel.y - selHome.y }, barSize, selHome) : null;
  const bar = placed ? { left: placed.left + selHome.x, top: placed.top + selHome.y } : null;
  const pixels = shown ? { width: Math.round(shown.width * scale), height: Math.round(shown.height * scale) } : null;
  const lastFits = last && last.width >= SMALLEST && last.height >= SMALLEST;
  const sameAsLast = Boolean(sel && last && Math.abs(sel.x - last.x) < 1 && Math.abs(sel.y - last.y) < 1 && Math.abs(sel.width - last.width) < 1 && Math.abs(sel.height - last.height) < 1);

  const soundSwitches = (
    <>
      <PickerButton label={mic ? "Microphone on" : "Microphone off"} off={!mic} onClick={() => setMic(!mic)}>{mic ? <Mic size={16} /> : <MicOff size={16} />}</PickerButton>
      <PickerButton label={sound ? "Computer sound on" : "Computer sound off"} off={!sound} onClick={() => setSound(!sound)}>{sound ? <Volume2 size={16} /> : <VolumeX size={16} />}</PickerButton>
    </>
  );

  return (
    <div
      ref={rootRef}
      className="absolute inset-0"
      style={{ cursor: dragging === "move" ? "move" : sel && cursor && contains(sel, cursor) ? "move" : "crosshair" }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => { if (!drag.current) setCursor(null); }}
      onDoubleClick={(event) => { if (sel && contains(sel, { x: event.clientX, y: event.clientY })) record(sel); }}
    >
      {shown ? (
        // One element: the huge shadow dims everything outside the area.
        <div
          className={`pointer-events-none absolute border-2 ${sel ? "border-red-500" : "border-accent"}`}
          style={{ left: shown.x, top: shown.y, width: shown.width, height: shown.height, boxShadow: `0 0 0 100000px rgba(0,0,0,${sel ? 0.55 : 0.4})`, transition: sel || dragging ? undefined : "left .08s, top .08s, width .08s, height .08s" }}
        >
          {pixels && pixels.width > 0 && (
            <span className={`absolute left-0 whitespace-nowrap rounded-[6px] bg-black/80 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white ${shown.y < 28 ? "top-1 ml-1" : "bottom-full mb-1.5"}`}>
              {pixels.width} × {pixels.height}
            </span>
          )}
        </div>
      ) : (
        <div className="pointer-events-none absolute inset-0 bg-black/40" />
      )}

      {sel && dragging !== "select" && HANDLES.map((handle) => (
        <div
          key={handle.id}
          className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[2px] border border-white bg-red-500 shadow"
          style={{ left: sel.x + sel.width * handle.x, top: sel.y + sel.height * handle.y, cursor: handle.cursor }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.stopPropagation();
            startDrag({ type: "resize", handle: handle.id, orig: sel }, event);
          }}
        />
      ))}

      {!sel && !dragging && (
        <div
          className="absolute flex -translate-x-1/2 cursor-default items-center gap-0.5 whitespace-nowrap rounded-full border border-white/15 bg-[#11131e]/95 p-1 text-white shadow-[0_8px_30px_rgba(0,0,0,.45)]"
          style={{ left: home.x + home.width / 2, top: home.y + 20 }}
          onPointerDown={(event) => event.stopPropagation()}
          onPointerMove={(event) => { event.stopPropagation(); setCursor(null); }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <button className="flex h-8 items-center gap-1.5 rounded-full bg-red-500 px-3 text-[12px] font-semibold hover:bg-red-400" onClick={() => record(home)}>
            <Monitor size={14} /> Whole screen <kbd className="rounded bg-black/20 px-1 text-[10px] font-medium">Enter</kbd>
          </button>
          {displays.length > 1 && (
            <button className="flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold text-white/85 hover:bg-white/10" onClick={() => setSel(screen)}>
              <Columns2 size={14} /> All screens
            </button>
          )}
          {lastFits && (
            <button className="flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold text-white/85 hover:bg-white/10" onClick={() => setSel(last)}>
              <History size={14} /> Last area
            </button>
          )}
          <Divider />
          {soundSwitches}
          <PickerButton label="Cancel (Esc)" onClick={cancel}><X size={16} /></PickerButton>
        </div>
      )}

      {sel && bar && (
        <div
          ref={barRef}
          role="toolbar"
          aria-label="Recording area"
          className={`absolute flex cursor-default items-center gap-0.5 rounded-full border border-white/15 bg-[#11131e]/95 p-1 text-white shadow-[0_8px_30px_rgba(0,0,0,.45)] transition-opacity ${dragging ? "pointer-events-none opacity-0" : ""}`}
          style={{ left: bar.left, top: bar.top }}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <button className="flex h-8 items-center gap-1.5 rounded-full bg-red-500 px-3 text-[12px] font-semibold hover:bg-red-400" onClick={() => record(sel)}>
            <span className="h-2.5 w-2.5 rounded-full bg-white" /> Record <kbd className="rounded bg-black/20 px-1 text-[10px] font-medium">Enter</kbd>
          </button>
          <Divider />
          {soundSwitches}
          <Divider />
          <PickerButton label="Whole screen" onClick={() => setSel(displayAt({ x: sel.x + sel.width / 2, y: sel.y + sel.height / 2 }))}><Monitor size={16} /></PickerButton>
          {displays.length > 1 && <PickerButton label="All screens" onClick={() => setSel(screen)}><Columns2 size={16} /></PickerButton>}
          {lastFits && !sameAsLast && <PickerButton label="Last area" onClick={() => setSel(last)}><History size={16} /></PickerButton>}
          <PickerButton label="Cancel (Esc)" onClick={cancel}><X size={16} /></PickerButton>
        </div>
      )}
    </div>
  );
}

function PickerButton({ label, off, onClick, children }: { label: string; off?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:bg-white/10 ${off ? "text-white/40" : "text-white/85 hover:text-white"}`}
      title={label}
      aria-label={label}
      aria-pressed={off === undefined ? undefined : !off}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <span className="mx-1 h-5 w-px shrink-0 bg-white/15" aria-hidden="true" />;
}
