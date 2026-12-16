import { ArrowUpRight, ArrowUpToLine, Pencil, StickyNote, Trash2, Undo2 } from "lucide-react";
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
  const [canPutBack, setCanPutBack] = useState(false);

  useEffect(() => {
    document.body.style.background = "#ffffff";
    if (!bridge || !id) return;
    void bridge.get(id).then(setNote).catch(() => void bridge.menuDone());
    void bridge.labels().then(setLabels).catch(() => undefined);
    void bridge.canPutBack().then(setCanPutBack).catch(() => undefined);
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
        <div className="flex items-center gap-1 border-t border-black/10 px-2 py-1.5" role="group" aria-label="Arrange notes">
          {LAYOUTS.map(([layout, label, boxes]) => (
            <button key={layout} type="button" className="flex h-8 w-9 items-center justify-center rounded-[7px] text-black/55 outline-none hover:bg-black/5 hover:text-black focus-visible:ring-2 focus-visible:ring-black/40" title={label} aria-label={label} onClick={() => void bridge.arrange(layout)}>
              <svg width="24" height="18" viewBox="0 0 24 18" aria-hidden="true">
                <rect x="0.5" y="0.5" width="23" height="17" rx="2.5" fill="none" stroke="currentColor" strokeOpacity="0.45" />
                {boxes.map(([x, y, w, h], index) => <rect key={index} x={x} y={y} width={w} height={h} rx="1" fill="currentColor" stroke="#fff" strokeWidth="0.6" />)}
              </svg>
            </button>
          ))}
          {canPutBack && (
            <button type="button" className="ml-auto flex h-8 w-8 items-center justify-center rounded-[7px] text-black/55 outline-none hover:bg-black/5 hover:text-black focus-visible:ring-2 focus-visible:ring-black/40" title="Put notes back" aria-label="Put notes back" onClick={() => void bridge.putBack()}><Undo2 size={14} /></button>
          )}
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

/** The layouts the notes can be tidied into, each with a small picture of itself. */
const LAYOUTS: ["right" | "left" | "top" | "grid" | "cascade", string, [number, number, number, number][]][] = [
  ["right", "Column on the right", [[16, 2, 6, 4], [16, 7, 6, 4], [16, 12, 6, 4]]],
  ["left", "Column on the left", [[2, 2, 6, 4], [2, 7, 6, 4], [2, 12, 6, 4]]],
  ["top", "Row along the top", [[2, 2, 6, 5], [9, 2, 6, 5], [16, 2, 6, 5]]],
  ["grid", "Grid", [[9, 2, 6, 6], [16, 2, 6, 6], [9, 9, 6, 6], [16, 9, 6, 6]]],
  ["cascade", "Cascade", [[2, 2, 9, 7], [5, 5, 9, 7], [8, 8, 9, 7]]]
];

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
