import { Monitor, Pin, Type, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { OverlayFrame, OverlayMode } from "@shared/contracts";
import { formatColor, rgbToHex, type Rgb } from "@/lib/color";
import { ScreenshotEditor } from "@/components/ScreenshotEditor";

type Meta = Omit<OverlayFrame, "pixels">;
type Point = { x: number; y: number };

type RegionMode = Exclude<OverlayMode, "color" | "shot">;
const REGION_LABELS: Record<RegionMode, { label: string; icon: typeof Type }> = {
  text: { label: "Copy text", icon: Type },
  pin: { label: "Pin", icon: Pin },
  record: { label: "Drag the area to record", icon: Video }
};
/** Pixels shown across the colour loupe, from closest to widest. */
const LOUPE_SPANS = [7, 11, 15, 21, 31];
const LOUPE_SIZE = 168;

/**
 * Full-screen window showing a frozen picture of one display. The user drags
 * a region or picks a pixel on it; coordinates sent back are picture pixels.
 */
export function OverlayPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [meta, setMeta] = useState<Meta | null>(null);

  useEffect(() => {
    document.documentElement.classList.add("dark");
    document.body.style.background = "#000";
    const bridge = window.tt?.overlay;
    if (!bridge) return;
    const offFrame = bridge.onFrame((frame) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = frame.width;
      canvas.height = frame.height;
      canvas.getContext("2d", { willReadFrequently: true })!.putImageData(toImageData(frame), 0, 0);
      const { pixels: _pixels, ...rest } = frame;
      setMeta(rest);
      // Ask to be shown once the picture is drawn. A hidden window gets no
      // animation frames, so a timer does the asking.
      window.setTimeout(() => bridge.shown(frame.session), 0);
    });
    const offClear = bridge.onClear(() => {
      setMeta(null);
      if (canvasRef.current) canvasRef.current.width = canvasRef.current.height = 0;
    });
    void bridge.ready();
    return () => {
      offFrame();
      offClear();
    };
  }, []);

  return (
    <div className="fixed inset-0 select-none overflow-hidden bg-black" onContextMenu={(event) => event.preventDefault()}>
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      {meta && (meta.mode === "color"
        ? <ColorPicker key={meta.session} meta={meta} canvas={canvasRef} />
        : meta.mode === "shot"
          ? <ScreenshotEditor key={meta.session} meta={meta} canvas={canvasRef} />
          : <RegionSelect key={meta.session} meta={meta} mode={meta.mode} />)}
    </div>
  );
}

/** The main process sends BGRA; canvas wants RGBA. */
function toImageData(frame: OverlayFrame) {
  const source = frame.pixels.byteOffset % 4 === 0 ? frame.pixels : frame.pixels.slice();
  const count = frame.width * frame.height;
  const from = new Uint32Array(source.buffer, source.byteOffset, count);
  const out = new Uint8ClampedArray(count * 4);
  const to = new Uint32Array(out.buffer);
  for (let i = 0; i < count; i++) {
    const value = from[i];
    to[i] = 0xff000000 | (value & 0x0000ff00) | ((value & 0xff) << 16) | ((value >>> 16) & 0xff);
  }
  return new ImageData(out, frame.width, frame.height);
}

function useCancelKeys(session: number, extra?: (event: KeyboardEvent) => void) {
  const extraRef = useRef(extra);
  extraRef.current = extra;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") window.tt?.overlay.result(session, { kind: "cancel" });
      else extraRef.current?.(event);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session]);
}

