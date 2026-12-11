import { Scissors, VolumeX } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MIN_SPAN, formatTime, resizeSection, rulerStep, updateSticker, type Edit, type Span, type Sticker } from "@/lib/veditor";

export type Picked = { type: "section" | "sticker"; id: string };
export type Peaks = { data: Float32Array; filled: number; perSecond: number; version: number };

type Props = {
  src: string;
  duration: number;
  /** Width of the picture divided by its height. */
  aspect: number;
  time: number;
  playing: boolean;
  edit: Edit;
  selection: Span | null;
  picked: Picked | null;
  peaks: Peaks | null;
  zoom: number;
  disabled: boolean;
  onZoom: (zoom: number) => void;
  onSeek: (time: number) => void;
  onSelection: (span: Span | null) => void;
  onPick: (picked: Picked | null) => void;
  /** An edit while something is being dragged; `onCommit` makes it final. */
  onLive: (edit: Edit) => void;
  onCommit: () => void;
};

const RULER = 22;
/** The track has a row of pictures and, under it, a row for the sound. */
const FILM = 42;
const SOUND = 26;
const TRACK = FILM + SOUND;
const LANE = 22;
export const MAX_ZOOM = 40;

/** Follows the pointer from a press until it is let go. `moved` says whether it was more than a click. */
export function followPointer(event: React.PointerEvent, onMove: (event: PointerEvent) => void, onEnd?: (moved: boolean) => void) {
  if (event.button !== 0) return;
  event.preventDefault();
  const startX = event.clientX;
  const startY = event.clientY;
  let moved = false;
  const move = (next: PointerEvent) => {
    if (!moved && Math.hypot(next.clientX - startX, next.clientY - startY) < 3) return;
    moved = true;
    onMove(next);
  };
  const end = (last: PointerEvent) => {
    // Where the pointer was let go is where the drag ends, also when the last movement was not reported on its own.
    if (last.type === "pointerup") move(last);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    onEnd?.(moved);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

/**
 * The video laid out along a line of time: pictures and sound, the parts that
 * are cut out or silenced, the stickers, the chosen part and where the player is.
 */
export function VEditorTimeline({ src, duration, aspect, time, playing, edit, selection, picked, peaks, zoom, disabled, onZoom, onSeek, onSelection, onPick, onLive, onCommit }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [base, setBase] = useState(800);
  const [scroll, setScroll] = useState(0);
  // After zooming, the moment that was under the pointer stays under it.
  const anchor = useRef<{ time: number; x: number } | null>(null);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () => setBase(Math.max(200, element.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const width = Math.round(base * zoom);
  const pps = width / Math.max(duration, 0.001);
  const timeAt = (clientX: number) => {
    const left = inner.current?.getBoundingClientRect().left ?? 0;
    return Math.min(duration, Math.max(0, (clientX - left) / pps));
  };

  useLayoutEffect(() => {
    const element = scroller.current;
    const kept = anchor.current;
    anchor.current = null;
    if (element && kept) element.scrollLeft = kept.time * pps - kept.x;
  }, [pps]);

  // While playing, the view follows the player.
  useEffect(() => {
    const element = scroller.current;
    if (!element || !playing) return;
    const x = time * pps;
    if (x < element.scrollLeft || x > element.scrollLeft + element.clientWidth - 24) element.scrollLeft = Math.max(0, x - 60);
  }, [time, pps, playing]);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const x = event.clientX - rect.left;
      anchor.current = { time: (element.scrollLeft + x) / pps, x };
      onZoom(Math.min(MAX_ZOOM, Math.max(1, zoom * (event.deltaY < 0 ? 1.25 : 0.8))));
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [zoom, pps, onZoom]);

  // Stickers that are on screen at the same time get a row each.
  const lanes = useMemo(() => {
    const ends: number[] = [];
    const placed = new Map<string, number>();
    for (const sticker of [...edit.stickers].sort((a, b) => a.start - b.start)) {
      let lane = ends.findIndex((end) => end <= sticker.start + 1e-6);
      if (lane < 0) lane = ends.length;
      ends[lane] = sticker.end;
      placed.set(sticker.id, lane);
    }
    return { placed, count: ends.length };
  }, [edit.stickers]);

  const step = rulerStep(pps);
  const marks: number[] = [];
  for (let mark = Math.floor(scroll / pps / step) * step; mark <= Math.min(duration, (scroll + base) / pps + step); mark += step) marks.push(Math.round(mark * 1000) / 1000);
  const height = RULER + TRACK + (lanes.count ? lanes.count * LANE + 6 : 0);

  function scrub(event: React.PointerEvent) {
    if (disabled) return;
    onSeek(timeAt(event.clientX));
    followPointer(event, (next) => onSeek(timeAt(next.clientX)));
  }

  /** Press and drag on the track chooses a part; a click moves the player there. */
  function choose(event: React.PointerEvent) {
    if (disabled) return;
    const from = timeAt(event.clientX);
    followPointer(event, (next) => {
      const to = timeAt(next.clientX);
      onSelection({ start: Math.min(from, to), end: Math.max(from, to) });
      onSeek(to);
    }, (moved) => {
      if (moved) return;
      onSeek(from);
      onSelection(null);
      onPick(null);
    });
  }

  function dragSelectionEdge(event: React.PointerEvent, edge: "start" | "end") {
    if (!selection || disabled) return;
    event.stopPropagation();
    const fixed = edge === "start" ? selection.end : selection.start;
    followPointer(event, (next) => {
      const to = timeAt(next.clientX);
      onSelection({ start: Math.min(fixed, to), end: Math.max(fixed, to) });
      onSeek(to);
    });
  }

  function dragSectionEdge(event: React.PointerEvent, id: string, edge: "start" | "end") {
    const section = edit.sections.find((item) => item.id === id);
    if (!section || disabled) return;
    event.stopPropagation();
    onPick({ type: "section", id });
    followPointer(event, (next) => {
      const to = timeAt(next.clientX);
      onLive(resizeSection(edit, id, edge === "start" ? { start: to, end: section.end } : { start: section.start, end: to }, duration));
      onSeek(to);
    }, (moved) => { if (moved) onCommit(); });
  }

  function dragSticker(event: React.PointerEvent, sticker: Sticker, part: "start" | "end" | "body") {
    if (disabled) return;
    event.stopPropagation();
    onPick({ type: "sticker", id: sticker.id });
    const from = timeAt(event.clientX);
    const length = sticker.end - sticker.start;
    followPointer(event, (next) => {
      const to = timeAt(next.clientX);
      if (part === "body") {
        const start = Math.min(Math.max(0, sticker.start + to - from), duration - length);
        onLive(updateSticker(edit, sticker.id, { start, end: start + length }, duration));
      } else if (part === "start") {
        onLive(updateSticker(edit, sticker.id, { start: Math.min(to, sticker.end - MIN_SPAN) }, duration));
      } else {
        onLive(updateSticker(edit, sticker.id, { end: Math.max(to, sticker.start + MIN_SPAN) }, duration));
      }
    }, (moved) => {
      if (moved) onCommit();
      // A click on a sticker that is not on screen brings the player to it.
      else if (time < sticker.start || time >= sticker.end) onSeek(sticker.start);
    });
  }

  return (
    <div ref={scroller} className="veditor-scroll relative overflow-x-auto overflow-y-hidden rounded-[12px] border border-line bg-panel" onScroll={(event) => setScroll(event.currentTarget.scrollLeft)}>
      <div ref={inner} className="relative select-none" style={{ width, height }}>
        {/* Time ruler: drag to move through the video. */}
        <div className="absolute inset-x-0 top-0 cursor-ew-resize border-b border-line" style={{ height: RULER }} onPointerDown={scrub}>
          {marks.map((mark) => (
            <span key={mark} className="pointer-events-none absolute top-0 h-full border-l border-line pl-1 text-[10px] leading-[20px] tabular-nums text-muted" style={{ left: mark * pps }}>{formatTime(mark, step < 1)}</span>
          ))}
        </div>

        <div className="absolute inset-x-0 cursor-text overflow-hidden bg-black/40" style={{ top: RULER, height: TRACK }} onPointerDown={choose}>
          <Filmstrip src={src} duration={duration} aspect={aspect} width={width} height={FILM} />
          <Waveform peaks={peaks} duration={duration} width={width} height={SOUND} />

          {edit.sections.map((section) => {
            const chosen = picked?.type === "section" && picked.id === section.id;
            const cut = section.kind === "cut";
            return (
              <div
                key={section.id}
                className={`absolute cursor-pointer ${cut ? "top-0 h-full" : "bottom-0"} ${chosen ? "z-[2] outline outline-2 -outline-offset-2 outline-white" : ""}`}
                style={{ left: section.start * pps, width: Math.max(2, (section.end - section.start) * pps), ...(cut ? {} : { height: SOUND }), background: cut ? "repeating-linear-gradient(135deg, rgba(239,68,68,.72) 0 6px, rgba(127,29,29,.8) 6px 12px)" : "rgba(120,113,108,.92)" }}
                title={`${cut ? "Cut out" : "Silenced"} · ${formatTime(section.start)} – ${formatTime(section.end)}`}
                onPointerDown={(event) => {
                  if (disabled) return;
                  event.stopPropagation();
                  onPick({ type: "section", id: section.id });
                  onSelection(null);
                }}
              >
                {(section.end - section.start) * pps > 26 && <span className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 text-white drop-shadow">{cut ? <Scissors size={13} /> : <VolumeX size={13} />}</span>}
                <Edge side="left" onPointerDown={(event) => dragSectionEdge(event, section.id, "start")} />
                <Edge side="right" onPointerDown={(event) => dragSectionEdge(event, section.id, "end")} />
              </div>
            );
          })}

          {selection && (
            <div className="absolute top-0 z-[3] h-full border-x-2 border-accent bg-accent/25" style={{ left: selection.start * pps, width: Math.max(2, (selection.end - selection.start) * pps) }}>
              <Edge side="left" wide onPointerDown={(event) => dragSelectionEdge(event, "start")} />
              <Edge side="right" wide onPointerDown={(event) => dragSelectionEdge(event, "end")} />
            </div>
          )}
        </div>

        {/* Stickers: when each one is on screen. */}
        {edit.stickers.map((sticker) => {
          const chosen = picked?.type === "sticker" && picked.id === sticker.id;
          return (
            <div
              key={sticker.id}
              className={`absolute cursor-grab overflow-hidden rounded-[6px] border text-[11px] leading-[16px] active:cursor-grabbing ${chosen ? "z-[2] border-white bg-sky-500 text-white" : "border-sky-400/60 bg-sky-500/35 text-ink"}`}
              style={{ left: sticker.start * pps, width: Math.max(6, (sticker.end - sticker.start) * pps), top: RULER + TRACK + 4 + (lanes.placed.get(sticker.id) ?? 0) * LANE, height: LANE - 4 }}
              title={`${formatTime(sticker.start)} – ${formatTime(sticker.end)}`}
              onPointerDown={(event) => dragSticker(event, sticker, "body")}
            >
              <span className="pointer-events-none block truncate px-2">{stickerLabel(sticker)}</span>
              <Edge side="left" onPointerDown={(event) => dragSticker(event, sticker, "start")} />
              <Edge side="right" onPointerDown={(event) => dragSticker(event, sticker, "end")} />
            </div>
          );
        })}

        {/* Where the player is. */}
        <div className="pointer-events-none absolute top-0 z-[4] w-px bg-white shadow-[0_0_0_1px_rgba(0,0,0,.5)]" style={{ left: time * pps, height }}>
          <span className="absolute -left-[5px] top-0 h-0 w-0 border-x-[5px] border-t-[8px] border-x-transparent border-t-white" />
        </div>
      </div>
    </div>
  );
}

export function stickerLabel(sticker: Sticker) {
  if (sticker.kind === "text" || sticker.kind === "emoji") return sticker.text;
  return { arrow: "Arrow", ring: "Circle", box: "Box", cover: "Cover", blur: "Blur" }[sticker.kind];
}

/** The edge of a part, to drag it longer or shorter. */
function Edge({ side, wide, onPointerDown }: { side: "left" | "right"; wide?: boolean; onPointerDown: (event: React.PointerEvent) => void }) {
  return <span className={`absolute top-0 h-full cursor-ew-resize ${wide ? "w-3" : "w-2"} ${side === "left" ? (wide ? "-left-1.5" : "left-0") : wide ? "-right-1.5" : "right-0"}`} onPointerDown={onPointerDown} />;
}

/** Small pictures from along the video, as the background of the track. */
const Filmstrip = memo(function Filmstrip({ src, duration, aspect, width, height }: { src: string; duration: number; aspect: number; width: number; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const tile = Math.max(24, Math.round(height * (aspect || 16 / 9)));
  const count = Math.max(1, Math.min(160, Math.ceil(width / tile)));

  useEffect(() => {
    const target = canvas.current;
    if (!target || !src || !duration) return;
    let alive = true;
    const pen = target.getContext("2d");
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.src = src;
    const settled = (name: string) => new Promise<void>((resolve) => {
      const done = () => { video.removeEventListener(name, done); video.removeEventListener("error", done); window.clearTimeout(timer); resolve(); };
      const timer = window.setTimeout(done, 4000);
      video.addEventListener(name, done);
      video.addEventListener("error", done);
    });
    // Zooming changes the size several times in a row: wait until it has settled.
    const wait = window.setTimeout(async () => {
      if (!pen) return;
      if (video.readyState < 1) await settled("loadedmetadata");
      for (let index = 0; index < count && alive; index++) {
        video.currentTime = Math.min(duration - 0.05, ((index + 0.5) / count) * duration);
        await settled("seeked");
        if (!alive) return;
        const slot = target.width / count;
        // Each picture fills its place, cut at the sides when the place is narrower.
        const scale = Math.max(slot / (video.videoWidth || 1), target.height / (video.videoHeight || 1));
        const w = (video.videoWidth || 1) * scale;
        const h = (video.videoHeight || 1) * scale;
        pen.save();
        pen.beginPath();
        pen.rect(index * slot, 0, slot, target.height);
        pen.clip();
        pen.drawImage(video, index * slot + (slot - w) / 2, (target.height - h) / 2, w, h);
        pen.restore();
      }
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(wait);
      video.removeAttribute("src");
      video.load();
    };
  }, [src, duration, count]);

  return <canvas ref={canvas} width={count * tile} height={height} data-part="pictures" className="pointer-events-none absolute inset-x-0 top-0 w-full" style={{ height }} />;
});

/** The loudness of the sound along the video. */
const Waveform = memo(function Waveform({ peaks, duration, width, height }: { peaks: Peaks | null; duration: number; width: number; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pixels = Math.min(4000, Math.max(200, width));
  useEffect(() => {
    const target = canvas.current;
    const pen = target?.getContext("2d");
    if (!target || !pen) return;
    pen.clearRect(0, 0, target.width, target.height);
    if (!peaks || !duration) return;
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    pen.fillStyle = accent ? `hsl(${accent})` : "#ff9a1f";
    const middle = target.height / 2;
    const slots = peaks.data.length;
    for (let x = 0; x < target.width; x++) {
      const from = Math.floor((x / target.width) * slots);
      const to = Math.max(from + 1, Math.floor(((x + 1) / target.width) * slots));
      if (from > peaks.filled) break;
      let peak = 0;
      for (let slot = from; slot < to && slot < slots; slot++) if (peaks.data[slot] > peak) peak = peaks.data[slot];
      // Quiet speech should still be seen: the scale is stretched at the low end.
      const tall = Math.max(1, Math.sqrt(Math.min(1, peak)) * (target.height - 4));
      pen.fillRect(x, middle - tall / 2, 1, tall);
    }
  }, [peaks, peaks?.version, duration, pixels, height]);
  return <canvas ref={canvas} width={pixels} height={height} data-part="sound" className="pointer-events-none absolute inset-x-0 bottom-0 w-full border-t border-line bg-surface" style={{ height }} />;
});
