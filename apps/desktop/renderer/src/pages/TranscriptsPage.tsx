import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, AudioLines, ChevronDown, ChevronUp, Captions, Copy, Download, FileAudio, Languages, Mic, MonitorSpeaker, PanelRight, Pause, Play, Search, Sparkles, Square, StickyNote, Trash2 } from "lucide-react";
import { format } from "date-fns";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { Transcript, TranscriberState, TranscriptSource } from "@shared/contracts";
import { getSnapshot } from "@/lib/api";
import { formatElapsed } from "@/lib/recorderEngine";
import { findHits, LANGUAGES, languageName, transcriptHtml, transcriptParagraphs, transcriptText, transcriptTitle, wordCount } from "@/lib/transcripts";
import { toast } from "@/lib/toast";
import { DesktopOnlyNotice, PageHeader, Switch } from "@/components/ui";
import { HotkeyKeys, useHotkeyStates, useMediaSettings } from "./RecordPage";

const OFF: TranscriberState = { status: "off", sessionId: null, sessionStartedAtMs: null, error: "", fileProgress: null };
const SOURCE_LABEL: Record<TranscriptSource, string> = { mic: "Microphone", system: "Computer sound", both: "Microphone and computer" };

export function useTranscriberState() {
  const [state, setState] = useState<TranscriberState>(OFF);
  useEffect(() => {
    const bridge = window.tt?.transcriber;
    if (!bridge) return;
    void bridge.state().then(setState).catch(() => undefined);
    return bridge.onState(setState);
  }, []);
  return state;
}

