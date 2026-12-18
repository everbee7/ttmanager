import { ArrowUpToLine, ChevronDown, ChevronRight, MoreHorizontal, Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import type { Note, NoteLabel } from "@shared/contracts";
import { FindBar, NO_FIND, stepFind, type FindState } from "@/components/FindBar";
import { LabelChip } from "@/components/NoteLabels";
import { RichTextEditor } from "@/components/RichTextEditor";
import { checklistProgress, labelsOf, noteHead, paperOf } from "@/lib/notes";
import { contentToPlain, normalizeEditorHtml } from "@/lib/richText";

const SAVE_DELAY_MS = 350;
/** Matches the rule in styles.css that lays a rolled-up note out as its bar alone. */
const ROLLED = "(max-height: 60px)";

/** One note on the desktop: a small coloured window you can type in. It saves as you type. */
export function StickyNotePage() {
  const [params] = useSearchParams();
  const id = params.get("id") ?? "";
  const [note, setNote] = useState<Note | null>(null);
  const [revision, setRevision] = useState(0);
  const [labels, setLabels] = useState<NoteLabel[]>([]);
  const [find, setFind] = useState<FindState>(NO_FIND);
  const [findCount, setFindCount] = useState(0);
  // What is on screen right now: the typed title and text may be ahead of the saved note.
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const pending = useRef<{ title?: string; content?: string } | null>(null);
  const timer = useRef<number | null>(null);
  const [renaming, setRenaming] = useState(false);
  const press = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  // Whether the note is rolled up is read off the window itself, the same way the layout is,
  // so the arrow can never say one thing while the window shows another.
  const [rolled, setRolled] = useState(() => window.matchMedia(ROLLED).matches);
  useEffect(() => {
    const media = window.matchMedia(ROLLED);
    const update = () => setRolled(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  async function flush() {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const change = pending.current;
    if (change === null) return;
    pending.current = null;
    await window.tt?.notes.update(id, change).catch(() => { pending.current = { ...change, ...pending.current }; });
  }

  function later(change: { title?: string; content?: string }) {
    pending.current = { ...pending.current, ...change };
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  }

  function onType(html: string) {
    const next = normalizeEditorHtml(html) ?? "";
    setContent(next);
    later({ content: next });
  }

  function onTitle(next: string) {
    setTitle(next);
    later({ title: next });
  }

  const head = noteHead(title, contentToPlain(content));
  useEffect(() => {
    document.title = head.title || "Note";
  }, [head.title]);

  useEffect(() => {
    // A press anywhere on the note brings it in front of the other notes.
    const front = () => void window.tt?.notes.front();
    window.addEventListener("pointerdown", front, true);
    return () => window.removeEventListener("pointerdown", front, true);
  }, []);

  useEffect(() => {
    const bridge = window.tt?.notes;
    if (!bridge || !id) return;
    const load = (reset: boolean) => bridge.get(id).then((fresh) => {
      setNote(fresh);
      // Text that is being typed here stays; everything else follows the saved note.
      if (pending.current?.title === undefined) setTitle(fresh.title);
      if (pending.current?.content === undefined) setContent(fresh.content);
      if (reset) setRevision((value) => value + 1);
    }).catch(() => undefined);
    const loadLabels = () => bridge.labels().then(setLabels).catch(() => undefined);
    void load(false);
    void loadLabels();
    // Edited somewhere else (the Notes tab): show that version, unless this one is being typed in.
    const stop = bridge.onChange((change) => {
      // A change without a note id is to the labels themselves.
      if (!change.id) void loadLabels();
      if (change.id && change.id !== id) return;
      void load(pending.current === null && !document.hasFocus());
    });
    // Asked for in the note's menu, which is a window of its own.
    const stopCommands = bridge.onCommand((command) => {
      if (command === "rename") setRenaming(true);
    });
    const save = () => void flush();
    window.addEventListener("blur", save);
    window.addEventListener("beforeunload", save);
    return () => {
      stop();
      stopCommands();
      window.removeEventListener("blur", save);
      window.removeEventListener("beforeunload", save);
    };
  }, [id]);

  const paper = paperOf(note?.color ?? "yellow");
  useEffect(() => {
    document.body.style.background = paper.paper;
  }, [paper.paper]);

  async function patch(change: Partial<Pick<Note, "onTop" | "collapsed">>) {
    if (!note) return;
    setNote({ ...note, ...change });
    await window.tt?.notes.update(id, change).catch(() => undefined);
  }
  async function close() {
    await flush();
    await window.tt?.notes.closeSticky(id);
  }
  function roll() {
    if (!note) return;
    void patch({ collapsed: !rolled });
  }
  /** The menu is a window of its own, under the button: it is whole however small the note is. */
  function openMenu(event: ReactMouseEvent<HTMLButtonElement>) {
    const at = event.currentTarget.getBoundingClientRect();
    void flush().then(() => window.tt?.notes.openMenu({ x: Math.round(at.right), y: Math.round(at.bottom) }));
  }
  function openFind() {
    // The text has to be in view to be searched.
    if (rolled) void patch({ collapsed: false });
    setFind((state) => ({ ...state, open: true, focusKey: state.focusKey + 1 }));
  }
  async function another() {
    await window.tt?.notes.create({ sticky: true, color: note?.color });
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (event.altKey && !event.ctrlKey && !event.shiftKey && key === "t") {
        event.preventDefault();
        if (note) void patch({ onTop: !note.onTop });
        return;
      }
      if (event.key === "Escape" && find.open) {
        event.preventDefault();
        setFind(NO_FIND);
        return;
      }
      if (!event.ctrlKey || event.altKey || event.shiftKey) return;
      if (key === "f") {
        event.preventDefault();
        openFind();
      } else if (key === "n") {
        event.preventDefault();
        void another();
      } else if (key === "w") {
        event.preventDefault();
        void close();
      } else if (key === "m") {
        event.preventDefault();
        roll();
      }
    };
    const onRename = (event: KeyboardEvent) => {
      if (event.key !== "F2") return;
      event.preventDefault();
      setRenaming(true);
    };
    window.addEventListener("keydown", onRename);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keydown", onRename);
    };
  });

  // The bar moves the note when dragged and rolls it when double-clicked. Buttons and the
  // title box keep their own clicks.
  const onBar = (event: { target: EventTarget }) => !(event.target as Element).closest("button, input");
  function barDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !onBar(event)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    press.current = { x: event.screenX, y: event.screenY, dragging: false };
  }
  function barMove(event: ReactPointerEvent<HTMLDivElement>) {
    const held = press.current;
    // A few pixels of slack, so the small slip of a double-click is not a drag.
    if (!held || held.dragging || Math.abs(event.screenX - held.x) + Math.abs(event.screenY - held.y) < 4) return;
    held.dragging = true;
    void window.tt?.notes.dragStart();
  }
  function barUp() {
    if (press.current?.dragging) void window.tt?.notes.dragEnd();
    press.current = null;
  }

  if (!note) return <div className="fixed inset-0" style={{ background: paper.paper }} />;

  const mine = labelsOf(note.labels, labels);
  const progress = checklistProgress(content);
  return (
    <div className="note-paper note-window group fixed inset-0 flex flex-col overflow-hidden" style={{ background: paper.paper, "--note-edge": paper.edge } as CSSProperties}>
      <div
        className="note-bar relative flex shrink-0 select-none items-center gap-0.5 px-1.5"
        style={{ background: paper.edge }}
        onPointerDown={barDown}
        onPointerMove={barMove}
        onPointerUp={barUp}
        onLostPointerCapture={barUp}
        onDoubleClick={(event) => {
          if (onBar(event)) roll();
        }}
      >
        <HeaderButton label={rolled ? "Roll down (Ctrl+M)" : "Roll up (Ctrl+M)"} onClick={roll}>{rolled ? <ChevronRight size={15} /> : <ChevronDown size={15} />}</HeaderButton>
        {/* The title is the same text in the same place whether the note is open or rolled up. */}
        {renaming ? (
          <input
            className="h-6 min-w-0 flex-1 rounded-[6px] bg-white/70 px-1 text-[13px] font-semibold text-black/85 outline-none"
            value={title}
            maxLength={120}
            placeholder={head.title || "Title"}
            aria-label="Title"
            spellCheck={false}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => onTitle(event.target.value)}
            onBlur={() => setRenaming(false)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
            }}
          />
        ) : (
          <span className="min-w-0 flex-1 truncate px-1 text-[13px] font-semibold leading-6 text-black/85" title={head.title || undefined}>{head.title || "Note"}</span>
        )}
        {progress.total > 0 && <span className="shrink-0 px-1 text-[11px] font-semibold tabular-nums text-black/55" title="Checklist">{progress.done}/{progress.total}</span>}
        <HeaderButton label="New note (Ctrl+N)" onClick={() => void another()}><Plus size={15} /></HeaderButton>
        <HeaderButton label={note.onTop ? "Stop keeping on top (Alt+T)" : "Keep on top (Alt+T)"} active={note.onTop} onClick={() => void patch({ onTop: !note.onTop })}><ArrowUpToLine size={14} /></HeaderButton>
        <HeaderButton label="More" onClick={openMenu}><MoreHorizontal size={15} /></HeaderButton>
        <HeaderButton label="Hide (Ctrl+W)" onClick={() => void close()}><X size={15} /></HeaderButton>
        {progress.total > 0 && <span className="pointer-events-none absolute bottom-0 left-0 h-[2px] bg-black/35 transition-[width]" style={{ width: `${(progress.done / progress.total) * 100}%` }} aria-hidden="true" />}
      </div>
      {mine.length > 0 && !rolled && (
        <div className="note-body flex shrink-0 flex-wrap gap-1 px-3 pt-1.5">
          {mine.map((label) => <LabelChip key={label.id} label={label} small />)}
        </div>
      )}
      {find.open && (
        <div className="note-body shrink-0">
          <FindBar tone="paper" query={find.query} index={findCount ? find.index % findCount : 0} count={findCount} focusKey={find.focusKey} onQuery={(query) => setFind((state) => ({ ...state, query, index: 0 }))} onStep={(by) => setFind((state) => stepFind(state, by, findCount))} onClose={() => setFind(NO_FIND)} />
        </div>
      )}
      <div className="note-body min-h-0 flex-1">
        <RichTextEditor value={note.content} onChange={onType} resetKey={`${id}:${revision}`} label="Note" placeholder="Write a note..." layout="sticky" autoFocus={params.get("focus") === "1"} find={find.open ? find : null} onFindCount={setFindCount} />
      </div>
    </div>
  );
}

function HeaderButton({ label, active, onClick, children }: { label: string; active?: boolean; onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-black/60 outline-none transition hover:bg-black/10 hover:text-black focus-visible:ring-2 focus-visible:ring-black/40 ${active ? "bg-black/15 text-black" : ""}`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
    >
      {children}
    </button>
  );
}
