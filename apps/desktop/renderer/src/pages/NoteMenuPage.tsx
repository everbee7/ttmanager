import { ArrowUpRight, ArrowUpToLine, Pencil, StickyNote, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import type { Note, NoteLabel } from "@shared/contracts";
import { NoteColorPicker } from "@/components/NoteColors";
import { LabelMenu } from "@/components/NoteLabels";

/**
 * The menu of a desktop note. It is a small window of its own, opened under the note's
 * button, so it is whole whatever the size of the note, and a rolled-up note stays rolled up.
 */
export function NoteMenuPage() {
  const [params] = useSearchParams();
  const id = params.get("id") ?? "";
  const bridge = window.tt?.notes;
  const [note, setNote] = useState<Note | null>(null);
  const [labels, setLabels] = useState<NoteLabel[]>([]);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.body.style.background = "#ffffff";
    if (!bridge || !id) return;
    void bridge.get(id).then(setNote).catch(() => void bridge.menuDone());
    void bridge.labels().then(setLabels).catch(() => undefined);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") void bridge.menuDone();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bridge, id]);

  // The window is as tall as the menu turns out to be.
  useEffect(() => {
    const element = box.current;
    if (!element || !note) return;
    const report = () => void bridge?.menuSize(element.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [bridge, note === null]);

  if (!bridge || !note) return <div className="fixed inset-0 bg-white" />;

  async function patch(change: Partial<Pick<Note, "color" | "onTop" | "labels" | "sticky">>) {
    if (!note || !bridge) return;
    setNote({ ...note, ...change });
    await bridge.update(id, change).catch(() => undefined);
  }
  const done = () => void bridge.menuDone();
  const toggleLabel = (labelId: string) => void patch({ labels: note.labels.includes(labelId) ? note.labels.filter((one) => one !== labelId) : [...note.labels, labelId] });

  return (
    <div className="note-paper fixed inset-0 overflow-auto bg-white">
      <div ref={box} className="border border-black/20 bg-white" role="menu" aria-label="Note">
        <NoteColorPicker value={note.color} onPick={(color) => void patch({ color: color as Note["color"] })} />
        <div className="border-t border-black/10">
          <LabelMenu labels={labels} chosen={note.labels} onToggle={toggleLabel} onChanged={() => void bridge.labels().then(setLabels)} />
        </div>
        <div className="border-t border-black/10 p-1 text-[12px]">
          <Row onClick={() => void bridge.menuDone("rename")} hint="F2"><Pencil size={13} />Rename</Row>
          <Row onClick={() => void patch({ onTop: !note.onTop })} hint="Alt+T" checked={note.onTop}><ArrowUpToLine size={13} />Keep on top</Row>
          <Row onClick={() => { done(); void bridge.openInApp(id); }}><ArrowUpRight size={13} />Open in Notes</Row>
          <Row onClick={() => void patch({ sticky: false })}><StickyNote size={13} />Take off desktop</Row>
          <Row onClick={() => void bridge.remove(id)}><Trash2 size={13} />Move to trash</Row>
        </div>
      </div>
    </div>
  );
}

function Row({ onClick, hint, checked, children }: { onClick: () => void; hint?: string; checked?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left outline-none hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-black/40 ${checked ? "font-semibold text-black" : "text-black/80"}`}
      role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={checked}
      onClick={onClick}
    >
      {children}
      {checked && <span className="ml-1 h-1.5 w-1.5 rounded-full bg-black/70" aria-hidden="true" />}
      {hint && <span className="ml-auto text-[10.5px] font-normal text-black/45">{hint}</span>}
    </button>
  );
}