function RegionSelect({ meta, mode }: { meta: Meta; mode: RegionMode }) {
  const [start, setStart] = useState<Point | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const wholeScreen = () => window.tt?.overlay.result(meta.session, { kind: "region", x: 0, y: 0, width: meta.width, height: meta.height });
  // Recording can also take the whole screen: Enter, or the button at the top.
  useCancelKeys(meta.session, (event) => { if (mode === "record" && event.key === "Enter") wholeScreen(); });
  const { label, icon: Icon } = REGION_LABELS[mode];
  // With several displays in one window, the label sits on the display the pointer is on.
  const home = (cursor && meta.screens?.find((item) => cursor.x >= item.x && cursor.x < item.x + item.width && cursor.y >= item.y && cursor.y < item.y + item.height)) || meta.screens?.[0] || { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };

  const rect = start && cursor ? { x: Math.min(start.x, cursor.x), y: Math.min(start.y, cursor.y), width: Math.abs(cursor.x - start.x), height: Math.abs(cursor.y - start.y) } : null;
  const pixels = rect ? { width: Math.round(rect.width * meta.scale), height: Math.round(rect.height * meta.scale) } : null;

  function finish() {
    if (!rect || rect.width < 3 || rect.height < 3) {
      setStart(null);
      return;
    }
    window.tt?.overlay.result(meta.session, {
      kind: "region",
      x: rect.x * meta.scale,
      y: rect.y * meta.scale,
      width: rect.width * meta.scale,
      height: rect.height * meta.scale
    });
  }

  return (
    <div
      className="absolute inset-0 cursor-crosshair"
      onPointerDown={(event) => {
        if (event.button !== 0) return window.tt?.overlay.result(meta.session, { kind: "cancel" });
        event.currentTarget.setPointerCapture(event.pointerId);
        setStart({ x: event.clientX, y: event.clientY });
        setCursor({ x: event.clientX, y: event.clientY });
      }}
      onPointerMove={(event) => setCursor({ x: event.clientX, y: event.clientY })}
      onPointerUp={(event) => { if (event.button === 0 && start) finish(); }}
    >
      {rect ? (
        // One element: the huge shadow dims everything outside the selection.
        <div className="pointer-events-none absolute border border-accent" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height, boxShadow: "0 0 0 100000px rgba(0,0,0,.5)" }}>
          {pixels && pixels.width > 0 && (
            <span className={`absolute right-0 whitespace-nowrap rounded-[6px] bg-black/80 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white ${rect.y + rect.height + 28 > window.innerHeight ? "bottom-1 mr-1" : "top-full mt-1.5"}`}>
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
      {!start && (
        <div style={{ left: home.x + home.width / 2, top: home.y + 20 }} className="pointer-events-none absolute flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/15 bg-[#11131e]/90 px-3.5 py-1.5 text-[13px] font-semibold text-white shadow-lg">
          <Icon size={15} className="text-accent" /> {label}
          {mode === "record" && (
            <button
              className="pointer-events-auto -mr-2 ml-1 flex cursor-pointer items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-[12px] font-semibold text-[#11131e] hover:opacity-90"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={wholeScreen}
            >
              <Monitor size={13} /> Whole screen <kbd className="rounded bg-black/15 px-1 text-[10px]">Enter</kbd>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ColorPicker({ meta, canvas }: { meta: Meta; canvas: React.RefObject<HTMLCanvasElement | null> }) {
  // The picked pixel, in picture pixels. Arrow keys move it one pixel at a time.
  const [point, setPoint] = useState<Point | null>(null);
  const [zoom, setZoom] = useState(1);
  const loupeRef = useRef<HTMLCanvasElement>(null);
  const span = LOUPE_SPANS[zoom];

  const clampPoint = (next: Point) => ({ x: Math.min(meta.width - 1, Math.max(0, next.x)), y: Math.min(meta.height - 1, Math.max(0, next.y)) });
  const colorAt = (at: Point): Rgb | null => {
    const context = canvas.current?.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    const [r, g, b] = context.getImageData(at.x, at.y, 1, 1).data;
    return { r, g, b };
  };
  const pick = (keepOpen: boolean) => {
    const color = point && colorAt(point);
    if (color) window.tt?.overlay.result(meta.session, { kind: "color", ...color, keepOpen });
  };

  useCancelKeys(meta.session, (event) => {
    const step = event.shiftKey ? 10 : 1;
    const moves: Record<string, Point> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      setPoint((current) => (current ? clampPoint({ x: current.x + move.x, y: current.y + move.y }) : current));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      pick(event.shiftKey);
    }
  });

  // Redraw the magnified pixels around the point.
  useEffect(() => {
    const loupe = loupeRef.current;
    const source = canvas.current;
    if (!loupe || !source || !point) return;
    const context = loupe.getContext("2d")!;
    const half = (span - 1) / 2;
    const cell = LOUPE_SIZE / span;
    context.imageSmoothingEnabled = false;
    context.fillStyle = "#11131e";
    context.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);
    context.drawImage(source, point.x - half, point.y - half, span, span, 0, 0, LOUPE_SIZE, LOUPE_SIZE);
    if (cell >= 8) {
      context.strokeStyle = "rgba(0,0,0,.18)";
      context.lineWidth = 1;
      context.beginPath();
      for (let i = 1; i < span; i++) {
        const offset = Math.round(i * cell) + 0.5;
        context.moveTo(offset, 0);
        context.lineTo(offset, LOUPE_SIZE);
        context.moveTo(0, offset);
        context.lineTo(LOUPE_SIZE, offset);
      }
      context.stroke();
    }
    // Mark the pixel that will be picked.
    const at = half * cell;
    context.lineWidth = 1;
    context.strokeStyle = "#000";
    context.strokeRect(Math.round(at) - 0.5, Math.round(at) - 0.5, Math.round(cell) + 1, Math.round(cell) + 1);
    context.strokeStyle = "#fff";
    context.strokeRect(Math.round(at) + 0.5, Math.round(at) + 0.5, Math.round(cell) - 1, Math.round(cell) - 1);
  }, [point, span, canvas]);

  const color = point ? colorAt(point) : null;
  const css = point ? { x: (point.x + 0.5) / meta.scale, y: (point.y + 0.5) / meta.scale } : null;
  const below = css ? css.y + LOUPE_SIZE / 2 + 64 < window.innerHeight : true;
  // Keep the read-out on screen when the pointer is near a side edge.
  const labelShift = css ? Math.min(Math.max(css.x, 100), window.innerWidth - 100) - css.x : 0;
  return (
    <div
      className="absolute inset-0 cursor-none"
      onPointerMove={(event) => setPoint(clampPoint({ x: Math.floor(event.clientX * meta.scale), y: Math.floor(event.clientY * meta.scale) }))}
      onPointerDown={(event) => {
        if (event.button !== 0) return window.tt?.overlay.result(meta.session, { kind: "cancel" });
        pick(event.shiftKey);
      }}
      onWheel={(event) => setZoom((current) => Math.min(LOUPE_SPANS.length - 1, Math.max(0, current + (event.deltaY > 0 ? 1 : -1))))}
    >
      {css && color && (
        <div className="pointer-events-none absolute" style={{ left: css.x, top: css.y }}>
          <canvas
            ref={loupeRef}
            width={LOUPE_SIZE}
            height={LOUPE_SIZE}
            className="absolute rounded-full shadow-[0_8px_30px_rgba(0,0,0,.5)]"
            style={{ left: -LOUPE_SIZE / 2, top: -LOUPE_SIZE / 2, width: LOUPE_SIZE, height: LOUPE_SIZE, border: `4px solid ${rgbToHex(color)}`, outline: "1px solid rgba(255,255,255,.9)" }}
          />
          <div
            className="absolute flex -translate-x-1/2 items-center gap-2.5 whitespace-nowrap rounded-[12px] border border-white/15 bg-[#11131e]/95 py-1.5 pl-1.5 pr-3 text-white shadow-lg"
            style={{ left: labelShift, ...(below ? { top: LOUPE_SIZE / 2 + 12 } : { bottom: LOUPE_SIZE / 2 + 12 }) }}
          >
            <span className="h-8 w-8 rounded-[8px] border border-white/25" style={{ background: rgbToHex(color) }} />
            <span className="leading-tight">
              <span className="block font-mono text-[14px] font-semibold tracking-wide">{rgbToHex(color)}</span>
              <span className="block font-mono text-[11px] text-white/60">{formatColor(color, "rgb")}</span>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
