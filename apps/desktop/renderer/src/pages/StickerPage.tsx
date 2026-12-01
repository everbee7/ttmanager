import { useEffect, useRef, useState } from "react";
import type { StickerInfo } from "@shared/contracts";

/** A screenshot pinned on screen: drag to move, scroll to zoom, Ctrl+scroll for opacity, double-click or Esc to close. */
export function StickerPage() {
  const [info, setInfo] = useState<StickerInfo | null>(null);
  const dragging = useRef(false);
  const queued = useRef(false);

  useEffect(() => {
    document.body.style.background = "#11131e";
    void window.tt?.sticker.get().then(setInfo);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") window.tt?.sticker.close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div
      className="group fixed inset-0 cursor-move select-none overflow-hidden"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        dragging.current = true;
        window.tt?.sticker.drag("start");
      }}
      onPointerMove={() => {
        if (!dragging.current || queued.current) return;
        // At most one move per frame; the main process reads the real cursor position.
        queued.current = true;
        requestAnimationFrame(() => {
          queued.current = false;
          if (dragging.current) window.tt?.sticker.drag("move");
        });
      }}
      onPointerUp={() => {
        dragging.current = false;
        window.tt?.sticker.drag("end");
      }}
      onDoubleClick={() => window.tt?.sticker.close()}
      onWheel={(event) => {
        const steps = event.deltaY > 0 ? -1 : 1;
        if (event.ctrlKey) window.tt?.sticker.opacity(steps);
        else window.tt?.sticker.zoom(steps);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        window.tt?.sticker.menu();
      }}
    >
      {info && <img src={info.dataUrl} alt="" draggable={false} className="pointer-events-none h-full w-full" />}
      <div className="pointer-events-none absolute inset-0 border border-white/25 transition-colors group-hover:border-accent" />
    </div>
  );
}
