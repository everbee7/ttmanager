import { ArrowUpRight, ChevronDown, ChevronRight, MoreHorizontal, Pencil, Pin, PinOff, Plus, StickyNote, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { NOTE_COLORS, type Note, type NoteColor, type NoteLabel } from "@shared/contracts";
import { LabelChip, LabelMenu, useDismiss } from "@/components/NoteLabels";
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
  const [menu, setMenu] = useState(false);
  // What is on screen right now: the typed title and text may be ahead of the saved note.
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const pending = useRef<{ title?: string; content?: string } | null>(null);
  const timer = useRef<number | null>(null);
  const menuRef = useDismiss(menu, () => setMenu(false));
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
    const save = () => void flush();
    window.addEventListener("blur", save);
    window.addEventListener("beforeunload", save);
    return () => {
      stop();
      window.removeEventListener("blur", save);
      window.removeEventListener("beforeunload", save);
    };
  }, [id]);

  const paper = paperOf(note?.color ?? "yellow");
  useEffect(() => {
    document.body.style.background = paper.paper;
  }, [paper.paper]);

  async function patch(change: Partial<Pick<Note, "color" | "onTop" | "collapsed" | "labels">>) {
    if (!note) return;
    setNote({ ...note, ...change });
    await window.tt?.notes.update(id, change).catch(() => undefined);
  }
  async function close() {
    await flush();
    await window.tt?.notes.closeSticky(id);
  }
  async function remove() {
    await flush();
    await window.tt?.notes.remove(id);
  }
  async function takeOff() {
    await flush();
    await window.tt?.notes.update(id, { sticky: false });
  }
  function roll() {
    if (!note) return;
    setMenu(false);
    void patch({ collapsed: !rolled });
  }
  function toggleLabel(labelId: string) {
    if (!note) return;
    void patch({ labels: note.labels.includes(labelId) ? note.labels.filter((one) => one !== labelId) : [...note.labels, labelId] });
  }
  async function another() {
    await window.tt?.notes.create({ sticky: true, color: note?.color });
  }
  async function openInApp() {
    await flush();
    await window.tt?.notes.openInApp(id);
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "n") {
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
    <div className="note-paper group fixed inset-0 flex flex-col overflow-hidden" style={{ background: paper.paper, "--note-edge": paper.edge } as CSSProperties}>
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
        {note.onTop && <HeaderButton label="Stop keeping on top" active onClick={() => void patch({ onTop: false })}><Pin size={13} /></HeaderButton>}
        <div className={`flex items-center gap-0.5 transition-opacity ${menu ? "" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}`}>
          <HeaderButton label="New note (Ctrl+N)" onClick={() => void another()}><Plus size={15} /></HeaderButton>
          <span className="contents" data-menu-button>
            <HeaderButton
              label="More"
              active={menu}
              onClick={() => {
                // A rolled-up note has no room for the menu: it opens first.
                if (rolled) void patch({ collapsed: false });
                setMenu((open) => !open);
              }}
            >
              <MoreHorizontal size={15} />
            </HeaderButton>
          </span>
        </div>
        <HeaderButton label="Hide (Ctrl+W)" onClick={() => void close()}><X size={15} /></HeaderButton>
        {progress.total > 0 && <span className="pointer-events-none absolute bottom-0 left-0 h-[2px] bg-black/35 transition-[width]" style={{ width: `${(progress.done / progress.total) * 100}%` }} aria-hidden="true" />}
      </div>
      {menu && !rolled && (
        <div ref={menuRef} className="note-body absolute left-1 right-1 top-[42px] z-10 ml-auto flex max-h-[calc(100%-46px)] max-w-[236px] flex-col overflow-auto rounded-[10px] border border-black/15 bg-white shadow-lg" role="menu" aria-label="Note">
          <div className="flex items-center justify-between gap-1 px-2.5 py-2" role="group" aria-label="Color">
            {NOTE_COLORS.map((color: NoteColor) => (
              <button
                key={color}
                className={`h-[18px] w-[18px] rounded-full border outline-none transition hover:scale-110 focus-visible:ring-2 focus-visible:ring-black/50 ${note.color === color ? "border-black/70 ring-1 ring-black/40" : "border-black/20"}`}
                style={{ background: paperOf(color).paper }}
                title={paperOf(color).label}
                aria-label={paperOf(color).label}
                aria-pressed={note.color === color}
                onClick={() => void patch({ color })}
              />
            ))}
          </div>
          <div className="border-t border-black/10">
            <LabelMenu labels={labels} chosen={note.labels} onToggle={toggleLabel} onChanged={() => void window.tt?.notes.labels().then(setLabels)} />
          </div>
          <div className="border-t border-black/10 p-1 text-[12px]">
            <MenuRow onClick={() => { setMenu(false); setRenaming(true); }}><Pencil size={13} />Rename</MenuRow>
            <MenuRow onClick={() => void patch({ onTop: !note.onTop })}>{note.onTop ? <PinOff size={13} /> : <Pin size={13} />}{note.onTop ? "Stop keeping on top" : "Keep on top"}</MenuRow>
            <MenuRow onClick={() => void openInApp()}><ArrowUpRight size={13} />Open in Notes</MenuRow>
            <MenuRow onClick={() => void takeOff()}><StickyNote size={13} />Take off desktop</MenuRow>
            <MenuRow onClick={() => void remove()}><Trash2 size={13} />Move to trash</MenuRow>
          </div>
        </div>
      )}
      {mine.length > 0 && !rolled && (
        <div className="note-body flex shrink-0 flex-wrap gap-1 px-3 pt-1.5">
          {mine.map((label) => <LabelChip key={label.id} label={label} small />)}
        </div>
      )}
      <div className="note-body min-h-0 flex-1">
        <RichTextEditor value={note.content} onChange={onType} resetKey={`${id}:${revision}`} label="Note" placeholder="Write a note..." layout="sticky" autoFocus={params.get("focus") === "1"} />
      </div>
    </div>
  );
}

function MenuRow({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-black/80 outline-none hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-black/40" role="menuitem" onClick={onClick}>
      {children}
    </button>
  );
}

function HeaderButton({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: ReactNode }) {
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
