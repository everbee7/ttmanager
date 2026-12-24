import { Circle, CircleDot, Copy, Download, Droplet, Highlighter, Minus, MousePointer2, MoveUpRight, Pencil, Pin, QrCode, Redo2, ScanText, Square, Trash2, Type, Undo2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { OverlayFrame, QrAction, ShotAction } from "@shared/contracts";
import { QrCard } from "@/components/QrCard";
import { scanCanvas } from "@/lib/qrImage";
import { boxOf, COLORS, constrain, drawShape, FONT_FAMILY, FONT_SIZES, isTrivial, LINE_HEIGHT, placeToolbar, SIZES, stepFont, textAt, textBox, textFont, type Box, type DragTool, type Point, type Shape, type TextShape, type Tool } from "@/lib/annotate";

type Meta = Omit<OverlayFrame, "pixels">;
type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
type Drag =
  | { type: "select"; start: Point }
  | { type: "move"; start: Point; orig: Box }
  | { type: "resize"; handle: Handle; orig: Box }
  | { type: "draw"; tool: DragTool; from: Point }
  /** A text already on the picture; `edit` opens it when it was only clicked. */
  | { type: "text"; index: number; start: Point; orig: Point; edit: boolean };
/** The text box: a new text, or the one at `index` opened again. */
type TextEdit = { index: number | null; at: Point; value: string };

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

function loadStyle(): { color: string; size: number; font: number } {
  try {
    const saved = JSON.parse(localStorage.getItem(STYLE_KEY) ?? "{}");
    return { color: COLORS.includes(saved.color) ? saved.color : COLORS[0], size: SIZES.includes(saved.size) ? saved.size : 1, font: FONT_SIZES.includes(saved.font) ? saved.font : 24 };
  } catch {
    return { color: COLORS[0], size: 1, font: 24 };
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
  /** The drawing before each change, and the ones undone. */
  const [past, setPast] = useState<Shape[][]>([]);
  const [future, setFuture] = useState<Shape[][]>([]);
  const [draft, setDraft] = useState<Shape | null>(null);
  const [textEdit, setTextEdit] = useState<TextEdit | null>(null);
  const editing = useRef<TextEdit | null>(null);
  /** The text that is selected, to restyle, move or delete it. */
  const [picked, setPicked] = useState<number | null>(null);
  /** The selected text while it is dragged. */
  const [moving, setMoving] = useState<{ index: number; at: Point } | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [barSize, setBarSize] = useState({ width: 660, height: 44 });
  const [busy, setBusy] = useState(false);
  /** The QR codes within the selection, and whether they are shown. */
  const [codes, setCodes] = useState<string[]>([]);
  const [codesOpen, setCodesOpen] = useState(false);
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
    shapes.forEach((shape, index) => {
      // The text in the text box is not drawn under it as well.
      if (textEdit?.index === index) return;
      drawShape(context, moving?.index === index && shape.kind === "text" ? { ...shape, at: moving.at } : shape, scale, canvas.current ?? undefined);
    });
    if (draft) drawShape(context, draft, scale, canvas.current ?? undefined);
    context.restore();
  }, [shapes, draft, sel, scale, canvas, moving, textEdit?.index]);

  // Once the selection rests, it is searched for QR codes.
  useEffect(() => {
    if (dragging === "select" || dragging === "resize" || dragging === "move") return;
    if (!sel) return setCodes([]);
    const timer = window.setTimeout(() => {
      if (canvas.current) setCodes(scanCanvas(canvas.current, { x: sel.x * scale, y: sel.y * scale, width: sel.width * scale, height: sel.height * scale }).map((code) => code.text));
    }, 150);
    return () => window.clearTimeout(timer);
  }, [sel, dragging, canvas, scale]);

  useLayoutEffect(() => {
    const box = barRef.current?.getBoundingClientRect();
    if (box && (Math.abs(box.width - barSize.width) > 1 || Math.abs(box.height - barSize.height) > 1)) setBarSize({ width: box.width, height: box.height });
  });

  function apply(next: Shape[]) {
    setPast([...past, shapes]);
    setFuture([]);
    setShapes(next);
  }
  const addShape = (shape: Shape) => apply([...shapes, shape]);
  const replaced = (index: number, shape: Shape) => shapes.map((one, place) => (place === index ? shape : one));

  /** The width of a line of text on the picture. */
  function measure(line: string, font: string) {
    const context = inkRef.current?.getContext("2d");
    if (!context) return 0;
    context.save();
    context.font = font;
    const { width } = context.measureText(line);
    context.restore();
    return width;
  }

  function openText(next: TextEdit | null) {
    editing.current = next;
    setTextEdit(next);
  }

  /** The text box has half a line of leading above the letters; the canvas draws from the top of the letters. */
  const lead = (font: number) => (font * scale * (LINE_HEIGHT - 1)) / 2;

  /** Colour, stroke size or font size: for what is drawn next, and for the text that is selected. */
  function restyle(change: Partial<typeof style>) {
    const next = { ...style, ...change };
    setStyle(next);
    const shape = picked === null ? null : shapes[picked];
    if (shape?.kind === "text" && (shape.color !== next.color || shape.font !== next.font)) apply(replaced(picked!, { ...shape, color: next.color, font: next.font }));
  }

  /** Selects a text and takes over its colour and size, so the options show them. */
  function pickText(index: number) {
    const shape = shapes[index];
    if (shape?.kind !== "text") return;
    setPicked(index);
    setStyle((current) => ({ ...current, color: shape.color, font: shape.font }));
  }

  function editText(index: number) {
    const shape = shapes[index];
    if (shape?.kind !== "text") return;
    pickText(index);
    setPicked(null);
    openText({ index, at: { x: shape.at.x, y: shape.at.y - lead(shape.font) }, value: shape.text });
  }

  function removePicked() {
    if (picked === null) return;
    apply(shapes.filter((_, index) => index !== picked));
    setPicked(null);
  }

  /** The text being typed, as a shape. */
  function textShape(edit: TextEdit): TextShape | null {
    if (!edit.value.trim()) return null;
    return { kind: "text", color: style.color, size: style.size, font: style.font, at: { x: edit.at.x, y: edit.at.y + lead(style.font) }, text: edit.value.replace(/\s+$/, "") };
  }

  /** The drawing with what is in the text box. A text that was emptied is gone. */
  function withText(edit: TextEdit | null): Shape[] {
    if (!edit) return shapes;
    const shape = textShape(edit);
    if (edit.index === null) return shape ? [...shapes, shape] : shapes;
    return shape ? replaced(edit.index, shape) : shapes.filter((_, index) => index !== edit.index);
  }

  /** Puts the text on the picture; `keep` leaves it selected. */
  function commitText(keep = false) {
    const edit = editing.current;
    if (!edit) return;
    openText(null);
    const next = withText(edit);
    if (JSON.stringify(next) !== JSON.stringify(shapes)) apply(next);
    if (keep && edit.value.trim()) setPicked(edit.index ?? shapes.length);
  }

  function undo() {
    setPicked(null);
    if (editing.current) return openText(null);
    if (!past.length) return;
    setFuture([shapes, ...future]);
    setShapes(past[past.length - 1]);
    setPast(past.slice(0, -1));
  }

  function redo() {
    setPicked(null);
    if (!future.length) return;
    setPast([...past, shapes]);
    setShapes(future[0]);
    setFuture(future.slice(1));
  }

  const cancel = () => window.tt?.overlay.result(meta.session, { kind: "cancel" });
  const useCode = (action: QrAction, text: string) => {
    if (sel) window.tt?.overlay.result(meta.session, { kind: "qr", action, text, x: sel.x * scale, y: sel.y * scale, width: sel.width * scale, height: sel.height * scale });
  };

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
    const all = withText(editing.current);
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
    if (event.key === "Escape") return picked === null ? cancel() : setPicked(null);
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
    if (picked !== null && (event.key === "Delete" || event.key === "Backspace")) return removePicked();
    if (key === "v") return chooseTool(null);
    if ((key === "[" || key === "]") && textMode) return restyle({ font: stepFont(style.font, key === "]" ? 1 : -1) });
    if (key === "[" || key === "]") return setStyle((current) => ({ ...current, size: Math.min(3, Math.max(0, current.size + (key === "]" ? 1 : -1))) }));
    const wanted = TOOL_KEYS.get(key);
    if (wanted) return chooseTool(tool === wanted ? null : wanted);
    const step = event.shiftKey ? 10 : 1;
    const moves: Record<string, Point> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      const text = picked === null ? null : shapes[picked];
      if (text?.kind === "text") return apply(replaced(picked!, { ...text, at: { x: text.at.x + move.x * scale, y: text.at.y + move.y * scale } }));
      setSel((box) => box && { ...box, x: Math.min(window.innerWidth - box.width, Math.max(0, box.x + move.x)), y: Math.min(window.innerHeight - box.height, Math.max(0, box.y + move.y)) });
    }
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function chooseTool(next: Tool | null) {
    commitText();
    setPicked(null);
    setTool(next);
  }

  function startDrag(next: Drag, event: React.PointerEvent) {
    drag.current = next;
    setDragging(next.type);
    setPaletteOpen(false);
    setCodesOpen(false);
    rootRef.current?.setPointerCapture(event.pointerId);
  }

  function onPointerDown(event: React.PointerEvent) {
    if (event.button === 2) return cancel();
    if (event.button !== 0 || busy) return;
    const hadText = Boolean(editing.current);
    commitText();
    if (picked !== null) setPicked(null);
    const point = { x: event.clientX, y: event.clientY };
    if (!inside(point)) return startDrag({ type: "select", start: point }, event);
    // A text on the picture can be taken again: a drag moves it, a click selects it or opens it.
    const hit = !hadText && (!tool || tool === "text") ? textAt(shapes, toPicture(point), scale, measure) : -1;
    const text = shapes[hit];
    if (text?.kind === "text") {
      pickText(hit);
      return startDrag({ type: "text", index: hit, start: point, orig: text.at, edit: tool === "text" || picked === hit }, event);
    }
    if (!tool) return startDrag({ type: "move", start: point, orig: sel! }, event);
    const at = toPicture(point);
    if (tool === "text") {
      // A click away from an open text box only finishes it.
      if (!hadText) openText({ index: null, at, value: "" });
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
    } else if (current.type === "text") {
      // A shaky click is not a move.
      if (moving || Math.hypot(point.x - current.start.x, point.y - current.start.y) >= 3) {
        setMoving({ index: current.index, at: { x: current.orig.x + (point.x - current.start.x) * scale, y: current.orig.y + (point.y - current.start.y) * scale } });
      }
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
    } else if (current.type === "text") {
      const text = shapes[current.index];
      if (moving && text?.kind === "text") apply(replaced(current.index, { ...text, at: moving.at }));
      else if (current.edit) editText(current.index);
      setMoving(null);
    } else if (current.type === "draw") {
      if (draft && !isTrivial(draft, scale)) addShape(draft);
      setDraft(null);
    }
  }

  const bar = sel ? placeToolbar(sel, barSize, { width: window.innerWidth, height: window.innerHeight }) : null;
  const paletteUp = bar ? bar.top + barSize.height + 104 > window.innerHeight : false;
  const pixels = sel ? { width: Math.round(sel.width * scale), height: Math.round(sel.height * scale) } : null;
  /** Texts have their options in sight; the other tools keep them behind the colour button. */
  const textMode = tool === "text" || textEdit !== null || picked !== null;
  const optionsUp = bar ? (bar.side === "below" ? bar.top + barSize.height + 56 > window.innerHeight : bar.top >= 56) : false;
  const onText = cursor && !dragging && (!tool || tool === "text") && inside(cursor) ? textAt(shapes, toPicture(cursor), scale, measure) >= 0 : false;
  const rootCursor = dragging === "move" || dragging === "text" || onText ? "move" : cursor && inside(cursor) ? (tool === "text" ? "text" : tool ? "crosshair" : "move") : "crosshair";
  const pickedShape = picked === null ? null : shapes[picked];
  const outline = pickedShape?.kind === "text" ? textBox(moving ? { ...pickedShape, at: moving.at } : pickedShape, scale, measure) : null;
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
      onDoubleClick={(event) => { if (!tool && !editing.current && picked === null && inside({ x: event.clientX, y: event.clientY })) void finish("copy"); }}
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

      {outline && (
        <div className="pointer-events-none absolute rounded-[3px] border border-dashed border-white shadow-[0_0_0_1px_rgba(0,0,0,.45)]" style={{ left: outline.x / scale - 5, top: outline.y / scale - 5, width: outline.width / scale + 10, height: outline.height / scale + 10 }} />
      )}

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
            width: Math.max(...textLines.map((line) => measure(line, textFont(style.font)))) + style.font * 1.5,
            color: style.color,
            caretColor: style.color,
            fontFamily: FONT_FAMILY,
            fontSize: style.font,
            fontWeight: 600,
            lineHeight: LINE_HEIGHT,
            whiteSpace: "pre"
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onChange={(event) => openText({ ...textEdit, value: event.target.value })}
          onBlur={() => commitText()}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape") openText(null);
            else if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); commitText(true); }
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
          {textMode && (
            <div role="group" aria-label="Text options" className={`absolute right-0 flex items-center gap-1.5 rounded-[12px] border border-white/15 bg-[#11131e]/95 px-2 py-1.5 shadow-[0_8px_30px_rgba(0,0,0,.45)] ${optionsUp ? "bottom-full mb-2" : "top-full mt-2"}`}>
              {COLORS.map((color) => (
                <button key={color} type="button" className={`h-6 w-6 shrink-0 rounded-full border ${style.color === color ? "border-white ring-2 ring-accent" : "border-white/30"}`} style={{ background: color }} title="Text color" aria-label={`Text color ${color}`} aria-pressed={style.color === color} onClick={() => restyle({ color })} />
              ))}
              <Divider />
              {FONT_SIZES.map((font) => (
                <button key={font} type="button" className={`h-7 min-w-8 shrink-0 rounded-[8px] px-1.5 text-[12px] tabular-nums ${style.font === font ? "bg-accent font-semibold text-[#11131e]" : "text-white/80 hover:bg-white/10 hover:text-white"}`} title="Font size" aria-label={`Font size ${font}`} aria-pressed={style.font === font} onClick={() => restyle({ font })}>{font}</button>
              ))}
              {picked !== null && (
                <>
                  <Divider />
                  <BarButton label="Delete text (Del)" onClick={removePicked}><Trash2 size={15} /></BarButton>
                </>
              )}
            </div>
          )}
          {codesOpen && codes.length > 0 && (
            <div className={`absolute right-0 max-h-[320px] w-[340px] space-y-2 overflow-auto ${bar.top + barSize.height + 190 > window.innerHeight ? "bottom-full mb-2" : "top-full mt-2"}`}>
              {codes.map((text) => <QrCard key={text} text={text} onAct={useCode} className="bg-[#11131e]" />)}
            </div>
          )}
          <BarButton label="Move (V)" active={!tool} onClick={() => chooseTool(null)}><MousePointer2 size={16} /></BarButton>
          {TOOLS.map((item) => (
            <BarButton key={item.id} label={`${item.label} (${item.key})`} active={tool === item.id} onClick={() => chooseTool(tool === item.id ? null : item.id)}>{item.icon}</BarButton>
          ))}
          <Divider />
          <div className="relative">
            <BarButton label="Color and size" active={paletteOpen || textMode} onClick={() => setPaletteOpen(!paletteOpen && !textMode)}>
              <span className="h-4 w-4 rounded-full border border-white/50" style={{ background: style.color }} />
            </BarButton>
            {paletteOpen && !textMode && (
              <div className={`absolute left-1/2 w-[154px] -translate-x-1/2 rounded-[12px] border border-white/15 bg-[#11131e] p-2 shadow-[0_8px_30px_rgba(0,0,0,.45)] ${paletteUp ? "bottom-full mb-2" : "top-full mt-2"}`}>
                <div className="grid grid-cols-5 gap-1.5">
                  {COLORS.map((color) => (
                    <button key={color} className={`h-6 w-6 rounded-full border ${style.color === color ? "border-white ring-2 ring-accent" : "border-white/30"}`} style={{ background: color }} aria-label={color} aria-pressed={style.color === color} onClick={() => restyle({ color })} />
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
          <BarButton label="Undo (Ctrl+Z)" disabled={!past.length && !textEdit} onClick={undo}><Undo2 size={16} /></BarButton>
          <BarButton label="Redo (Ctrl+Y)" disabled={!future.length} onClick={redo}><Redo2 size={16} /></BarButton>
          <Divider />
          {codes.length > 0 && <BarButton label="QR code" active={codesOpen} onClick={() => setCodesOpen(!codesOpen)}><QrCode size={16} /></BarButton>}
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
