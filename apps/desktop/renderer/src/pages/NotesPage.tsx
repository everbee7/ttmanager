import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Popover from "@radix-ui/react-popover";
import { ArrowUpToLine, Check, Copy, Eye, EyeOff, ListChecks, Pin, Plus, RotateCcw, Search, StickyNote, Tag, Trash2, Undo2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { DEFAULT_WINDOW_TOOLS, type DesktopNotes, type Note, type NoteLabel, type NotePatch } from "@shared/contracts";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { FindBar, NO_FIND, stepFind, type FindState } from "@/components/FindBar";
import { NoteColorPicker } from "@/components/NoteColors";
import { LabelChip, LabelMenu, useDismiss } from "@/components/NoteLabels";
import { ResizeHandle, useStoredWidth } from "@/components/ResizeHandle";
import { RichTextEditor, RichTextView } from "@/components/RichTextEditor";
import { PageHeader } from "@/components/PageHeader";
import { DesktopOnlyNotice } from "@/components/ui";
import { getSnapshot } from "@/lib/api";
import { findLines } from "@/lib/find";
import { hotkeyParts } from "@/lib/hotkeys";
import { checklistProgress, editedLabel, labelsOf, noteHead, noteMatches, paperOf, sortNotes, tintOf, trashDaysLeft } from "@/lib/notes";
import { contentToPlain, normalizeEditorHtml } from "@/lib/richText";

const SAVE_DELAY_MS = 400;
const UNDO_MS = 7000;
const LIST = { width: 320, min: 240, max: 640 };

export function NotesPage() {
  const qc = useQueryClient();
  const bridge = window.tt?.notes;
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("id") ?? "";
  const [trash, setTrash] = useState(false);
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const [focusEditor, setFocusEditor] = useState(false);
  const [removed, setRemoved] = useState<string | null>(null);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [listWidth, setListWidth] = useStoredWidth("tt.notesListWidth", LIST.width, LIST.min, LIST.max);
  const searchRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLElement>(null);
  // Find in the open note. A search of the list carries over, so its matches are marked in the note too.
  const [find, setFind] = useState<FindState>(NO_FIND);
  const [findCount, setFindCount] = useState(0);
  const [fromSearch, setFromSearch] = useState(false);
  const [filter, setFilter] = useState<string[]>([]);
  const [labelMenu, setLabelMenu] = useState<"note" | "list" | null>(null);
  const [desktop, setDesktop] = useState<DesktopNotes>({ count: 0, hidden: false, closed: [] });
  const menuRef = useDismiss(labelMenu !== null, () => setLabelMenu(null));
  const pending = useRef<{ id: string; change: { title?: string; content?: string } } | null>(null);
  const timer = useRef<number | null>(null);
  const creating = useRef(false);

  const { data: snapshot } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const newHotkey = hotkeyParts((snapshot?.settings.windowTools ?? DEFAULT_WINDOW_TOOLS).hotkeys.newNote).join("+");
  const { data: notes = [], isLoading } = useQuery({ queryKey: ["notes", trash], queryFn: () => bridge!.list(trash), enabled: Boolean(bridge) });

  const { data: labels = [] } = useQuery<NoteLabel[]>({ queryKey: ["noteLabels"], queryFn: () => bridge!.labels(), enabled: Boolean(bridge) });
  // A label that was deleted stops filtering the list.
  const activeFilter = useMemo(() => filter.filter((id) => labels.some((label) => label.id === id)), [filter, labels]);
  const toggleFilter = (id: string) => setFilter((current) => (current.includes(id) ? current.filter((one) => one !== id) : [...current, id]));

  const rows = useMemo(() => {
    const withText = notes.map((note) => ({ note, plain: contentToPlain(note.content) }));
    // Several labels chosen: a note with any one of them is shown.
    const labelled = activeFilter.length && !trash ? withText.filter((row) => row.note.labels.some((id) => activeFilter.includes(id))) : withText;
    const matching = query.trim() ? labelled.filter((row) => noteMatches(`${row.note.title}\n${row.plain}`, query)) : labelled;
    // With a search, each note shows the lines that match, and how many matches it has.
    const found = matching.map((row) => ({ ...row, hits: query.trim() ? findLines(row.plain, query, 3) : null }));
    if (trash) return found;
    const order = sortNotes(found.map((row) => row.note)).map((note) => note.id);
    return [...found].sort((a, b) => order.indexOf(a.note.id) - order.indexOf(b.note.id));
  }, [notes, query, trash, activeFilter]);
  const selected = notes.find((note) => note.id === selectedId) ?? null;

  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["notes"] }), qc.invalidateQueries({ queryKey: ["noteLabels"] })]);
  const select = (id: string) => setParams(id ? { id } : {}, { replace: true });

  async function act<T>(work: () => Promise<T>) {
    try {
      setError("");
      const result = await work();
      await refresh();
      return result;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "Something went wrong");
      return undefined;
    }
  }

  async function flush() {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const save = pending.current;
    if (!save || !bridge) return;
    pending.current = null;
    await bridge.update(save.id, save.change).catch(() => { pending.current ??= save; });
  }

  /** Saves what was typed and throws away a note that was left blank. */
  async function leave(id: string) {
    await flush();
    if (id && !trash) await bridge?.discardIfEmpty(id).catch(() => undefined);
  }

  async function open(id: string, match = 0) {
    // Opened from a search: the note shows its matches, on the one that was clicked.
    if (query.trim() && !trash) {
      setFromSearch(true);
      setFind((state) => ({ open: true, query, index: match, focusKey: state.focusKey }));
    } else if (id !== selectedId) {
      setFind(NO_FIND);
    }
    if (id === selectedId) return;
    await leave(selectedId);
    setFocusEditor(false);
    select(id);
    void refresh();
  }
  // The search changed while a note is open: its marks follow, and go when the search is cleared.
  useEffect(() => {
    if (query.trim() && selectedId && !trash) {
      setFromSearch(true);
      setFind((state) => ({ open: true, query, index: 0, focusKey: state.focusKey }));
    } else if (fromSearch) {
      setFromSearch(false);
      setFind(NO_FIND);
    }
  }, [query]);

  async function create() {
    if (!bridge || creating.current) return;
    creating.current = true;
    try {
      await leave(selectedId);
      if (trash) setTrash(false);
      setQuery("");
      // Made while looking at some labels, the new note gets those labels.
      const note = await act(() => bridge.create({ content: "", labels: activeFilter }));
      if (note) {
        setFocusEditor(true);
        select(note.id);
      }
    } finally {
      creating.current = false;
    }
  }

  function typed(change: { title?: string; content?: string }) {
    if (!selected) return;
    pending.current = { id: selected.id, change: { ...(pending.current?.id === selected.id ? pending.current.change : {}), ...change } };
    // The list shows the new title straight away; the save follows.
    qc.setQueryData<Note[]>(["notes", false], (list) => list?.map((note) => (note.id === selected.id ? { ...note, ...change, updatedAtUtc: new Date().toISOString() } : note)));
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  }

  function onType(html: string) {
    typed({ content: normalizeEditorHtml(html) ?? "" });
  }

  function toggleLabel(id: string) {
    if (!selected) return;
    void patch({ labels: selected.labels.includes(id) ? selected.labels.filter((one) => one !== id) : [...selected.labels, id] });
  }

  async function patch(change: NotePatch) {
    if (!selected || !bridge) return;
    await flush();
    await act(() => bridge.update(selected.id, change));
  }

  async function remove(note: Note) {
    if (!bridge) return;
    await flush();
    const blank = !contentToPlain(note.content) && !note.title.trim();
    const next = rows[rows.findIndex((row) => row.note.id === note.id) + 1]?.note.id ?? rows.find((row) => row.note.id !== note.id)?.note.id ?? "";
    await act(() => (blank ? bridge.purge(note.id) : bridge.remove(note.id)));
    if (note.id === selectedId) select(next);
    setRemoved(blank ? null : note.id);
  }

  async function restore(id: string) {
    if (!bridge) return;
    const note = await act(() => bridge.restore(id));
    setRemoved(null);
    if (note) {
      setTrash(false);
      select(note.id);
    }
  }

  // ?add=note (command palette) starts a new note.
  useEffect(() => {
    if (params.get("add") === "note") void create();
  }, [params]);

  // Notes changed in a desktop note window show up here; the open one reloads unless it is being typed in.
  useEffect(() => {
    if (!bridge) return;
    return bridge.onChange((change) => {
      const idle = pending.current === null && !document.hasFocus();
      void refresh().then(() => {
        if (idle && (!change.id || change.id === selectedId)) setRevision((value) => value + 1);
      });
    });
  }, [bridge, selectedId]);

  // The notes on the desktop: how many, and whether they are put away.
  useEffect(() => {
    if (!bridge) return;
    void bridge.desktop().then(setDesktop).catch(() => undefined);
    return bridge.onDesktop(setDesktop);
  }, [bridge]);

  useEffect(() => {
    const save = () => void flush();
    window.addEventListener("blur", save);
    window.addEventListener("beforeunload", save);
    return () => {
      window.removeEventListener("blur", save);
      window.removeEventListener("beforeunload", save);
      void flush();
    };
  }, []);

  useEffect(() => {
    if (!removed) return;
    const handle = window.setTimeout(() => setRemoved(null), UNDO_MS);
    return () => window.clearTimeout(handle);
  }, [removed]);

  useEffect(() => {
    if (!copied) return;
    const handle = window.setTimeout(() => setCopied(false), 1200);
    return () => window.clearTimeout(handle);
  }, [copied]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        // In a note, Ctrl+F finds in that note; anywhere else it searches all notes.
        if (noteRef.current?.contains(document.activeElement) && !searchRef.current?.contains(document.activeElement)) {
          setFromSearch(false);
          setFind((state) => ({ ...state, open: true, focusKey: state.focusKey + 1 }));
          return;
        }
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Nothing chosen yet: show the first note instead of an empty pane.
  useEffect(() => {
    if (!selected && rows.length && !params.get("add") && !creating.current) select(rows[0].note.id);
  }, [selected, rows, params]);

  if (!bridge) {
    return (
      <div className="h-full overflow-auto p-5">
        <PageHeader title="Notes" />
        <DesktopOnlyNotice />
      </div>
    );
  }

  const paper = paperOf(selected?.color ?? "yellow");
  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader title="Notes">
        {error && <span className="max-w-[260px] truncate text-[12px] text-urgent" title={error}>{error}</span>}
        <div className="flex rounded-[10px] border border-line bg-surface p-0.5" role="group" aria-label="Show">
          <TabButton active={!trash} onClick={() => { void leave(selectedId); setTrash(false); select(""); }}>Notes</TabButton>
          <TabButton active={trash} onClick={() => { void leave(selectedId); setTrash(true); setConfirmEmpty(false); select(""); }}>Trash</TabButton>
        </div>
        {desktop.count > 0 && (
          <button className="focus-ring inline-flex items-center gap-1.5 rounded-[10px] border border-line px-3 py-1.5 text-[13px] text-ink hover:bg-surface" onClick={() => void bridge.setHidden(!desktop.hidden).then(setDesktop).catch(() => undefined)} aria-pressed={desktop.hidden}>
            {desktop.hidden ? <Eye size={15} /> : <EyeOff size={15} />} {desktop.hidden ? "Show" : "Hide"} desktop notes <span className="rounded-full bg-ink/10 px-1.5 text-[11px] tabular-nums text-muted">{desktop.count}</span>
          </button>
        )}
        <button className="focus-ring inline-flex items-center gap-1.5 rounded-[10px] bg-accent px-3 py-1.5 text-[13px] font-semibold text-surface hover:brightness-110" onClick={() => void create()} title={newHotkey ? `New sticky note from anywhere: ${newHotkey}` : undefined}>
          <Plus size={15} /> New note
        </button>
      </PageHeader>

      <div className="relative grid min-h-0 flex-1 gap-4" style={{ gridTemplateColumns: `min(${listWidth}px, 60%) minmax(0, 1fr)` }}>
        <ResizeHandle label="Notes list width" width={listWidth} min={LIST.min} max={LIST.max} reset={LIST.width} onChange={setListWidth} className="absolute bottom-3 top-3" style={{ left: `calc(min(${listWidth}px, 60%) + 3.5px)` }} />
        <section className="flex min-h-0 flex-col overflow-hidden rounded-[14px] border border-line bg-panel shadow-panel">
          <div className="relative border-b border-line p-2">
            <Search size={14} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
            <input
              ref={searchRef}
              className="focus-ring h-8 w-full rounded-[8px] border border-line bg-surface pl-8 pr-8 text-[13px] outline-none placeholder:text-muted"
              placeholder="Search"
              aria-label="Search notes"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setQuery("");
                if (event.key === "Enter" && rows[0]) void open(rows[0].note.id);
              }}
            />
            {query && <button className="focus-ring absolute right-3.5 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-[6px] text-muted hover:text-ink" onClick={() => setQuery("")} aria-label="Clear search"><X size={13} /></button>}
          </div>
          {!trash && (
            <div className="relative flex items-center gap-1 border-b border-line px-2 py-1.5">
              <div
                className="label-row flex min-w-0 flex-1 gap-1 overflow-x-auto"
                role="group"
                aria-label="Label"
                onWheel={(event) => {
                  // The mouse wheel moves the row sideways.
                  if (event.deltaY && !event.shiftKey) event.currentTarget.scrollLeft += event.deltaY;
                }}
              >
                <FilterChip active={!activeFilter.length} onClick={() => setFilter([])}>All</FilterChip>
                {labels.map((label) => (
                  <FilterChip key={label.id} active={activeFilter.includes(label.id)} dot={tintOf(label.color).dot} onClick={() => toggleFilter(label.id)}>{label.name}</FilterChip>
                ))}
              </div>
              <span data-menu-button className="shrink-0"><BarButton label="Labels" active={labelMenu === "list"} onClick={() => setLabelMenu(labelMenu === "list" ? null : "list")}><Tag size={13} /></BarButton></span>
              {labelMenu === "list" && (
                <div ref={menuRef} className="absolute right-2 top-full z-20 mt-1 w-[230px] rounded-[10px] border border-line glass-solid bg-panel shadow-panel">
                  <LabelMenu labels={labels} chosen={activeFilter} onToggle={toggleFilter} onChanged={() => void refresh()} />
                </div>
              )}
            </div>
          )}
          <div className="scroll-smooth-ui min-h-0 flex-1 overflow-auto p-2">
            {rows.map(({ note, plain, hits }) => {
              const { title, preview } = noteHead(note.title, plain);
              const progress = checklistProgress(note.content);
              const mine = labelsOf(note.labels, labels);
              const active = note.id === selectedId;
              return (
                <button
                  key={note.id}
                  className={`focus-ring group relative mb-1.5 block w-full overflow-hidden rounded-[10px] border py-2 pl-4 pr-3 text-left transition ${active ? "border-accent bg-accent/10" : "border-transparent hover:bg-surface"}`}
                  onClick={() => void open(note.id)}
                  aria-current={active}
                >
                  <span className="absolute inset-y-2 left-1.5 w-1 rounded-full" style={{ background: paperOf(note.color).edge }} aria-hidden="true" />
                  <span className="flex items-center gap-1.5">
                    <span className={`min-w-0 flex-1 truncate text-[13px] font-semibold ${title ? "" : "text-muted"}`}>{title || "New note"}</span>
                    {note.pinned && <Pin size={12} className="shrink-0 text-accent" aria-label="Pinned" />}
                    {note.sticky && (desktop.hidden || desktop.closed.includes(note.id) ? <EyeOff size={12} className="shrink-0 text-muted" aria-label="On desktop, hidden" /> : <StickyNote size={12} className="shrink-0 text-muted" aria-label="On desktop" />)}
                  </span>
                  {hits && hits.count > 0 ? (
                    <span className="mt-1 block space-y-0.5">
                      {hits.lines.map((line) => (
                        <span
                          key={line.index}
                          role="link"
                          className="block truncate rounded-[6px] px-1.5 py-0.5 text-[12px] text-muted hover:bg-accent/15 hover:text-ink"
                          title="Go to this line"
                          onClick={(event) => { event.stopPropagation(); void open(note.id, line.index); }}
                        >
                          {line.before}<mark className="find-hit rounded-[2px] px-px text-ink">{line.match}</mark>{line.after}
                        </span>
                      ))}
                    </span>
                  ) : preview && <span className="mt-0.5 line-clamp-2 block text-[12px] text-muted">{preview}</span>}
                  {mine.length > 0 && <span className="mt-1 flex flex-wrap gap-1">{mine.map((label) => <LabelChip key={label.id} label={label} small />)}</span>}
                  <span className="mt-1 flex items-center gap-2 text-[11px] text-muted/80">
                    {trash ? `${trashDaysLeft(note.deletedAtUtc)} days left` : editedLabel(note.updatedAtUtc)}
                    {progress.total > 0 && <span className={`inline-flex items-center gap-1 tabular-nums ${progress.done === progress.total ? "text-accent" : ""}`}><ListChecks size={12} />{progress.done}/{progress.total}</span>}
                    {hits && hits.count > 0 && <span className="ml-auto rounded-full bg-accent/15 px-1.5 tabular-nums text-accent">{hits.count} {hits.count === 1 ? "match" : "matches"}</span>}
                  </span>
                </button>
              );
            })}
            {!rows.length && !isLoading && (
              <div className="flex h-full min-h-[160px] flex-col items-center justify-center gap-3 text-[13px] text-muted">
                {query ? "No matches" : trash ? "Trash is empty" : activeFilter.length ? (activeFilter.length > 1 ? "No notes with these labels" : "No notes with this label") : "No notes yet"}
                {!query && !trash && <button className="focus-ring rounded-[10px] border border-line px-3 py-1.5 text-ink hover:bg-surface" onClick={() => void create()}>New note</button>}
              </div>
            )}
          </div>
          {removed && !trash && (
            <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2 text-[12px] text-muted">
              Moved to trash
              <button className="focus-ring inline-flex items-center gap-1 rounded-[7px] px-2 py-1 font-semibold text-accent hover:bg-surface" onClick={() => void restore(removed)}><Undo2 size={13} /> Undo</button>
            </div>
          )}
          {trash && notes.length > 0 && (
            <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2 text-[12px] text-muted">
              {notes.length} in trash
              <button className="focus-ring rounded-[7px] px-2 py-1 hover:bg-surface hover:text-ink" onClick={() => setConfirmEmpty(true)}>Empty trash</button>
              <ConfirmDialog
                open={confirmEmpty}
                title="Empty the trash?"
                detail={`${notes.length} note${notes.length === 1 ? " is" : "s are"} deleted for good.`}
                choices={[{ label: "Delete all", tone: "danger", onPick: () => { setConfirmEmpty(false); select(""); void act(() => bridge.emptyTrash()); } }]}
                onCancel={() => setConfirmEmpty(false)}
              />
            </div>
          )}
        </section>

        <section ref={noteRef} className="flex min-h-0 flex-col overflow-hidden rounded-[14px] border border-line bg-panel shadow-panel">
          {selected && !trash && (
            <>
              <div className="flex items-center gap-1 border-b border-line px-3 py-2">
                <Popover.Root>
                  <Popover.Trigger asChild>
                    <button type="button" className="focus-ring inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2 text-[12px] text-muted hover:bg-surface hover:text-ink" title="Color" aria-label="Color">
                      <span className="h-[18px] w-[18px] rounded-full border border-black/25" style={{ background: paper.paper }} />
                      {paper.label.startsWith("#") ? "Color" : paper.label}
                    </button>
                  </Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content align="start" sideOffset={6} className="anim-popover note-paper z-50 w-[248px] rounded-[12px] border border-black/20 bg-white shadow-panel">
                      <NoteColorPicker value={selected.color} onPick={(color) => void patch({ color: color as Note["color"] })} />
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>
                <span className="ml-3 min-w-0 flex-1 truncate text-[12px] text-muted">Edited {editedLabel(selected.updatedAtUtc).toLowerCase()}</span>
                <BarButton label={selected.pinned ? "Unpin" : "Pin to top of list"} active={selected.pinned} onClick={() => void patch({ pinned: !selected.pinned })}><Pin size={14} /></BarButton>
                {selected.sticky && <BarButton label={selected.onTop ? "Stop keeping on top of other windows" : "Keep on top of other windows"} active={selected.onTop} onClick={() => void patch({ onTop: !selected.onTop })}><ArrowUpToLine size={14} /></BarButton>}
                {selected.sticky && (desktop.hidden || desktop.closed.includes(selected.id)) && <BarButton label="Show on desktop" onClick={() => void bridge.showSticky(selected.id).then(setDesktop).catch(() => undefined)}><Eye size={14} /><span className="text-[12px]">Show</span></BarButton>}
                <BarButton label={selected.sticky ? "Take off desktop" : "Stick on desktop"} active={selected.sticky} onClick={() => void patch({ sticky: !selected.sticky })}><StickyNote size={14} /><span className="text-[12px]">{selected.sticky ? "On desktop" : "Stick"}</span></BarButton>
                <BarButton label="Copy text" onClick={() => void navigator.clipboard.writeText(contentToPlain(selected.content)).then(() => setCopied(true))}>{copied ? <Check size={14} /> : <Copy size={14} />}</BarButton>
                <BarButton label="Move to trash" onClick={() => void remove(selected)}><Trash2 size={14} /></BarButton>
              </div>
              <div className="h-1 shrink-0" style={{ background: paper.edge }} aria-hidden="true" />
              <input
                key={`${selected.id}:${revision}`}
                className="shrink-0 bg-transparent px-5 pb-1 pt-4 text-[19px] font-bold text-ink outline-none placeholder:font-semibold placeholder:text-muted/60"
                defaultValue={selected.title}
                maxLength={120}
                placeholder={noteHead("", contentToPlain(selected.content)).title || "Title"}
                aria-label="Title"
                onChange={(event) => typed({ title: event.target.value })}
              />
              <div className="relative flex shrink-0 flex-wrap items-center gap-1 px-5 pb-1">
                {labelsOf(selected.labels, labels).map((label) => <LabelChip key={label.id} label={label} onRemove={() => toggleLabel(label.id)} />)}
                <span data-menu-button>
                  <button type="button" className={`focus-ring inline-flex items-center gap-1 rounded-full border border-dashed border-line px-2 text-[11px] leading-[20px] hover:border-accent hover:text-accent ${labelMenu === "note" ? "border-accent text-accent" : "text-muted"}`} onClick={() => setLabelMenu(labelMenu === "note" ? null : "note")} aria-expanded={labelMenu === "note"}>
                    <Tag size={11} /> Label
                  </button>
                </span>
                {labelMenu === "note" && (
                  <div ref={menuRef} className="absolute left-5 top-full z-20 mt-1 w-[230px] rounded-[10px] border border-line glass-solid bg-panel shadow-panel">
                    <LabelMenu labels={labels} chosen={selected.labels} onToggle={toggleLabel} onChanged={() => void refresh()} />
                  </div>
                )}
              </div>
              {find.open && <FindBar query={find.query} index={findCount ? find.index % findCount : 0} count={findCount} focusKey={find.focusKey || undefined} onQuery={(next) => { setFromSearch(false); setFind((state) => ({ ...state, query: next, index: 0 })); }} onStep={(by) => setFind((state) => stepFind(state, by, findCount))} onClose={() => { setFromSearch(false); setFind(NO_FIND); }} />}
              <div className="min-h-0 flex-1">
                <RichTextEditor key={selected.id} value={selected.content} onChange={onType} resetKey={`${selected.id}:${revision}`} label="Note" placeholder="Write a note..." layout="fill" autoFocus={focusEditor} find={find.open ? find : null} onFindCount={setFindCount} />
              </div>
            </>
          )}
          {selected && trash && (
            <>
              <div className="flex items-center gap-1 border-b border-line px-3 py-2">
                <span className="min-w-0 flex-1 truncate text-[12px] text-muted">Deleted {editedLabel(selected.deletedAtUtc ?? selected.updatedAtUtc).toLowerCase()}</span>
                <BarButton label="Restore" onClick={() => void restore(selected.id)}><RotateCcw size={14} /><span className="text-[12px]">Restore</span></BarButton>
                <BarButton label="Delete forever" onClick={() => { select(""); void act(() => bridge.purge(selected.id)); }}><Trash2 size={14} /><span className="text-[12px]">Delete forever</span></BarButton>
              </div>
              <div className="scroll-smooth-ui min-h-0 flex-1 overflow-auto px-5 py-4 text-[14px]">
                <RichTextView value={selected.content} />
              </div>
            </>
          )}
          {!selected && (
            <div className="flex flex-1 items-center justify-center text-muted">
              <StickyNote size={40} strokeWidth={1.25} className="opacity-40" />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function FilterChip({ active, dot, onClick, children }: { active: boolean; dot?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`focus-ring inline-flex max-w-[160px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 text-[11px] leading-[20px] transition ${active ? "border-accent bg-accent/15 font-semibold text-ink" : "border-line text-muted hover:text-ink"}`} aria-pressed={active} onClick={onClick}>
      {dot && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: dot }} aria-hidden="true" />}
      <span className="truncate">{children}</span>
    </button>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button className={`focus-ring rounded-[8px] px-3 py-1 text-[13px] ${active ? "bg-accent font-semibold text-surface" : "text-muted hover:text-ink"}`} aria-pressed={active} onClick={onClick}>
      {children}
    </button>
  );
}

function BarButton({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`focus-ring inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-[8px] px-2 transition ${active ? "bg-accent/20 text-accent" : "text-muted hover:bg-surface hover:text-ink"}`}
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
    >
      {children}
    </button>
  );
}
