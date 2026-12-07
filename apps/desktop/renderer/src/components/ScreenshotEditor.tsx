import { Circle, CircleDot, Copy, Download, Droplet, Highlighter, Minus, MousePointer2, MoveUpRight, Pencil, Pin, Redo2, ScanText, Square, Type, Undo2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { OverlayFrame, ShotAction } from "@shared/contracts";
import { boxOf, COLORS, constrain, drawShape, FONT_FAMILY, fontSize, isTrivial, LINE_HEIGHT, placeToolbar, SIZES, type Box, type DragTool, type Point, type Shape, type Tool } from "@/lib/annotate";

type Meta = Omit<OverlayFrame, "pixels">;
type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
type Drag =
  | { type: "select"; start: Point }
  | { type: "move"; start: Point; orig: Box }
  | { type: "resize"; handle: Handle; orig: Box }
  | { type: "draw"; tool: DragTool; from: Point };
type TextEdit = { at: Point; value: string };

const HANDLES: Array<{ id: Handle; x: number; y: number; cursor: string }> = [
  { id: "nw", x: 0, y: 0, cursor: "nwse-resize" }, { id: "n", x: 0.5, y: 0, cursor: "ns-resize" }, { id: "ne", x: 1, y: 0, cursor: "nesw-resize" },
  { id: "w", x: 0, y: 0.5, cursor: "ew-resize" }, { id: "e", x: 1, y: 0.5, cursor: "ew-resize" },
  { id: "sw", x: 0, y: 1, cursor: "nesw-resize" }, { id: "s", x: 0.5, y: 1, cursor: "ns-resize" }, { id: "se", x: 1, y: 1, cursor: "nwse-resize" }
];

const TOOLS: Array<{ id: Tool; label: string; key: string; icon: ReactNode }> = [
  { id: "pen", label: "Pen", key: "P", icon: <Pencil size={16} /> },
  { id: "marker", label: "Marker", key: "M", icon: <Highlighter size={16} /> },
  { id: "line", label: "Line", key: "L", icon: <Minus size={16} className="-rotate-45" /> },
  { id: "arrow", label: "Arrow", key: "A", icon: <MoveUpRight size={16} /> },
  { id: "rect", label: "Rectangle", key: "R", icon: <Square size={16} /> },
  { id: "ellipse", label: "Circle", key: "O", icon: <Circle size={16} /> },
  { id: "fill", label: "Color area", key: "F", icon: <Square size={16} fill="currentColor" fillOpacity={0.45} /> },
  { id: "dot", label: "Dot", key: "D", icon: <CircleDot size={16} /> },
  { id: "number", label: "Numbered step", key: "N", icon: <span className="flex h-4 w-4 items-center justify-center rounded-full bg-current"><span className="text-[10px] font-bold leading-none text-[#11131e]">1</span></span> },
  { id: "text", label: "Text", key: "T", icon: <Type size={16} /> },
  { id: "blur", label: "Blur", key: "B", icon: <Droplet size={16} /> }
];
const TOOL_KEYS = new Map(TOOLS.map((tool) => [tool.key.toLowerCase(), tool.id]));
const STYLE_KEY = "tt.screenshot.style";

function loadStyle(): { color: string; size: number } {
  try {
    const saved = JSON.parse(localStorage.getItem(STYLE_KEY) ?? "{}");
    return { color: COLORS.includes(saved.color) ? saved.color : COLORS[0], size: SIZES.includes(saved.size) ? saved.size : 1 };
  } catch {
    return { color: COLORS[0], size: 1 };
  }
}

/**
 * Screenshot with annotations: drag a region, adjust it with the handles,
 * draw on it, then copy, save, pin or read its text. Lives on top of the
 * frozen picture of one display (`canvas`).
 */
export function ScreenshotEditor({ meta, canvas }: { meta: Meta; canvas: RefObject<HTMLCanvasElement | null> }) {
  const [sel, setSel] = useState<Box | null>(null);
  const [dragging, setDragging] = useState<Drag["type"] | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [tool, setTool] = useState<Tool | null>(null);
  const [style, setStyle] = useState(loadStyle);
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [undone, setUndone] = useState<Shape[]>([]);
  const [draft, setDraft] = useState<Shape | null>(null);
  const [textEdit, setTextEdit] = useState<TextEdit | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [barSize, setBarSize] = useState({ width: 660, height: 44 });
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const scale = meta.scale;
  const toPicture = (point: Point): Point => ({ x: point.x * scale, y: point.y * scale });
  const inside = (point: Point) => Boolean(sel && point.x >= sel.x && point.x <= sel.x + sel.width && point.y >= sel.y && point.y <= sel.y + sel.height);

  useEffect(() => {
    try { localStorage.setItem(STYLE_KEY, JSON.stringify(style)); } catch { /* not important */ }
  }, [style]);

  // Redraw the annotations, clipped to the selection.
  useEffect(() => {
    const ink = inkRef.current;
    const context = ink?.getContext("2d");
    if (!ink || !context) return;
    context.clearRect(0, 0, ink.width, ink.height);
    if (!sel) return;
    context.save();
    context.beginPath();
    context.rect(sel.x * scale, sel.y * scale, sel.width * scale, sel.height * scale);
    context.clip();
    for (const shape of draft ? [...shapes, draft] : shapes) drawShape(context, shape, scale, canvas.current ?? undefined);
    context.restore();
  }, [shapes, draft, sel, scale, canvas]);

  useLayoutEffect(() => {
    const box = barRef.current?.getBoundingClientRect();
    if (box && (Math.abs(box.width - barSize.width) > 1 || Math.abs(box.height - barSize.height) > 1)) setBarSize({ width: box.width, height: box.height });
  });

  function addShape(shape: Shape) {
    setShapes((list) => [...list, shape]);
    setUndone([]);
  }

  /** The text being typed, as a shape. */
  function textShape(edit: TextEdit | null): Shape | null {
    if (!edit || !edit.value.trim()) return null;
    // The text box has half a line of leading above the letters; the canvas draws from the top of the letters.
    const lead = (fontSize(style.size, scale) * (LINE_HEIGHT - 1)) / 2;
    return { kind: "text", color: style.color, size: style.size, at: { x: edit.at.x, y: edit.at.y + lead }, text: edit.value.replace(/\s+$/, "") };
  }

  function commitText() {
    const shape = textShape(textEdit);
    if (shape) addShape(shape);
    if (textEdit) setTextEdit(null);
  }

  function undo() {
    if (!shapes.length) return;
    setUndone([...undone, shapes[shapes.length - 1]]);
    setShapes(shapes.slice(0, -1));
  }

  function redo() {
    if (!undone.length) return;
    setShapes([...shapes, undone[undone.length - 1]]);
    setUndone(undone.slice(0, -1));
  }

  const cancel = () => window.tt?.overlay.result(meta.session, { kind: "cancel" });

  async function finish(action: ShotAction) {
    const base = canvas.current;
    if (!sel || !base || busy || sel.width < 3 || sel.height < 3) return;
    const x = Math.max(0, Math.round(sel.x * scale));
    const y = Math.max(0, Math.round(sel.y * scale));
    const width = Math.min(meta.width - x, Math.round(sel.width * scale));
    const height = Math.min(meta.height - y, Math.round(sel.height * scale));
    // Reading text works on the untouched picture; the drawings would only get in the way.
    if (action === "text") return window.tt?.overlay.result(meta.session, { kind: "region", x, y, width, height, action });
    setBusy(true);
    const typing = textShape(textEdit);
    const all = typing ? [...shapes, typing] : shapes;
    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    const context = out.getContext("2d")!;
    context.drawImage(base, x, y, width, height, 0, 0, width, height);
    context.translate(-x, -y);
    for (const shape of all) drawShape(context, shape, scale, base);
    const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, "image/png"));
    if (!blob) return setBusy(false);
    window.tt?.overlay.result(meta.session, { kind: "image", action, x, y, width, height, png: new Uint8Array(await blob.arrayBuffer()) });
  }

  // Keyboard: the text box handles its own keys.
  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keyHandler.current = (event) => {
    if (textEdit) return;
    const key = event.key.toLowerCase();
    if (event.key === "Escape") return cancel();
    if (event.ctrlKey || event.metaKey) {
      if (key === "z") { event.preventDefault(); return event.shiftKey ? redo() : undo(); }
      if (key === "y") { event.preventDefault(); return redo(); }
      if (key === "c") { event.preventDefault(); return void finish("copy"); }
      if (key === "s") { event.preventDefault(); return void finish("save"); }
      if (key === "a") { event.preventDefault(); return setSel({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }); }
      return;
    }
    if (event.altKey) return;
    if (event.key === "Enter") return void finish("copy");
    if (!sel) return;
    if (key === "v") return setTool(null);
    if (key === "[" || key === "]") return setStyle((current) => ({ ...current, size: Math.min(3, Math.max(0, current.size + (key === "]" ? 1 : -1))) }));
    const picked = TOOL_KEYS.get(key);
    if (picked) return setTool((current) => (current === picked ? null : picked));
    const step = event.shiftKey ? 10 : 1;
    const moves: Record<string, Point> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      setSel((box) => box && { ...box, x: Math.min(window.innerWidth - box.width, Math.max(0, box.x + move.x)), y: Math.min(window.innerHeight - box.height, Math.max(0, box.y + move.y)) });
    }
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function startDrag(next: Drag, event: React.PointerEvent) {
    drag.current = next;
    setDragging(next.type);
    setPaletteOpen(false);
    rootRef.current?.setPointerCapture(event.pointerId);
  }

  function onPointerDown(event: React.PointerEvent) {
    if (event.button === 2) return cancel();
    if (event.button !== 0 || busy) return;
    const hadText = Boolean(textEdit);
    commitText();
    const point = { x: event.clientX, y: event.clientY };
    if (!inside(point)) return startDrag({ type: "select", start: point }, event);
    if (!tool) return startDrag({ type: "move", start: point, orig: sel! }, event);
    const at = toPicture(point);
    if (tool === "text") {
      // A click away from an open text box only finishes it.
      if (!hadText) setTextEdit({ at, value: "" });
      return;
    }
    if (tool === "dot") return addShape({ kind: "dot", ...style, at });
    if (tool === "number") return addShape({ kind: "number", ...style, at, value: shapes.filter((shape) => shape.kind === "number").length + 1 });
    setDraft(tool === "pen" || tool === "marker" ? { kind: tool, ...style, points: [at] } : { kind: tool, ...style, from: at, to: at });
    startDrag({ type: "draw", tool, from: at }, event);
  }

  function onPointerMove(event: React.PointerEvent) {
    const point = { x: Math.min(window.innerWidth, Math.max(0, event.clientX)), y: Math.min(window.innerHeight, Math.max(0, event.clientY)) };
    setCursor(point);
    const current = drag.current;
    if (!current) return;
    if (current.type === "select") {
      setSel(boxOf(current.start, point));
    } else if (current.type === "move") {
      const { orig } = current;
      setSel({
        ...orig,
        x: Math.min(window.innerWidth - orig.width, Math.max(0, orig.x + point.x - current.start.x)),
        y: Math.min(window.innerHeight - orig.height, Math.max(0, orig.y + point.y - current.start.y))
      });
    } else if (current.type === "resize") {
      const { orig, handle } = current;
      const left = handle.includes("w") ? point.x : orig.x;
      const right = handle.includes("e") ? point.x : orig.x + orig.width;
      const top = handle.includes("n") ? point.y : orig.y;
      const bottom = handle.includes("s") ? point.y : orig.y + orig.height;
      setSel(boxOf({ x: left, y: top }, { x: right, y: bottom }));
    } else {
      const at = toPicture(point);
      setDraft((shape) => {
        if (!shape) return shape;
        if (shape.kind === "pen" || shape.kind === "marker") {
          const last = shape.points[shape.points.length - 1];
          return Math.hypot(at.x - last.x, at.y - last.y) < scale ? shape : { ...shape, points: [...shape.points, at] };
        }
        if ("from" in shape) return { ...shape, to: event.shiftKey ? constrain(current.tool, current.from, at) : at };
        return shape;
      });
    }
  }

  function onPointerUp() {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    setDragging(null);
    if (current.type === "select") {
      setSel((box) => (box && box.width >= 5 && box.height >= 5 ? box : null));
    } else if (current.type === "draw") {
      if (draft && !isTrivial(draft, scale)) addShape(draft);
      setDraft(null);
    }
  }

  const bar = sel ? placeToolbar(sel, barSize, { width: window.innerWidth, height: window.innerHeight }) : null;
  const paletteUp = bar ? bar.top + barSize.height + 104 > window.innerHeight : false;
  const pixels = sel ? { width: Math.round(sel.width * scale), height: Math.round(sel.height * scale) } : null;
  const rootCursor = dragging === "move" ? "move" : cursor && inside(cursor) ? (tool === "text" ? "text" : tool ? "crosshair" : "move") : "crosshair";
  const fontPx = fontSize(style.size, 1);
  const textLines = textEdit ? textEdit.value.split("\n") : [];

  return (
    <div
      ref={rootRef}
      className="absolute inset-0"
      style={{ cursor: rootCursor }}
      onPointerDown={onPointerDown}
      // A press on the picture must not take focus away from the text box it has just opened.
      onMouseDown={(event) => { if (!(event.target instanceof HTMLTextAreaElement)) event.preventDefault(); }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onDoubleClick={(event) => { if (!tool && inside({ x: event.clientX, y: event.clientY })) void finish("copy"); }}
    >
      <canvas ref={inkRef} width={meta.width} height={meta.height} className="pointer-events-none absolute inset-0 h-full w-full" />

      {sel ? (
        // One element: the huge shadow dims everything outside the selection.
        <div className="pointer-events-none absolute border border-accent" style={{ left: sel.x, top: sel.y, width: sel.width, height: sel.height, boxShadow: "0 0 0 100000px rgba(0,0,0,.5)" }}>
          {pixels && pixels.width > 0 && (
            <span className={`absolute left-0 whitespace-nowrap rounded-[6px] bg-black/80 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white ${sel.y < 28 ? "top-1 ml-1" : "bottom-full mb-1.5"}`}>
              {pixels.width} × {pixels.height}
            </span>
          )}
        </div>
      ) : (
        <>
          <div className="pointer-events-none absolute inset-0 bg-black/30" />
          {cursor && (
            <>
              <div className="pointer-events-none absolute inset-x-0 h-px bg-white/50" style={{ top: cursor.y }} />
              <div className="pointer-events-none absolute inset-y-0 w-px bg-white/50" style={{ left: cursor.x }} />
            </>
          )}
        </>
      )}

      {sel && dragging !== "select" && dragging !== "draw" && HANDLES.map((handle) => (
        <div
          key={handle.id}
          className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[2px] border border-white bg-accent shadow"
          style={{ left: sel.x + sel.width * handle.x, top: sel.y + sel.height * handle.y, cursor: handle.cursor }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.stopPropagation();
            commitText();
            startDrag({ type: "resize", handle: handle.id, orig: sel }, event);
          }}
        />
      ))}

      {textEdit && (
        <textarea
          autoFocus
          value={textEdit.value}
          spellCheck={false}
          rows={Math.max(1, textLines.length)}
          className="absolute resize-none overflow-hidden border border-dashed border-white/70 bg-black/10 p-0 outline-none"
          style={{
            left: textEdit.at.x / scale - 1,
            top: textEdit.at.y / scale - 1,
            width: `${Math.max(4, ...textLines.map((line) => line.length + 2))}ch`,
            color: style.color,
            caretColor: style.color,
            fontFamily: FONT_FAMILY,
            fontSize: fontPx,
            fontWeight: 600,
            lineHeight: LINE_HEIGHT,
            whiteSpace: "pre"
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onChange={(event) => setTextEdit({ ...textEdit, value: event.target.value })}
          onBlur={commitText}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape") setTextEdit(null);
            else if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); commitText(); }
          }}
        />
      )}

      {sel && bar && (
        <div
          ref={barRef}
          role="toolbar"
          aria-label="Screenshot tools"
          className={`absolute flex cursor-default items-center gap-0.5 rounded-[12px] border border-white/15 bg-[#11131e]/95 p-1 text-white shadow-[0_8px_30px_rgba(0,0,0,.45)] transition-opacity ${dragging ? "pointer-events-none opacity-0" : ""}`}
          style={{ left: bar.left, top: bar.top }}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          // Keep focus where it is, so choosing a colour doesn't close an open text box.
          onMouseDown={(event) => event.preventDefault()}
        >
          <BarButton label="Move (V)" active={!tool} onClick={() => { commitText(); setTool(null); }}><MousePointer2 size={16} /></BarButton>
          {TOOLS.map((item) => (
            <BarButton key={item.id} label={`${item.label} (${item.key})`} active={tool === item.id} onClick={() => { commitText(); setTool(tool === item.id ? null : item.id); }}>{item.icon}</BarButton>
          ))}
          <Divider />
          <div className="relative">
            <BarButton label="Color and size" active={paletteOpen} onClick={() => setPaletteOpen(!paletteOpen)}>
              <span className="h-4 w-4 rounded-full border border-white/50" style={{ background: style.color }} />
            </BarButton>
            {paletteOpen && (
              <div className={`absolute left-1/2 w-[154px] -translate-x-1/2 rounded-[12px] border border-white/15 bg-[#11131e] p-2 shadow-[0_8px_30px_rgba(0,0,0,.45)] ${paletteUp ? "bottom-full mb-2" : "top-full mt-2"}`}>
                <div className="grid grid-cols-5 gap-1.5">
                  {COLORS.map((color) => (
                    <button key={color} className={`h-6 w-6 rounded-full border ${style.color === color ? "border-white ring-2 ring-accent" : "border-white/30"}`} style={{ background: color }} aria-label={color} aria-pressed={style.color === color} onClick={() => setStyle({ ...style, color })} />
                  ))}
                </div>
                <div className="mt-2 flex items-center justify-between border-t border-white/10 pt-2">
                  {SIZES.map((size) => (
                    <button key={size} className={`flex h-7 w-7 items-center justify-center rounded-[8px] ${style.size === size ? "bg-white/15" : "hover:bg-white/10"}`} aria-label={`Size ${size + 1}`} aria-pressed={style.size === size} onClick={() => setStyle({ ...style, size })}>
                      <span className="rounded-full" style={{ width: 4 + size * 4, height: 4 + size * 4, background: style.color }} />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <BarButton label="Undo (Ctrl+Z)" disabled={!shapes.length} onClick={undo}><Undo2 size={16} /></BarButton>
          <BarButton label="Redo (Ctrl+Y)" disabled={!undone.length} onClick={redo}><Redo2 size={16} /></BarButton>
          <Divider />
          <BarButton label="Copy text" onClick={() => void finish("text")}><ScanText size={16} /></BarButton>
          <BarButton label="Pin on screen" onClick={() => void finish("pin")}><Pin size={16} /></BarButton>
          <BarButton label="Save (Ctrl+S)" onClick={() => void finish("save")}><Download size={16} /></BarButton>
          <button className="ml-0.5 inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-accent px-2.5 text-[12px] font-semibold text-[#11131e] hover:opacity-90" title="Copy (Enter)" onClick={() => void finish("copy")}>
            <Copy size={14} /> Copy
          </button>
          <BarButton label="Close (Esc)" onClick={cancel}><X size={16} /></BarButton>
        </div>
      )}
    </div>
  );
}

function BarButton({ label, active, disabled, onClick, children }: { label: string; active?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] transition disabled:opacity-30 ${active ? "bg-accent/25 text-accent" : "text-white/80 hover:bg-white/10 hover:text-white"}`}
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <span className="mx-1 h-5 w-px shrink-0 bg-white/15" aria-hidden="true" />;
}
