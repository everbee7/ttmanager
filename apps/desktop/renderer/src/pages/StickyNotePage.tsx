import { ArrowUpRight, Palette, Pin, PinOff, Plus, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { NOTE_COLORS, type Note, type NoteColor } from "@shared/contracts";
import { RichTextEditor } from "@/components/RichTextEditor";
import { paperOf, splitNote } from "@/lib/notes";
import { contentToPlain, normalizeEditorHtml } from "@/lib/richText";

const SAVE_DELAY_MS = 350;

/** One note on the desktop: a small coloured window you can type in. It saves as you type. */
export function StickyNotePage() {
  const [params] = useSearchParams();
  const id = params.get("id") ?? "";
  const [note, setNote] = useState<Note | null>(null);
  const [revision, setRevision] = useState(0);
  const [choosingColor, setChoosingColor] = useState(false);
  const pending = useRef<string | null>(null);
  const timer = useRef<number | null>(null);

  async function flush() {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const content = pending.current;
    if (content === null) return;
    pending.current = null;
    await window.tt?.notes.update(id, { content }).catch(() => { pending.current ??= content; });
  }

  function onType(html: string) {
    const content = normalizeEditorHtml(html) ?? "";
    pending.current = content;
    document.title = splitNote(contentToPlain(content)).title || "Note";
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  }

  useEffect(() => {
    const bridge = window.tt?.notes;
    if (!bridge || !id) return;
    const load = (reset: boolean) => bridge.get(id).then((fresh) => {
      setNote(fresh);
      document.title = splitNote(contentToPlain(fresh.content)).title || "Note";
      if (reset) setRevision((value) => value + 1);
    }).catch(() => undefined);
    void load(false);
    // Edited somewhere else (the Notes tab): show that version, unless this one is being typed in.
    const stop = bridge.onChange((change) => {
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

  async function patch(change: Partial<Pick<Note, "color" | "onTop">>) {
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
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!note) return <div className="fixed inset-0" style={{ background: paper.paper }} />;

  return (
    <div className="note-paper group fixed inset-0 flex flex-col overflow-hidden" style={{ background: paper.paper }}>
      <div className="note-drag flex h-8 shrink-0 items-center gap-0.5 px-1" style={{ background: paper.edge }}>
        <HeaderButton label="New note (Ctrl+N)" onClick={() => void another()}><Plus size={15} /></HeaderButton>
        {choosingColor ? (
          <div className="note-no-drag flex items-center gap-1 px-1" role="group" aria-label="Color">
            {NOTE_COLORS.map((color: NoteColor) => (
              <button
                key={color}
                className={`h-4 w-4 rounded-full border transition hover:scale-110 ${note.color === color ? "border-black/70 ring-1 ring-black/40" : "border-black/20"}`}
                style={{ background: paperOf(color).paper }}
                title={paperOf(color).label}
                aria-label={paperOf(color).label}
                aria-pressed={note.color === color}
                onClick={() => {
                  setChoosingColor(false);
                  void patch({ color });
                }}
              />
            ))}
          </div>
        ) : <div className="h-full min-w-0 flex-1" />}
        {choosingColor && <div className="h-full min-w-0 flex-1" />}
        <div className={`flex items-center gap-0.5 transition-opacity ${note.onTop || choosingColor ? "" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}`}>
          <HeaderButton label="Color" active={choosingColor} onClick={() => setChoosingColor((open) => !open)}><Palette size={14} /></HeaderButton>
          <HeaderButton label={note.onTop ? "Stop keeping on top" : "Keep on top"} active={note.onTop} onClick={() => void patch({ onTop: !note.onTop })}>{note.onTop ? <Pin size={14} /> : <PinOff size={14} />}</HeaderButton>
          <HeaderButton label="Open in Notes" onClick={() => void openInApp()}><ArrowUpRight size={15} /></HeaderButton>
          <HeaderButton label="Move to trash" onClick={() => void remove()}><Trash2 size={14} /></HeaderButton>
        </div>
        <HeaderButton label="Close (Ctrl+W)" onClick={() => void close()}><X size={15} /></HeaderButton>
      </div>
      <div className="min-h-0 flex-1">
        <RichTextEditor value={note.content} onChange={onType} resetKey={`${id}:${revision}`} label="Note" placeholder="Write a note..." layout="sticky" autoFocus={params.get("focus") === "1"} />
      </div>
    </div>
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
