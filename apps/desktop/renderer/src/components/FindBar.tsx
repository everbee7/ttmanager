import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useEffect, useRef } from "react";

type Props = {
  query: string;
  /** The current match, counted from 0. */
  index: number;
  count: number;
  onQuery: (query: string) => void;
  onStep: (by: 1 | -1) => void;
  onClose: () => void;
  /** Changing this puts the cursor in the box again (Ctrl+F pressed once more). */
  focusKey?: number;
  /** "paper": dark ink on a coloured note, whatever the app theme. */
  tone?: "app" | "paper";
};

/** Find in the text of a note: type, then Enter and Shift+Enter (or the arrows) go from match to match. */
export function FindBar({ query, index, count, onQuery, onStep, onClose, focusKey, tone = "app" }: Props) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusKey === undefined) return;
    input.current?.focus();
    input.current?.select();
  }, [focusKey]);
  const paper = tone === "paper";
  const button = `inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] outline-none transition disabled:opacity-35 focus-visible:ring-2 ${paper ? "text-black/60 hover:bg-black/10 hover:text-black focus-visible:ring-black/40" : "text-muted hover:bg-surface hover:text-ink focus-visible:ring-accent/60"}`;
  return (
    <div className={`flex shrink-0 items-center gap-1 px-2 py-1 ${paper ? "border-b border-black/10 bg-white/55" : "border-b border-line bg-panel/70"}`} role="search">
      <input
        ref={input}
        className={`h-6 min-w-0 flex-1 rounded-[6px] px-2 text-[12.5px] outline-none ${paper ? "bg-white/80 text-black/85 placeholder:text-black/40" : "border border-line bg-surface text-ink placeholder:text-muted/70 focus:border-accent"}`}
        value={query}
        placeholder="Find"
        aria-label="Find in note"
        spellCheck={false}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onStep(event.shiftKey ? -1 : 1);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      />
      <span className={`w-[46px] shrink-0 text-center text-[11px] tabular-nums ${paper ? "text-black/55" : "text-muted"} ${query.trim() && !count ? "font-semibold text-urgent" : ""}`} role="status">{query.trim() ? (count ? `${index + 1}/${count}` : "0/0") : ""}</span>
      <button type="button" className={button} disabled={!count} onMouseDown={(event) => event.preventDefault()} onClick={() => onStep(-1)} title="Previous (Shift+Enter)" aria-label="Previous match"><ChevronUp size={14} /></button>
      <button type="button" className={button} disabled={!count} onMouseDown={(event) => event.preventDefault()} onClick={() => onStep(1)} title="Next (Enter)" aria-label="Next match"><ChevronDown size={14} /></button>
      <button type="button" className={button} onClick={onClose} title="Close (Esc)" aria-label="Close find"><X size={14} /></button>
    </div>
  );
}

/** Find state for one note: the box's text, which match is current, and how many there are. */
export type FindState = { open: boolean; query: string; index: number; focusKey: number };
export const NO_FIND: FindState = { open: false, query: "", index: 0, focusKey: 0 };
/** The next or previous match, going round at the ends. */
export function stepFind(state: FindState, by: 1 | -1, count: number): FindState {
  return count ? { ...state, index: (((state.index + by) % count) + count) % count } : state;
}
