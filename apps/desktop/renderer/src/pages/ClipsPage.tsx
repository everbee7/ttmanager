import { ClipboardList, Search, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClipEntry } from "@shared/contracts";

/** Clipboard history popup: type to filter, arrows to move, Enter to paste. */
export function ClipsPage() {
  const [entries, setEntries] = useState<ClipEntry[]>([]);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => window.tt?.clips.list().then(setEntries).catch(() => undefined), []);

  useEffect(() => {
    document.documentElement.classList.add("dark");
    const bridge = window.tt?.clips;
    if (!bridge) return;
    void load();
    const offOpen = bridge.onOpen(() => {
      setQuery("");
      setActive(0);
      void load();
      inputRef.current?.focus();
      listRef.current?.scrollTo({ top: 0 });
    });
    const offChange = bridge.onChange(() => void load());
    return () => {
      offOpen();
      offChange();
    };
  }, [load]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return entries;
    return entries.filter((entry) => (entry.kind === "text" ? entry.text.toLowerCase().includes(needle) : "image picture screenshot".includes(needle)));
  }, [entries, query]);
  const current = Math.min(active, Math.max(0, visible.length - 1));

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  function remove(entry: ClipEntry) {
    window.tt?.clips.remove(entry.id);
    setEntries((list) => list.filter((item) => item.id !== entry.id));
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") return window.tt?.clips.close();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(Math.min(visible.length - 1, Math.max(0, current + (event.key === "ArrowDown" ? 1 : -1))));
    } else if (event.key === "Enter" && visible[current]) {
      event.preventDefault();
      void window.tt?.clips.choose(visible[current].id);
    } else if (event.key === "Delete" && !query && visible[current]) {
      event.preventDefault();
      remove(visible[current]);
    }
  }

  return (
    <div className="flex h-full flex-col border border-line bg-panel text-ink" onKeyDown={onKeyDown}>
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Search size={15} className="shrink-0 text-muted" />
        <input
          ref={inputRef}
          autoFocus
          value={query}
          onChange={(event) => { setQuery(event.target.value); setActive(0); }}
          placeholder="Search clipboard"
          className="min-w-0 flex-1 bg-transparent py-1 text-[13px] outline-none placeholder:text-muted"
        />
        {entries.length > 0 && (
          <button
            className="focus-ring inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] text-muted hover:bg-surface hover:text-urgent"
            onClick={() => { window.tt?.clips.clear(); setEntries([]); }}
            aria-label="Clear all"
            title="Clear all"
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {visible.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-[13px] text-muted">
            <ClipboardList size={22} />
            {entries.length ? "No matches" : "Nothing copied yet"}
          </div>
        )}
        {visible.map((entry, index) => (
          <div
            key={entry.id}
            data-index={index}
            role="button"
            tabIndex={-1}
            className={`group relative flex cursor-pointer items-start gap-2 rounded-[9px] px-2.5 py-2 ${index === current ? "bg-accent/15" : "hover:bg-surface"}`}
            onMouseMove={() => { if (index !== current) setActive(index); }}
            onClick={() => void window.tt?.clips.choose(entry.id)}
          >
            <div className="min-w-0 flex-1">
              {entry.kind === "image" ? (
                <img src={entry.preview} alt="" className="max-h-24 max-w-full rounded-[6px] border border-line" />
              ) : (
                <div className="overflow-hidden whitespace-pre-wrap break-words text-[12.5px] leading-[1.35]" style={{ display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical" }}>
                  {entry.text.trim().slice(0, 400)}
                </div>
              )}
              <div className="mt-1 text-[11px] text-muted">
                {ago(entry.at)}
                {entry.kind === "image" ? ` · ${entry.width} × ${entry.height}` : entry.text.length > 400 ? ` · ${entry.text.length.toLocaleString()} chars` : ""}
              </div>
            </div>
            <button
              className="focus-ring invisible inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-muted hover:bg-panel hover:text-ink group-hover:visible"
              onClick={(event) => { event.stopPropagation(); remove(entry); }}
              aria-label="Remove"
              title="Remove"
            >
              <X size={13} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function ago(at: number) {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 45) return "Just now";
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
  return new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
}
