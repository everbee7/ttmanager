import { useCallback, useRef, useState } from "react";

/** Keeps a width between its limits. */
export function clampWidth(width: number, min: number, max: number) {
  return Math.round(Math.min(Math.max(width, min), Math.max(min, max)));
}

/** A width the user sets by dragging, remembered between runs of the app. */
export function useStoredWidth(key: string, fallback: number, min: number, max: number) {
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(window.localStorage.getItem(key));
      return saved > 0 ? clampWidth(saved, min, max) : fallback;
    } catch {
      return fallback;
    }
  });
  const change = useCallback((next: number) => {
    const value = clampWidth(next, min, max);
    setWidth(value);
    try {
      window.localStorage.setItem(key, String(value));
    } catch {
      // It still holds for this run of the app.
    }
  }, [key, min, max]);
  return [width, change] as const;
}

type Props = {
  label: string;
  width: number;
  min: number;
  max: number;
  /** The width to go back to on a double-click. */
  reset: number;
  onChange: (width: number) => void;
  /** Dragging started or ended: lets the owner switch off its own animation meanwhile. */
  onDragging?: (dragging: boolean) => void;
  className?: string;
  style?: React.CSSProperties;
};

/**
 * The line between two panes, made draggable. Drag it, or focus it and use the
 * arrow keys; a double-click puts it back.
 */
export function ResizeHandle({ label, width, min, max, reset, onChange, onDragging, className = "", style }: Props) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  function end(event: React.PointerEvent<HTMLDivElement>) {
    if (!start.current) return;
    start.current = null;
    setDragging(false);
    onDragging?.(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className={`group/handle z-20 flex w-[9px] cursor-col-resize touch-none select-none justify-center outline-none ${className}`}
      style={style}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { x: event.clientX, width };
        setDragging(true);
        onDragging?.(true);
      }}
      onPointerMove={(event) => {
        if (start.current) onChange(clampWidth(start.current.width + event.clientX - start.current.x, min, max));
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onChange(reset)}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          onChange(clampWidth(width + (event.key === "ArrowLeft" ? -16 : 16), min, max));
        } else if (event.key === "Home") {
          event.preventDefault();
          onChange(reset);
        }
      }}
    >
      <span className={`h-full w-[3px] rounded-full transition-colors ${dragging ? "bg-accent" : "bg-transparent group-hover/handle:bg-accent/60 group-focus-visible/handle:bg-accent"}`} aria-hidden="true" />
    </div>
  );
}
