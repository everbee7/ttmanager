import { QrCode } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { OverlayFrame, QrAction } from "@shared/contracts";
import { boxOf, type Box, type Point } from "@/lib/annotate";
import { scanCanvas } from "@/lib/qrImage";
import type { FoundQr } from "@/lib/qrScan";
import { mainAct, QrCard } from "./QrCard";

type Meta = Omit<OverlayFrame, "pixels">;
const CARD = { width: 340, height: 170 };

/** The box around a code, in pixels of the window. */
export function codeBox(code: FoundQr, scale: number): Box {
  const xs = code.corners.map((point) => point.x / scale), ys = code.corners.map((point) => point.y / scale);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The corners a little outside the code, so that the line does not cover it. */
function outline(code: FoundQr, scale: number) {
  const x = code.corners.reduce((sum, point) => sum + point.x, 0) / 4, y = code.corners.reduce((sum, point) => sum + point.y, 0) / 4;
  return code.corners.map((point) => {
    const away = 1 + (12 * scale) / Math.hypot(point.x - x, point.y - y);
    return `${(x + (point.x - x) * away) / scale},${(y + (point.y - y) * away) / scale}`;
  }).join(" ");
}

/** The QR codes on the frozen screen, outlined. A region can be dragged around one that was missed. */
export function QrPicker({ meta, canvas }: { meta: Meta; canvas: RefObject<HTMLCanvasElement | null> }) {
  const [codes, setCodes] = useState<FoundQr[] | null>(null);
  const [picked, setPicked] = useState(0);
  const [start, setStart] = useState<Point | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const { scale, session } = meta;
  const drag = start && cursor ? boxOf(start, cursor) : null;
  const code = codes?.[picked];

  const cancel = () => window.tt?.overlay.result(session, { kind: "cancel" });
  function act(action: QrAction, text: string) {
    if (!code) return;
    const box = codeBox(code, scale);
    window.tt?.overlay.result(session, { kind: "qr", action, text, x: box.x * scale, y: box.y * scale, width: Math.max(8, box.width * scale), height: Math.max(8, box.height * scale) });
  }

  useEffect(() => {
    // The frozen screen is shown first, then searched.
    const timer = window.setTimeout(() => setCodes(canvas.current ? scanCanvas(canvas.current) : []), 40);
    return () => window.clearTimeout(timer);
  }, [canvas]);

  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event) => {
    if (event.key === "Escape") return cancel();
    if (event.key === "Tab" && codes && codes.length > 1) {
      event.preventDefault();
      setPicked((picked + (event.shiftKey ? codes.length - 1 : 1)) % codes.length);
    } else if (event.key === "Enter" && code && !(event.target instanceof HTMLButtonElement)) mainAct(code.text, act);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function finishDrag() {
    setStart(null);
    if (!drag || drag.width < 12 || drag.height < 12 || !canvas.current) return;
    setCodes(scanCanvas(canvas.current, { x: drag.x * scale, y: drag.y * scale, width: drag.width * scale, height: drag.height * scale }));
    setPicked(0);
  }

  const screens = meta.screens ?? [{ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }];
  const on = (point: Point) => screens.find((item) => point.x >= item.x && point.x < item.x + item.width && point.y >= item.y && point.y < item.y + item.height) ?? screens[0];
  const home = cursor ? on(cursor) : screens[0];
  const box = code ? codeBox(code, scale) : null;
  const place = box && cardPlace(box, on({ x: box.x + box.width / 2, y: box.y + box.height / 2 }));

  return (
    <div
      className="absolute inset-0 cursor-crosshair"
      onPointerDown={(event) => {
        if (event.button !== 0) return cancel();
        event.currentTarget.setPointerCapture(event.pointerId);
        setStart({ x: event.clientX, y: event.clientY });
        setCursor({ x: event.clientX, y: event.clientY });
      }}
      onPointerMove={(event) => setCursor({ x: event.clientX, y: event.clientY })}
      onPointerUp={() => { if (start) finishDrag(); }}
    >
      <svg className="pointer-events-none absolute inset-0 h-full w-full">
        <defs>
          <mask id="qr-holes">
            <rect width="100%" height="100%" fill="#fff" />
            {drag ? <rect {...drag} fill="#000" /> : codes?.map((item, index) => <polygon key={index} points={outline(item, scale)} fill="#000" stroke="#000" strokeWidth={10} strokeLinejoin="round" />)}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgba(0,0,0,.45)" mask="url(#qr-holes)" />
        {drag ? <rect {...drag} fill="none" stroke="hsl(var(--accent))" /> : codes?.map((item, index) => (
          <polygon
            key={index}
            points={outline(item, scale)}
            fill="transparent"
            stroke={index === picked ? "hsl(var(--accent))" : "#fff"}
            strokeWidth={index === picked ? 4 : 3}
            strokeLinejoin="round"
            className="pointer-events-auto cursor-pointer"
            onPointerDown={(event) => { if (event.button === 0) { event.stopPropagation(); setPicked(index); } }}
          />
        ))}
      </svg>
      {!drag && code && place && (
        <div className="absolute cursor-default" style={{ left: place.x, ...(place.top === undefined ? { bottom: place.bottom } : { top: place.top }), width: CARD.width }} onPointerDown={(event) => event.stopPropagation()}>
          <QrCard text={code.text} onAct={act} className="bg-[#11131e]/95 shadow-[0_12px_40px_rgba(0,0,0,.5)]" />
        </div>
      )}
      {!drag && codes && !codes.length && (
        <div style={{ left: home.x + home.width / 2, top: home.y + 20 }} className="pointer-events-none absolute flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/15 bg-[#11131e]/90 px-3.5 py-1.5 text-[13px] font-semibold text-white shadow-lg" role="status">
          <QrCode size={15} className="text-accent" /> No QR code found
        </div>
      )}
    </div>
  );
}

/** Under the code, or over it when there is no room, and always within the screen it is on. */
function cardPlace(code: Box, screen: Box): { x: number; top?: number; bottom?: number } {
  const x = Math.min(Math.max(code.x + code.width / 2 - CARD.width / 2, screen.x + 12), screen.x + screen.width - CARD.width - 12);
  const under = code.y + code.height + 14;
  if (under + CARD.height <= screen.y + screen.height) return { x, top: under };
  if (code.y - 14 - CARD.height >= screen.y) return { x, bottom: window.innerHeight - code.y + 14 };
  return { x, bottom: window.innerHeight - screen.y - screen.height + 24 };
}
