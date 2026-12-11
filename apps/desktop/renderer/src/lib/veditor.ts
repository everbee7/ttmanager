/**
 * What an edit of a video is made of. Nothing here touches the video itself:
 * the edit is a list of things to do, shown live in the player and applied
 * when the edited video is saved. All times are seconds in the original video.
 */
export type Span = { start: number; end: number };
/** A part that is left out of the video, or a part whose sound is silenced. */
export type Section = Span & { id: string; kind: "cut" | "mute" };
export type StickerKind = "arrow" | "ring" | "box" | "cover" | "blur" | "text" | "emoji";
/**
 * Something drawn over the picture for a while. `x`/`y` is its middle and
 * `w`/`h` its size, all as a share of the picture (0..1), so it sits in the
 * same place whatever size the video is shown at.
 */
export type Sticker = Span & { id: string; kind: StickerKind; x: number; y: number; w: number; h: number; rotation: number; color: string; text: string };
export type Edit = { sections: Section[]; stickers: Sticker[] };

export const EMPTY_EDIT: Edit = { sections: [], stickers: [] };
/** Nothing shorter than this can be cut, silenced or shown. */
export const MIN_SPAN = 0.05;
export const STICKER_COLORS = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#ffffff", "#111827"];
export const STICKER_EMOJI = ["👉", "👆", "✅", "❌", "❗", "❓", "⭐", "❤️", "👍", "😀", "🔥", "🎉"];

