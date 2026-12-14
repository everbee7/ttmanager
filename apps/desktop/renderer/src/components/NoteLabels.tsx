import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LABEL_COLORS, type NoteLabel } from "@shared/contracts";
import { tintOf } from "@/lib/notes";

/** A label as it shows on a note: a small coloured pill. */
export function LabelChip({ label, small, onRemove }: { label: NoteLabel; small?: boolean; onRemove?: () => void }) {
  const tint = tintOf(label.color);
  return (
    <span
      className={`inline-flex max-w-[160px] shrink-0 items-center gap-1 rounded-full border border-black/10 font-semibold ${small ? "px-1.5 text-[10px] leading-[16px]" : "px-2 text-[11px] leading-[20px]"}`}
      style={{ background: tint.chip, color: tint.ink }}
    >
      <span className="truncate">{label.name}</span>
      {onRemove && (
        <button type="button" className="-mr-1 inline-flex h-4 w-4 items-center justify-center rounded-full outline-none hover:bg-black/15 focus-visible:ring-1 focus-visible:ring-black/50" onClick={onRemove} aria-label={`Remove ${label.name}`}>
          <X size={10} />
        </button>
      )}
    </span>
  );
}

/** Closes a small menu when a click lands outside it or Escape is pressed. */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      // The button that opens the menu closes it itself.
      if ((event.target as Element).closest?.("[data-menu-button]")) return;
      if (ref.current && !ref.current.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return ref;
}

type MenuProps = {
  labels: NoteLabel[];
  /** The labels that are on: on a note, or the one the list is filtered by. */
  chosen: string[];
  onToggle: (id: string) => void;
  /** A label was added, renamed, recoloured or deleted. */
  onChanged: () => void;
};

/**
 * The list of labels: tick the ones that apply, add a new one at the bottom,
 * and rename, recolour or delete one with its pencil.
 */
export function LabelMenu({ labels, chosen, onToggle, onChanged }: MenuProps) {
  const bridge = window.tt?.notes;
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  async function run(work: () => Promise<unknown>) {
    try {
      setError("");
      await work();
      onChanged();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "Something went wrong");
      return false;
    }
  }

  async function add() {
    const text = fresh.trim();
    if (!text || !bridge) return;
    // A new label takes the colour used least so far.
    const used = (color: string) => labels.filter((label) => label.color === color).length;
    const color = [...LABEL_COLORS].sort((a, b) => used(a) - used(b))[0];
    let made: NoteLabel | undefined;
    if (await run(async () => { made = await bridge.saveLabel({ name: text, color }); })) {
      setFresh("");
      if (made) onToggle(made.id);
    }
  }

  function startEdit(label: NoteLabel) {
    setEditing(label.id);
    setName(label.name);
    setDeleting(false);
    setError("");
  }

  async function rename(label: NoteLabel) {
    const text = name.trim();
    if (text && text !== label.name) await run(() => bridge!.saveLabel({ id: label.id, name: text, color: label.color }));
    setEditing(null);
  }

  return (
    <div className="w-full min-w-0 text-[12px]">
      <div className="max-h-[220px] overflow-auto p-1">
        {labels.map((label) => editing === label.id ? (
          <div key={label.id} className="rounded-[8px] bg-ink/5 p-1.5">
            <div className="flex items-center gap-1">
              <input
                className="h-6 min-w-0 flex-1 rounded-[6px] border border-line bg-surface px-1.5 text-[12px] text-ink outline-none focus:border-accent"
                value={name}
                maxLength={40}
                autoFocus
                aria-label="Label name"
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void rename(label);
                  if (event.key === "Escape") { event.stopPropagation(); setEditing(null); }
                }}
              />
              <button type="button" className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] text-ink outline-none hover:bg-ink/10 focus-visible:ring-2 focus-visible:ring-accent" onClick={() => void rename(label)} aria-label="Done" title="Done"><Check size={13} /></button>
            </div>
            <div className="mt-1.5 flex items-center gap-1">
              {LABEL_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className={`h-4 w-4 rounded-full border outline-none transition hover:scale-110 focus-visible:ring-2 focus-visible:ring-accent ${label.color === color ? "border-black/70 ring-1 ring-black/40" : "border-black/15"}`}
                  style={{ background: tintOf(color).dot }}
                  title={tintOf(color).label}
                  aria-label={tintOf(color).label}
                  aria-pressed={label.color === color}
                  onClick={() => void run(() => bridge!.saveLabel({ id: label.id, name: name.trim() || label.name, color }))}
                />
              ))}
              <span className="flex-1" />
              {deleting ? (
                <button type="button" className="rounded-[6px] px-1.5 py-0.5 text-[11px] font-semibold text-urgent outline-none hover:bg-urgent/10 focus-visible:ring-2 focus-visible:ring-urgent" onClick={() => void run(() => bridge!.deleteLabel(label.id)).then(() => setEditing(null))}>Delete</button>
              ) : (
                <button type="button" className="inline-flex h-5 w-5 items-center justify-center rounded-[6px] text-muted outline-none hover:bg-ink/10 hover:text-urgent focus-visible:ring-2 focus-visible:ring-accent" onClick={() => setDeleting(true)} aria-label="Delete label" title="Delete label"><Trash2 size={12} /></button>
              )}
            </div>
          </div>
        ) : (
          <div key={label.id} className="group/label flex items-center gap-1 rounded-[8px] hover:bg-ink/5">
            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 rounded-[8px] px-1.5 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent" role="menuitemcheckbox" aria-checked={chosen.includes(label.id)} onClick={() => onToggle(label.id)}>
              <span className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border ${chosen.includes(label.id) ? "border-accent bg-accent text-white" : "border-muted/70"}`}>
                {chosen.includes(label.id) && <Check size={11} strokeWidth={3} />}
              </span>
              <LabelChip label={label} />
            </button>
            <button type="button" className="mr-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] text-muted opacity-0 outline-none hover:bg-ink/10 hover:text-ink focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-accent group-hover/label:opacity-100" onClick={() => startEdit(label)} aria-label={`Edit ${label.name}`} title="Edit"><Pencil size={11} /></button>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-1 border-t border-line p-1.5">
        <Plus size={13} className="shrink-0 text-muted" />
        <input
          className="h-6 min-w-0 flex-1 bg-transparent text-[12px] text-ink outline-none placeholder:text-muted"
          placeholder="New label"
          aria-label="New label"
          value={fresh}
          maxLength={40}
          onChange={(event) => setFresh(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void add();
          }}
        />
        {fresh.trim() && <button type="button" className="rounded-[6px] px-1.5 py-0.5 text-[11px] font-semibold text-accent outline-none hover:bg-accent/10 focus-visible:ring-2 focus-visible:ring-accent" onClick={() => void add()}>Add</button>}
      </div>
      {error && <div className="border-t border-line px-2 py-1 text-[11px] text-urgent">{error}</div>}
    </div>
  );
}