export function TranscriptsPage() {
  const qc = useQueryClient();
  const bridge = window.tt?.transcriber;
  const state = useTranscriberState();
  const [settings, update] = useMediaSettings();
  const options = settings.transcription;
  const [params, setParams] = useSearchParams();
  const selected = params.get("id");
  const [query, setQuery] = useState("");
  const { data: snapshot } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const hotkeys = snapshot?.settings.windowTools.enabled ? snapshot.settings.windowTools.hotkeys : null;
  const hotkeyStates = useHotkeyStates();
  const list = useQuery({ queryKey: ["transcripts", query], queryFn: () => bridge?.list(query) ?? Promise.resolve([]), enabled: Boolean(bridge), placeholderData: (previous) => previous });

  useEffect(() => bridge?.onChange(() => void qc.invalidateQueries({ queryKey: ["transcripts"] })), [bridge, qc]);

  const on = state.status !== "off" && state.status !== "error";
  const paused = state.status === "paused";
  const open = (id: string | null) => setParams(id ? { id } : {}, { replace: false });

  async function toggle() {
    if (!bridge) return;
    if (on) return void bridge.stop();
    const problem = await bridge.start();
    if (problem) toast(problem, "error");
  }

  async function liveCaptions() {
    const message = await bridge?.liveCaptions();
    if (message) toast(message, /off$/.test(message) ? "ok" : "error");
  }

  return (
    <div className="h-full overflow-auto p-5">
      <PageHeader title="Transcripts">
        {on && (
          <div className="anim-fade flex items-center gap-2 rounded-[10px] border border-line px-2.5 py-1 text-[13px]">
            <span className={`h-2.5 w-2.5 rounded-full ${paused ? "bg-amber-400" : state.status === "hearing" ? "rec-dot bg-red-500" : "bg-emerald-400"}`} />
            <span className="font-semibold">{state.status === "loading" ? "Getting ready" : paused ? "Paused" : state.status === "hearing" ? "Transcribing" : "Listening"}</span>
            {state.status !== "loading" && (
              <button className="focus-ring flex h-7 w-7 items-center justify-center rounded-[8px] text-muted hover:bg-surface hover:text-ink" aria-label={paused ? "Resume" : "Pause"} title={paused ? "Resume" : "Pause"} onClick={() => void bridge?.pause(!paused)}>{paused ? <Play size={14} /> : <Pause size={14} />}</button>
            )}
            <button className="focus-ring flex h-7 items-center gap-1.5 rounded-[8px] bg-red-500 px-2.5 text-[12px] font-semibold text-white hover:bg-red-400" onClick={() => void bridge?.stop()}><Square size={11} fill="currentColor" /> Stop</button>
          </div>
        )}
      </PageHeader>

      {!bridge && <DesktopOnlyNotice />}

      <div className="grid max-w-[1080px] grid-cols-[minmax(0,1fr)_340px] items-start gap-4">
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <ActionCard
              icon={on ? <Square size={18} fill="currentColor" /> : <AudioLines size={22} />}
              active={on}
              title={on ? "Stop transcribing" : "Transcribe"}
              detail={state.status === "error" && state.error ? state.error : SOURCE_LABEL[options.source]}
              problem={state.status === "error"}
              hotkey={hotkeys?.transcribe}
              taken={hotkeyStates?.transcribe === "in-use"}
              disabled={!bridge}
              onClick={() => void toggle()}
            />
            <ActionCard icon={<Captions size={22} />} title="Live captions" detail="From Windows" hotkey={hotkeys?.liveCaptions} taken={hotkeyStates?.liveCaptions === "in-use"} disabled={!bridge} onClick={() => void liveCaptions()} />
          </div>

          <section className="rounded-[14px] border border-line bg-panel shadow-panel">
            {state.fileProgress !== null && (
              <div className="anim-fade flex items-center gap-3 border-b border-line px-4 py-2.5 text-[13px]">
                <span className="h-3.5 w-3.5 shrink-0 rounded-full border-2 border-accent border-t-transparent anim-spin" />
                <span className="shrink-0">Reading a recording</span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface"><div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${Math.round(state.fileProgress * 100)}%` }} /></div>
                <span className="w-9 shrink-0 text-right tabular-nums text-muted">{Math.round(state.fileProgress * 100)}%</span>
                <button className="focus-ring rounded-[8px] border border-line px-2 py-0.5 text-[12px] hover:bg-surface" onClick={() => void bridge?.cancelFile()}>Stop</button>
              </div>
            )}
            {selected
              ? <TranscriptView key={selected} id={selected} live={state.sessionId === selected} find={query} onBack={() => open(null)} />
              : (
                <>
                  <div className="flex items-center gap-3 px-4 pb-2 pt-3.5">
                    <h2 className="text-[15px] font-semibold">All transcripts</h2>
                    <label className="ml-auto flex w-[240px] items-center gap-2 rounded-[10px] border border-line bg-surface px-2.5 py-1 focus-within:border-accent">
                      <Search size={14} className="shrink-0 text-muted" />
                      <input className="w-full bg-transparent text-[13px] outline-none placeholder:text-muted" placeholder="Search" aria-label="Search transcripts" value={query} onChange={(event) => setQuery(event.target.value)} />
                    </label>
                  </div>
                  <div className="px-2 pb-2">
                    {(list.data ?? []).map((item) => <TranscriptRow key={item.id} item={item} live={state.sessionId === item.id} onOpen={() => open(item.id)} />)}
                    {!list.data?.length && <div className="px-2 py-8 text-center text-[13px] text-muted">{list.isPending && bridge ? "" : query ? "Nothing found" : "No transcripts yet"}</div>}
                  </div>
                </>
              )}
          </section>
        </div>

        <section className="rounded-[14px] border border-line bg-panel p-4 shadow-panel" aria-label="Transcription options">
          <h2 className="mb-2 text-[15px] font-semibold">Options</h2>
          <OptionRow icon={<Sparkles size={15} />} label="Start when someone speaks"><Switch label="Start when someone speaks" checked={options.auto} onChange={(auto) => update({ transcription: { auto } })} /></OptionRow>
          <OptionRow icon={<PanelRight size={15} />} label="Show the words on screen"><Switch label="Show the words on screen" checked={options.overlay} onChange={(overlay) => update({ transcription: { overlay } })} /></OptionRow>
          <div className="mt-2 border-t border-line pt-3">
            <div className="mb-1.5 flex items-center gap-2 text-[13px]"><Mic size={15} className="text-muted" /> Listen to</div>
            <div className="flex rounded-[9px] border border-line bg-surface p-0.5" role="group" aria-label="Listen to">
              {([["mic", "Microphone"], ["system", "Computer"], ["both", "Both"]] as const).map(([value, text]) => (
                <button key={value} className={`focus-ring flex-1 rounded-[7px] px-2 py-1 text-[12px] transition ${options.source === value ? "bg-accent font-semibold text-surface" : "text-muted hover:text-ink"}`} aria-pressed={options.source === value} onClick={() => update({ transcription: { source: value } })}>{text}</button>
              ))}
            </div>
          </div>
          <div className="mt-3">
            <div className="mb-1.5 flex items-center gap-2 text-[13px]"><Languages size={15} className="text-muted" /> Language</div>
            <select className="input w-full py-1 text-[13px]" aria-label="Language" value={options.language} onChange={(event) => update({ transcription: { language: event.target.value } })}>
              {LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </div>
        </section>
      </div>
    </div>
  );
}

function ActionCard({ icon, title, detail, hotkey, taken, disabled, active, problem, onClick }: { icon: React.ReactNode; title: string; detail: string; hotkey?: string; taken?: boolean; disabled: boolean; active?: boolean; problem?: boolean; onClick: () => void }) {
  return (
    <button className={`focus-ring group flex items-center gap-3.5 rounded-[14px] border bg-panel p-4 text-left shadow-panel transition hover:border-accent/60 disabled:opacity-50 ${active ? "border-red-500/50" : "border-line"}`} disabled={disabled} aria-pressed={active} onClick={onClick}>
      <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition ${active ? "bg-red-500 text-white" : "bg-accent/10 text-accent group-hover:bg-accent group-hover:text-surface"}`}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{title}</span>
        <span className={`block truncate text-[12px] ${problem ? "text-urgent" : "text-muted"}`} title={detail}>{detail}</span>
      </span>
      <HotkeyKeys hotkey={hotkey} taken={taken} />
    </button>
  );
}

function OptionRow({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 py-1.5 text-[13px]">
      <span className="text-muted">{icon}</span>
      <span className="flex-1">{label}</span>
      {children}
    </div>
  );
}

function SourceIcon({ source }: { source: Transcript["source"] }) {
  if (source === "file") return <FileAudio size={15} />;
  if (source === "system") return <MonitorSpeaker size={15} />;
  return <Mic size={15} />;
}

function length(item: Transcript) {
  const end = item.endedAtUtc ? Date.parse(item.endedAtUtc) : Date.parse(item.updatedAtUtc);
  return Math.max(0, end - Date.parse(item.startedAtUtc));
}

function LiveBadge() {
  return <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-1.5 py-px text-[11px] font-semibold text-red-400"><span className="rec-dot h-1.5 w-1.5 rounded-full bg-red-500" />Live</span>;
}

/** Deleting takes two clicks: the first one asks, and the question goes away on its own. */
function DeleteButton({ onDelete, quiet }: { onDelete: () => void; quiet?: boolean }) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const timer = window.setTimeout(() => setAsking(false), 3000);
    return () => window.clearTimeout(timer);
  }, [asking]);
  if (asking) {
    return <button className="focus-ring anim-fade inline-flex h-8 shrink-0 items-center rounded-[8px] bg-urgent px-2.5 text-[12px] font-semibold text-white hover:opacity-90" autoFocus onBlur={() => setAsking(false)} onKeyDown={(event) => { if (event.key === "Escape") { setAsking(false); event.stopPropagation(); } }} onClick={onDelete}>Delete?</button>;
  }
  return <button className={`focus-ring inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-muted transition hover:bg-urgent/10 hover:text-urgent ${quiet ? "opacity-0 focus:opacity-100 group-hover:opacity-100" : ""}`} aria-label="Delete" title="Delete" onClick={() => setAsking(true)}><Trash2 size={15} /></button>;
}

function TranscriptRow({ item, live, onOpen }: { item: Transcript; live: boolean; onOpen: () => void }) {
  const bridge = window.tt?.transcriber;
  return (
    <div className="group flex items-center gap-2.5 rounded-[10px] px-2 py-1.5 transition-colors hover:bg-surface/70 focus-within:bg-surface/70">
      <button className="focus-ring flex min-w-0 flex-1 items-center gap-2.5 rounded-[8px] text-left" onClick={onOpen}>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface text-muted"><SourceIcon source={item.source} /></span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-[14px]">{transcriptTitle(item)}</span>
            {live && <LiveBadge />}
          </span>
          <span className="block truncate text-[12px] text-muted">
            <span className="tabular-nums">{format(Date.parse(item.startedAtUtc), "MMM d, yyyy · h:mm a")}{item.source !== "file" && ` · ${formatElapsed(length(item))}`}</span>
            {item.title && item.preview ? ` · ${item.preview}` : ""}
          </span>
        </span>
      </button>
      <DeleteButton quiet onDelete={() => void bridge?.remove(item.id).then((ok) => { if (!ok) toast("Couldn't delete that transcript", "error"); })} />
    </div>
  );
}

function TranscriptView({ id, live, find: startFind, onBack }: { id: string; live: boolean; find: string; onBack: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const bridge = window.tt?.transcriber;
  const detail = useQuery({ queryKey: ["transcripts", "one", id], queryFn: () => bridge?.get(id) ?? Promise.resolve(null), enabled: Boolean(bridge) });
  const item = detail.data;
  const [title, setTitle] = useState("");
  const [find, setFind] = useState(startFind);
  const [hit, setHit] = useState(0);
  const [behind, setBehind] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const following = useRef(true);
  const count = item?.segments?.length ?? 0;
  const paragraphs = useMemo(() => transcriptParagraphs(item?.segments ?? []), [item?.segments]);
  const words = useMemo(() => (item ? wordCount(item) : 0), [item]);
  // Every place the searched text occurs, paragraph by paragraph, numbered through the whole transcript.
  const hits = useMemo(() => {
    let total = 0;
    const byParagraph = paragraphs.map((paragraph) => {
      const starts = findHits(paragraph.text, find);
      const first = total;
      total += starts.length;
      return { starts, first };
    });
    return { byParagraph, total };
  }, [paragraphs, find]);
  const current = hits.total ? Math.min(hit, hits.total - 1) : 0;

  useEffect(() => setTitle(item?.title ?? ""), [item?.title]);
  useEffect(() => setHit(0), [find]);
  // While it is being written, the newest words stay in view, unless the reader scrolled up to read.
  useEffect(() => {
    const box = scrollRef.current;
    if (!live || !box) return;
    if (following.current) box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
    else setBehind(true);
  }, [live, count]);
  useEffect(() => {
    if (!hits.total) return;
    scrollRef.current?.querySelector(`[data-hit="${current}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [current, hits.total, find]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        findRef.current?.focus();
        findRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (detail.isPending) return <div className="h-40" />;
  if (!item) {
    return (
      <div className="px-4 py-8 text-center text-[13px] text-muted">
        <div className="mb-3">That transcript is gone</div>
        <button className="focus-ring rounded-[9px] border border-line px-3 py-1.5 text-[12px] text-ink hover:bg-surface" onClick={onBack}>All transcripts</button>
      </div>
    );
  }

  async function rename() {
    const next = title.trim();
    if (!item || next === item.title) return;
    await bridge?.rename(id, next);
    void qc.invalidateQueries({ queryKey: ["transcripts"] });
  }

  const copyText = (text: string) => navigator.clipboard.writeText(text).then(() => toast("Copied", "ok")).catch(() => toast("Couldn't copy", "error"));

  async function saveAsNote() {
    if (!item) return;
    const note = await window.tt?.notes?.create({ content: transcriptHtml(item) }).catch(() => null);
    if (!note) return toast("Couldn't make a note", "error");
    navigate(`/notes?id=${encodeURIComponent(note.id)}`);
  }

  async function exportText() {
    const result = await bridge?.exportText(id);
    if (result?.status === "saved") toast("Saved", "ok");
    else if (result?.status === "error") toast(result.message, "error");
  }

  async function remove() {
    if (await bridge?.remove(id)) onBack();
    else toast("Couldn't delete that transcript", "error");
  }

  function onScroll() {
    const box = scrollRef.current;
    if (!box) return;
    following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
    if (following.current) setBehind(false);
  }

  function toLatest() {
    const box = scrollRef.current;
    following.current = true;
    setBehind(false);
    box?.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
  }

  const step = (by: number) => { if (hits.total) setHit((current + by + hits.total) % hits.total); };

  return (
    <div className="anim-fade">
      <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-2.5">
        <ViewButton label="All transcripts" onClick={onBack}><ArrowLeft size={16} /></ViewButton>
        <input
          className="min-w-0 flex-1 rounded-[7px] border border-transparent bg-transparent px-1.5 py-0.5 text-[15px] font-semibold outline-none transition placeholder:font-normal placeholder:text-muted hover:border-line focus:border-accent"
          value={title}
          maxLength={200}
          placeholder={transcriptTitle({ ...item, title: "" })}
          aria-label="Title"
          onChange={(event) => setTitle(event.target.value)}
          onBlur={() => void rename()}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") { setTitle(item.title); event.stopPropagation(); }
          }}
        />
        {live && <LiveBadge />}
        <ViewButton label="Copy all" disabled={!count} onClick={() => void copyText(transcriptText(item))}><Copy size={15} /></ViewButton>
        <ViewButton label="Save as a note" disabled={!count || !window.tt?.notes} onClick={() => void saveAsNote()}><StickyNote size={15} /></ViewButton>
        <ViewButton label="Save as a text file" disabled={!count} onClick={() => void exportText()}><Download size={15} /></ViewButton>
        <DeleteButton onDelete={() => void remove()} />
      </div>
      <div className="flex items-center gap-1.5 pb-2 pl-[52px] pr-3 text-[12px] text-muted">
        <SourceIcon source={item.source} />
        <span className="min-w-0 flex-1 truncate tabular-nums">
          {format(Date.parse(item.startedAtUtc), "EEE, MMM d, yyyy · h:mm a")}
          {item.source !== "file" && ` · ${formatElapsed(length(item))}`}
          {languageName(item.language) && ` · ${languageName(item.language)}`}
          {words > 0 && ` · ${words.toLocaleString()} ${words === 1 ? "word" : "words"}`}
        </span>
        {count > 0 && (
          <label className="flex w-[220px] shrink-0 items-center gap-1.5 rounded-[9px] border border-line bg-surface px-2 py-0.5 focus-within:border-accent">
            <Search size={13} className="shrink-0" />
            <input
              ref={findRef}
              className="w-full min-w-0 bg-transparent text-[12px] text-ink outline-none placeholder:text-muted"
              placeholder="Find"
              aria-label="Find in this transcript"
              value={find}
              onChange={(event) => setFind(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") step(event.shiftKey ? -1 : 1);
                if (event.key === "Escape" && find) { setFind(""); event.stopPropagation(); }
              }}
            />
            {find.trim() && <span className="shrink-0 tabular-nums" aria-live="polite">{hits.total ? `${current + 1}/${hits.total}` : "0"}</span>}
            {hits.total > 1 && (
              <>
                <button className="focus-ring shrink-0 rounded-[5px] hover:text-ink" aria-label="Previous" title="Previous" onClick={() => step(-1)}><ChevronUp size={14} /></button>
                <button className="focus-ring shrink-0 rounded-[5px] hover:text-ink" aria-label="Next" title="Next" onClick={() => step(1)}><ChevronDown size={14} /></button>
              </>
            )}
          </label>
        )}
      </div>
      <div className="relative border-t border-line">
        <div ref={scrollRef} className="max-h-[calc(100vh-330px)] min-h-[160px] overflow-auto px-3 py-3" onScroll={onScroll}>
          {paragraphs.map((paragraph, index) => (
            <div key={paragraph.id} className="group/line flex gap-3 rounded-[8px] px-1.5 py-1.5 hover:bg-surface/70">
              <span className="w-[46px] shrink-0 pt-[3px] text-right text-[12px] tabular-nums text-muted">{formatElapsed(paragraph.offsetMs)}</span>
              <p className="min-w-0 max-w-[72ch] flex-1 select-text text-[14px] leading-[1.6]"><Marked text={paragraph.text} starts={hits.byParagraph[index]?.starts ?? []} size={find.trim().length} first={hits.byParagraph[index]?.first ?? 0} current={current} /></p>
              <button className="focus-ring ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-muted opacity-0 transition hover:bg-panel hover:text-ink focus:opacity-100 group-hover/line:opacity-100" aria-label="Copy this part" title="Copy this part" onClick={() => void copyText(paragraph.text)}><Copy size={13} /></button>
            </div>
          ))}
          {!paragraphs.length && !live && <div className="py-10 text-center text-[13px] text-muted">Nothing was said</div>}
          {live && (
            <div className="flex items-center gap-3 px-1.5 py-1.5 text-[13px] text-muted">
              <span className="flex w-[46px] shrink-0 justify-end"><span className="rec-dot h-2 w-2 rounded-full bg-red-500" /></span>
              Listening…
            </div>
          )}
        </div>
        {behind && live && (
          <button className="focus-ring anim-rise absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-accent px-3 py-1 text-[12px] font-semibold text-surface shadow-panel hover:opacity-90" onClick={toLatest}><ArrowDown size={13} /> Latest</button>
        )}
      </div>
    </div>
  );
}

/** A paragraph with the searched text marked; the hit the reader is on stands out. */
function Marked({ text, starts, size, first, current }: { text: string; starts: number[]; size: number; first: number; current: number }) {
  if (!starts.length || !size) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let from = 0;
  starts.forEach((start, index) => {
    if (start > from) parts.push(text.slice(from, start));
    const on = first + index === current;
    parts.push(<mark key={start} data-hit={first + index} className={`rounded-[3px] px-px ${on ? "bg-accent text-surface" : "bg-accent/25 text-ink"}`}>{text.slice(start, start + size)}</mark>);
    from = start + size;
  });
  if (from < text.length) parts.push(text.slice(from));
  return <>{parts}</>;
}

function ViewButton({ label, danger, disabled, onClick, children }: { label: string; danger?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button className={`focus-ring inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-muted transition disabled:opacity-40 ${danger ? "hover:bg-urgent/10 hover:text-urgent" : "hover:bg-surface hover:text-ink"}`} aria-label={label} title={label} disabled={disabled} onClick={onClick}>{children}</button>;
}