let lastId = 0;
export const newId = () => `${Date.now().toString(36)}${(++lastId).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/** A span put in order and kept inside the video; null when nothing is left of it. */
export function fitSpan(span: Span, duration: number): Span | null {
  const start = clamp(Math.min(span.start, span.end), 0, duration);
  const end = clamp(Math.max(span.start, span.end), 0, duration);
  return end - start >= MIN_SPAN ? { start, end } : null;
}

/** Spans in order, with the ones that touch or overlap joined. */
export function mergeSpans(spans: Span[]): Span[] {
  const sorted = spans.filter((span) => span.end > span.start).map((span) => ({ start: span.start, end: span.end })).sort((a, b) => a.start - b.start);
  const merged: Span[] = [];
  for (const span of sorted) {
    const last = merged[merged.length - 1];
    if (last && span.start <= last.end + 1e-6) last.end = Math.max(last.end, span.end);
    else merged.push(span);
  }
  return merged;
}

export const cutSpans = (edit: Edit) => mergeSpans(edit.sections.filter((section) => section.kind === "cut"));
export const muteSpans = (edit: Edit) => mergeSpans(edit.sections.filter((section) => section.kind === "mute"));

/** The parts of the video that stay, in order. */
export function keptSpans(duration: number, cuts: Span[]): Span[] {
  const kept: Span[] = [];
  let at = 0;
  for (const cut of mergeSpans(cuts)) {
    const start = clamp(cut.start, 0, duration);
    if (start - at >= 1e-6) kept.push({ start: at, end: start });
    at = Math.max(at, clamp(cut.end, 0, duration));
  }
  if (duration - at >= 1e-6) kept.push({ start: at, end: duration });
  return kept;
}

/** How long the video is once the cuts are out. */
export const editedDuration = (duration: number, cuts: Span[]) => keptSpans(duration, cuts).reduce((sum, span) => sum + span.end - span.start, 0);

/** Where a moment of the original lands in the edited video. A moment inside a cut lands where the cut is. */
export function toEdited(time: number, cuts: Span[]) {
  let removed = 0;
  for (const cut of mergeSpans(cuts)) {
    if (time <= cut.start) break;
    removed += Math.min(time, cut.end) - cut.start;
  }
  return Math.max(0, time - removed);
}

/** The moment of the original that a moment of the edited video shows. */
export function toOriginal(time: number, duration: number, cuts: Span[]) {
  let left = Math.max(0, time);
  const kept = keptSpans(duration, cuts);
  for (const span of kept) {
    const length = span.end - span.start;
    if (left <= length) return span.start + left;
    left -= length;
  }
  return kept.length ? kept[kept.length - 1].end : 0;
}

export const spanAt = <T extends Span>(spans: T[], time: number) => spans.find((span) => time >= span.start && time < span.end) ?? null;

/**
 * Adds a cut or a silence. One that overlaps others of its kind swallows them,
 * so the list never holds two sections doing the same thing to the same moment.
 */
export function addSection(edit: Edit, kind: Section["kind"], span: Span, duration: number): Edit {
  const fitted = fitSpan(span, duration);
  if (!fitted) return edit;
  let { start, end } = fitted;
  const rest: Section[] = [];
  for (const section of edit.sections) {
    if (section.kind === kind && section.start <= end + 1e-6 && section.end >= start - 1e-6) {
      start = Math.min(start, section.start);
      end = Math.max(end, section.end);
    } else {
      rest.push(section);
    }
  }
  const sections = [...rest, { id: newId(), kind, start, end }].sort((a, b) => a.start - b.start || a.kind.localeCompare(b.kind));
  return { ...edit, sections };
}

/** Moves the edges of a section; it cannot run into its neighbours of the same kind. */
export function resizeSection(edit: Edit, id: string, span: Span, duration: number): Edit {
  const target = edit.sections.find((section) => section.id === id);
  if (!target) return edit;
  const others = edit.sections.filter((section) => section.kind === target.kind && section.id !== id);
  const floor = Math.max(0, ...others.filter((section) => section.end <= target.start + 1e-6).map((section) => section.end));
  const ceiling = Math.min(duration, ...others.filter((section) => section.start >= target.end - 1e-6).map((section) => section.start));
  const start = clamp(span.start, floor, ceiling - MIN_SPAN);
  const end = clamp(span.end, start + MIN_SPAN, ceiling);
  return { ...edit, sections: edit.sections.map((section) => (section.id === id ? { ...section, start, end } : section)) };
}

export const removeSection = (edit: Edit, id: string): Edit => ({ ...edit, sections: edit.sections.filter((section) => section.id !== id) });

const SHAPES: Record<StickerKind, { w: number; h: number }> = {
  arrow: { w: 0.16, h: 0.09 },
  ring: { w: 0.16, h: 0.2 },
  box: { w: 0.24, h: 0.18 },
  cover: { w: 0.24, h: 0.12 },
  blur: { w: 0.24, h: 0.12 },
  text: { w: 0.3, h: 0.08 },
  emoji: { w: 0.08, h: 0.14 }
};

/** A new sticker in the middle of the picture, shown for the given part of the video. */
export function makeSticker(kind: StickerKind, span: Span, text = "", color = STICKER_COLORS[0]): Sticker {
  return { id: newId(), kind, start: span.start, end: span.end, x: 0.5, y: 0.5, ...SHAPES[kind], rotation: 0, color, text: kind === "text" ? text || "Text" : text };
}

export function updateSticker(edit: Edit, id: string, patch: Partial<Omit<Sticker, "id" | "kind">>, duration: number): Edit {
  return {
    ...edit,
    stickers: edit.stickers.map((sticker) => {
      if (sticker.id !== id) return sticker;
      const next = { ...sticker, ...patch };
      const start = clamp(next.start, 0, duration - MIN_SPAN);
      return {
        ...next,
        start,
        end: clamp(next.end, start + MIN_SPAN, duration),
        x: clamp(next.x, 0, 1),
        y: clamp(next.y, 0, 1),
        w: clamp(next.w, 0.02, 1.5),
        h: clamp(next.h, 0.02, 1.5)
      };
    })
  };
}

export const removeSticker = (edit: Edit, id: string): Edit => ({ ...edit, stickers: edit.stickers.filter((sticker) => sticker.id !== id) });
export const stickersAt = (edit: Edit, time: number) => edit.stickers.filter((sticker) => time >= sticker.start && time < sticker.end);
export const isEdited = (edit: Edit) => edit.sections.length > 0 || edit.stickers.length > 0;

/** The moments inside a span at which the stickers on screen change, in order. */
export function stickerChanges(edit: Edit, span: Span) {
  const times = new Set<number>();
  for (const sticker of edit.stickers) for (const time of [sticker.start, sticker.end]) if (time > span.start && time < span.end) times.add(time);
  return [...times].sort((a, b) => a - b);
}

/** Undo and redo: the edits before and after the current one. */
export type History = { past: Edit[]; now: Edit; future: Edit[] };
export const startHistory = (edit: Edit = EMPTY_EDIT): History => ({ past: [], now: edit, future: [] });
export const commit = (history: History, next: Edit): History => (next === history.now ? history : { past: [...history.past.slice(-99), history.now], now: next, future: [] });
export const undo = (history: History): History => (history.past.length ? { past: history.past.slice(0, -1), now: history.past[history.past.length - 1], future: [history.now, ...history.future] } : history);
export const redo = (history: History): History => (history.future.length ? { past: [...history.past, history.now], now: history.future[0], future: history.future.slice(1) } : history);

/** 0:07.3 — minutes, seconds and tenths; hours from an hour on. */
export function formatTime(seconds: number, tenths = true) {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const whole = Math.floor(safe + (tenths ? 0.0001 : 0));
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const tail = tenths ? `.${Math.min(9, Math.floor((safe - Math.floor(safe)) * 10 + 0.001))}` : "";
  return hours ? `${hours}:${two(minutes)}:${two(whole % 60)}${tail}` : `${minutes}:${two(whole % 60)}${tail}`;
}

/** How far apart the marks on the time ruler are, for about one label every `minPx` pixels. */
export function rulerStep(pxPerSecond: number, minPx = 80) {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  return steps.find((step) => step * pxPerSecond >= minPx) ?? 3600;
}

/** A saved edit read back; anything that is not an edit of this video is dropped. */
export function parseEdit(value: unknown, duration: number): Edit {
  if (!value || typeof value !== "object") return EMPTY_EDIT;
  const raw = value as { sections?: unknown; stickers?: unknown };
  const number = (input: unknown, fallback: number) => (typeof input === "number" && Number.isFinite(input) ? input : fallback);
  const sections: Section[] = [];
  for (const item of Array.isArray(raw.sections) ? raw.sections : []) {
    const span = fitSpan({ start: number(item?.start, 0), end: number(item?.end, 0) }, duration);
    if (span && (item?.kind === "cut" || item?.kind === "mute")) sections.push({ id: newId(), kind: item.kind, ...span });
  }
  const stickers: Sticker[] = [];
  for (const item of Array.isArray(raw.stickers) ? raw.stickers : []) {
    const span = fitSpan({ start: number(item?.start, 0), end: number(item?.end, 0) }, duration);
    if (!span || !(item?.kind in SHAPES)) continue;
    const kind = item.kind as StickerKind;
    stickers.push({
      id: newId(),
      kind,
      ...span,
      x: clamp(number(item.x, 0.5), 0, 1),
      y: clamp(number(item.y, 0.5), 0, 1),
      w: clamp(number(item.w, SHAPES[kind].w), 0.02, 1.5),
      h: clamp(number(item.h, SHAPES[kind].h), 0.02, 1.5),
      rotation: number(item.rotation, 0),
      color: typeof item.color === "string" && /^#[0-9a-f]{6}$/i.test(item.color) ? item.color : STICKER_COLORS[0],
      text: typeof item.text === "string" ? item.text.slice(0, 200) : ""
    });
  }
  return { sections, stickers };
}
