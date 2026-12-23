import * as Popover from "@radix-ui/react-popover";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Circle, Clapperboard, Droplet, FolderOpen, Pause, Play, Redo2, RotateCw, Scissors, Square, SquareDashed, Sticker as StickerIcon, Trash2, Type, Undo2, Upload, VolumeX, X, ZoomIn, ZoomOut } from "lucide-react";
import { format } from "date-fns";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { VideoFile } from "@shared/contracts";
import { fileUrl } from "@/lib/files";
import { blockReader, openMp4, type Mp4File, type ReadAt } from "@/lib/mp4Reader";
import { formatBytes } from "@/lib/recorderEngine";
import { messageOf, toast } from "@/lib/toast";
import {
  EMPTY_EDIT, STICKER_COLORS, STICKER_EMOJI, addSection, commit, cutSpans, editedDuration, fitSpan, formatTime, isEdited, keptSpans, makeSticker, muteSpans, parseEdit,
  redo, removeSection, removeSticker, spanAt, startHistory, stickersAt, undo, updateSticker, type Edit, type History, type Span, type Sticker, type StickerKind
} from "@/lib/veditor";
import { drawSticker, textWidth } from "@/lib/veditorDraw";
import { editProblem, exportVideo, loudness } from "@/lib/veditorExport";
import { HubTabs, PageHeader } from "@/components/PageHeader";
import { DesktopOnlyNotice } from "@/components/ui";
import { MAX_ZOOM, VEditorTimeline, followPointer, type Peaks, type Picked } from "@/components/VEditorTimeline";

type Opened = { file: VideoFile; media: Mp4File; read: ReadAt; src: string };
const PEAKS_PER_SECOND = 50;
const draftKey = (file: VideoFile) => `veditor:${file.path}:${file.size}:${Math.round(file.modifiedAtMs)}`;
/** A pen that only measures words. */
let measurePen: CanvasRenderingContext2D | null = null;
const measure = () => (measurePen ??= document.createElement("canvas").getContext("2d"));

/**
 * VEditor: fix a recording instead of making it again. Choose a part of the
 * video and cut it out or silence it, or put a sticker on the picture for a
 * while; then save the result as a new video. The original is never changed.
 */
export function VEditorPage() {
  const bridge = window.tt?.veditor;
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const wanted = params.get("file") ?? "";
  const [opened, setOpened] = useState<Opened | null>(null);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<History>(startHistory());
  // What is being dragged right now; it becomes part of the edit when the drag ends.
  const [live, setLiveState] = useState<Edit | null>(null);
  // The end of a drag reads this: the handlers of a drag are the ones from when it began.
  const liveRef = useRef<Edit | null>(null);
  const setLive = useCallback((next: Edit | null) => { liveRef.current = next; setLiveState(next); }, []);
  const edit = live ?? history.now;
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selection, setSelection] = useState<Span | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [zoom, setZoom] = useState(1);
  const [peaks, setPeaks] = useState<Peaks | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  const [saved, setSaved] = useState<VideoFile | null>(null);
  const [dropping, setDropping] = useState(false);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const videoRef = useRef<HTMLVideoElement>(null);
  const paintRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const stop = useRef<AbortController | null>(null);

  const duration = opened?.media.duration ?? 0;
  const picture = opened?.media.video;
  const aspect = picture ? picture.width / Math.max(1, picture.height) : 16 / 9;
  const cuts = useMemo(() => cutSpans(edit), [edit]);
  const mutes = useMemo(() => muteSpans(edit), [edit]);
  const length = useMemo(() => editedDuration(duration, cuts), [duration, cuts]);
  const busy = saving !== null;
  // What the loop that follows the player reads; it must not restart on every change.
  const now = useRef({ edit, cuts, mutes, duration });
  now.current = { edit, cuts, mutes, duration };

  const open = useCallback((file: string) => navigate(`/veditor?file=${encodeURIComponent(file)}`, { replace: true }), [navigate]);

  // The video named in the address is the one that is open.
  useEffect(() => {
    if (!bridge) return;
    if (!wanted) {
      setOpened(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setSaved(null);
    void (async () => {
      try {
        const file = await bridge.open(wanted);
        if (!file) throw new Error("That video can't be found");
        const read = blockReader(async (offset, size) => {
          const data = await bridge.read(file.path, offset, size);
          if (!data) throw new Error("Couldn't read the video");
          return data;
        }, file.size);
        const media = await openMp4(read, file.size);
        const problem = await editProblem(media);
        if (problem) throw new Error(problem);
        if (!alive) return;
        let draft: unknown = null;
        try { draft = JSON.parse(localStorage.getItem(draftKey(file)) ?? "null"); } catch { /* no draft */ }
        setHistory(startHistory(parseEdit(draft, media.duration)));
        setLive(null);
        setSelection(null);
        setPicked(null);
        setTime(0);
        setZoom(1);
        setPeaks(null);
        setOpened({ file, media, read, src: fileUrl(file.path) });
      } catch (failure) {
        if (!alive) return;
        toast(messageOf(failure), "error");
        setOpened(null);
        navigate("/veditor", { replace: true });
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [bridge, wanted, navigate]);

  useEffect(() => {
    const file = opened?.file.path;
    if (!file) return;
    return () => { void window.tt?.veditor?.close(file); };
  }, [opened?.file.path]);

  // The picture of the sound, worked out in the background.
  useEffect(() => {
    if (!opened?.media.audio) return;
    const control = new AbortController();
    let version = 0;
    void loudness(opened.media, opened.read, PEAKS_PER_SECOND, control.signal, (data, filled) => setPeaks({ data, filled, perSecond: PEAKS_PER_SECOND, version: ++version })).catch(() => undefined);
    return () => control.abort();
  }, [opened]);

  // The edit is kept, so leaving the page or closing the app loses nothing.
  useEffect(() => {
    if (!opened) return;
    const key = draftKey(opened.file);
    try {
      if (isEdited(history.now)) localStorage.setItem(key, JSON.stringify(history.now));
      else localStorage.removeItem(key);
    } catch { /* storage is full: the edit just is not kept */ }
  }, [history.now, opened]);

  // A save that is running ends with the page.
  useEffect(() => () => stop.current?.abort(), []);

  // The room the picture gets.
  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const fit = () => {
      const room = { width: element.clientWidth, height: element.clientHeight };
      const width = Math.min(room.width, room.height * aspect);
      setBox({ width: Math.floor(width), height: Math.floor(width / aspect) });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [aspect, opened]);

  // Follows the player: jumps over what is cut out, silences what is silenced, draws the stickers.
  useEffect(() => {
    if (!opened) return;
    let frame = 0;
    let shown = -1;
    let blank = false;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      const video = videoRef.current;
      if (!video) return;
      const state = now.current;
      let at = video.currentTime;
      if (!video.paused) {
        const cut = spanAt(state.cuts, at);
        if (cut) {
          if (cut.end >= state.duration - 0.04) video.pause();
          else {
            video.currentTime = cut.end;
            at = cut.end;
          }
        }
      }
      const quiet = Boolean(spanAt(state.mutes, at));
      if (video.muted !== quiet) video.muted = quiet;
      if (Math.abs(at - shown) > 0.004) {
        shown = at;
        setTime(at);
      }
      const canvas = paintRef.current;
      const pen = canvas?.getContext("2d");
      if (!canvas || !pen) return;
      const over = stickersAt(state.edit, at);
      if (!over.length && blank) return;
      pen.clearRect(0, 0, canvas.width, canvas.height);
      blank = !over.length;
      for (const sticker of over) drawSticker(pen, sticker, canvas.width, canvas.height, video.readyState >= 2 ? video : null);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [opened]);

  const seek = useCallback((to: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.min(Math.max(0, to), Math.max(0, now.current.duration - 0.001));
  }, []);

  function togglePlay() {
    const video = videoRef.current;
    if (!video || busy) return;
    if (!video.paused) return video.pause();
    // At the end, or inside the last cut: start over from the first part that stays.
    const kept = keptSpans(duration, cuts);
    const last = kept[kept.length - 1];
    if (!last) return;
    if (video.currentTime >= last.end - 0.05) video.currentTime = kept[0].start;
    void video.play().catch(() => undefined);
  }

  /** Choosing a part of the video: what was picked before lets go, so Delete means the part. */
  const choose = (next: Span | null) => {
    setSelection(next);
    if (next) setPicked(null);
  };
  const markStart = () => choose(fitSpan({ start: time, end: selection && selection.end > time ? selection.end : duration }, duration));
  const markEnd = () => choose(fitSpan({ start: selection && selection.start < time ? selection.start : 0, end: time }, duration));

  const change = (next: Edit) => { setLive(null); setHistory((current) => commit(current, next)); };
  const commitLive = () => { const next = liveRef.current; if (next) change(next); };

  /** The chosen part, or a few seconds from where the player is. */
  const span = (fallback: number) => selection ?? fitSpan({ start: time, end: Math.min(duration, time + fallback) }, duration);

  function cutOut() {
    if (!selection || busy) return;
    change(addSection(history.now, "cut", selection, duration));
    seek(selection.start);
    setSelection(null);
  }

  function silence() {
    if (!selection || busy) return;
    change(addSection(history.now, "mute", selection, duration));
    setSelection(null);
  }

  function addSticker(kind: StickerKind, text = "") {
    const when = span(3);
    if (!when || busy) return;
    let sticker = makeSticker(kind, when, text, kind === "cover" ? "#111827" : STICKER_COLORS[0]);
    sticker = sized(sticker);
    change({ ...history.now, stickers: [...history.now.stickers, sticker] });
    setPicked({ type: "sticker", id: sticker.id });
    if (time < when.start || time >= when.end) seek(when.start);
  }

  /** Words and emoji keep their shape whatever the shape of the picture. */
  function sized(sticker: Sticker): Sticker {
    const pen = measure();
    const height = 1080;
    const width = height * aspect;
    if (sticker.kind === "text" && pen) return { ...sticker, w: textWidth(pen, sticker, width, height) };
    if (sticker.kind === "emoji") return { ...sticker, w: (sticker.h * height) / width };
    return sticker;
  }

  function removePicked() {
    if (!picked || busy) return false;
    change(picked.type === "sticker" ? removeSticker(history.now, picked.id) : removeSection(history.now, picked.id));
    setPicked(null);
    return true;
  }

  const chosenSticker = picked?.type === "sticker" ? edit.stickers.find((sticker) => sticker.id === picked.id) ?? null : null;
  const patchSticker = (patch: Partial<Sticker>) => {
    if (!chosenSticker) return;
    const next = updateSticker(history.now, chosenSticker.id, patch, duration);
    change({ ...next, stickers: next.stickers.map((sticker) => (sticker.id === chosenSticker.id ? sized(sticker) : sticker)) });
  };

  async function save() {
    if (!opened || !bridge || busy) return;
    videoRef.current?.pause();
    const problem = await bridge.begin(opened.file.path);
    if (problem) return toast(problem, "error");
    const control = new AbortController();
    stop.current = control;
    setSaving(0);
    setSaved(null);
    try {
      await exportVideo({ file: opened.media, read: opened.read, edit: history.now, sink: (data, position) => bridge.chunk(data, position), signal: control.signal, onProgress: setSaving });
      const result = await bridge.finish();
      if (typeof result === "string") toast(result, "error");
      else setSaved(result);
    } catch (failure) {
      await bridge.cancel();
      if (!control.signal.aborted) toast(messageOf(failure), "error");
    } finally {
      stop.current = null;
      setSaving(null);
    }
  }

  // Keys, as in other video editors.
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event) => {
    if (!opened || busy) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
    const key = event.key.toLowerCase();
    const done = () => { event.preventDefault(); event.stopPropagation(); };
    if (event.ctrlKey || event.metaKey) {
      if (key === "z") { done(); setLive(null); setHistory((current) => (event.shiftKey ? redo(current) : undo(current))); }
      else if (key === "y") { done(); setLive(null); setHistory(redo); }
      else if (key === "s") { done(); if (isEdited(history.now)) void save(); }
      return;
    }
    if (event.altKey) return;
    if (key === " ") { done(); togglePlay(); }
    else if (key === "i") { done(); markStart(); }
    else if (key === "o") { done(); markEnd(); }
    else if (key === "delete" || key === "backspace") { done(); if (!removePicked()) cutOut(); }
    else if (key === "m") { done(); silence(); }
    else if (key === "escape") { if (selection || picked) { done(); setSelection(null); setPicked(null); } }
    else if (key === "arrowleft" || key === "arrowright") { done(); seek(time + (key === "arrowleft" ? -1 : 1) * (event.shiftKey ? 1 : 1 / 30)); }
    else if (key === "home") { done(); seek(0); }
    else if (key === "end") { done(); seek(duration); }
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  function drop(event: React.DragEvent) {
    event.preventDefault();
    setDropping(false);
    const file = event.dataTransfer.files[0];
    const place = file && bridge ? bridge.pathOf(file) : "";
    if (place) open(place);
  }

  const dropProps = {
    onDragOver: (event: React.DragEvent) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDropping(true); } },
    onDragLeave: () => setDropping(false),
    onDrop: drop
  };

  if (!opened) {
    return (
      <div className="h-full overflow-auto p-5" {...dropProps}>
        <PageHeader title="VEditor" />
        {!bridge && <DesktopOnlyNotice />}
        <Start loading={loading} dropping={dropping} onChoose={() => void bridge?.choose().then((file) => { if (file) open(file.path); })} onOpen={open} />
      </div>
    );
  }

  const inCut = Boolean(spanAt(cuts, time));
  const onStage = stickersAt(edit, time);

  return (
    <div className="flex h-full flex-col gap-3 p-5" {...dropProps}>
      <div className="flex min-h-10 items-center gap-3">
        <HubTabs />
        <span className="min-w-0 flex-1 truncate text-[13px] text-muted" title={opened.file.path}>{opened.file.name}</span>
        {saved && saving === null && (
          <span className="anim-fade flex items-center gap-1.5 rounded-[10px] border border-line px-2.5 py-1 text-[12px]">
            <span className="max-w-[220px] truncate" title={saved.name}><span className="font-semibold">Saved</span> · {formatBytes(saved.size)}</span>
            <button className="focus-ring rounded-[7px] px-2 py-0.5 font-semibold text-accent hover:bg-surface" onClick={() => open(saved.path)}>Open</button>
            <IconButton label="Show in folder" onClick={() => void bridge?.reveal(saved.path)}><FolderOpen size={15} /></IconButton>
            <IconButton label="Close" onClick={() => setSaved(null)}><X size={15} /></IconButton>
          </span>
        )}
        <IconButton label="Undo" keys="Ctrl+Z" disabled={!history.past.length || busy} onClick={() => { setLive(null); setHistory(undo); }}><Undo2 size={16} /></IconButton>
        <IconButton label="Redo" keys="Ctrl+Y" disabled={!history.future.length || busy} onClick={() => { setLive(null); setHistory(redo); }}><Redo2 size={16} /></IconButton>
        <button className="focus-ring inline-flex h-9 items-center gap-2 rounded-[10px] border border-line px-3 text-[13px] hover:bg-surface disabled:opacity-50" disabled={busy} onClick={() => void bridge?.choose().then((file) => { if (file) open(file.path); })}><FolderOpen size={15} /> Open</button>
        <button className="focus-ring inline-flex h-9 items-center gap-2 rounded-[10px] bg-accent px-3.5 text-[13px] font-semibold text-surface hover:opacity-90 disabled:opacity-50" disabled={busy || !isEdited(history.now) || length < 0.05} title="Save as a new video (Ctrl+S)" onClick={() => void save()}><Upload size={15} /> Save video</button>
      </div>

      {/* The picture. */}
      <div ref={stageRef} className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[14px] bg-black ${dropping ? "outline outline-2 outline-accent" : ""}`} onPointerDown={() => setPicked((current) => (current?.type === "sticker" ? null : current))}>
        <div className="relative" style={{ width: box.width, height: box.height }}>
          <video
            ref={videoRef}
            className="absolute inset-0 h-full w-full"
            src={opened.src}
            preload="auto"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onError={() => toast("Couldn't play this video", "error")}
            onClick={togglePlay}
          />
          <canvas ref={paintRef} className="pointer-events-none absolute inset-0 h-full w-full" width={Math.max(2, Math.round(box.width * window.devicePixelRatio))} height={Math.max(2, Math.round(box.height * window.devicePixelRatio))} />
          {!busy && onStage.map((sticker) => (
            <StickerHandle
              key={sticker.id}
              sticker={sticker}
              box={box}
              chosen={chosenSticker?.id === sticker.id}
              onPick={() => setPicked({ type: "sticker", id: sticker.id })}
              onLive={(patch) => {
                const next = updateSticker(history.now, sticker.id, patch, duration);
                setLive({ ...next, stickers: next.stickers.map((item) => (item.id === sticker.id ? sized(item) : item)) });
              }}
              onCommit={commitLive}
            />
          ))}
          {inCut && !playing && <span className="pointer-events-none absolute left-3 top-3 flex items-center gap-1.5 rounded-full bg-red-600/90 px-2.5 py-1 text-[12px] font-semibold text-white"><Scissors size={13} /> Cut out</span>}
        </div>
        {chosenSticker && !busy && (
          <div className="anim-rise absolute bottom-3 left-1/2 z-[5] flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/15 bg-[#11131e]/95 px-3 py-1.5 text-white shadow-[0_8px_28px_rgba(0,0,0,.45)]" onPointerDown={(event) => event.stopPropagation()}>
            {chosenSticker.kind === "text" && <input className="h-7 w-[200px] rounded-[8px] border border-white/20 bg-white/10 px-2 text-[13px] text-white outline-none focus:border-accent" aria-label="Text" value={chosenSticker.text} maxLength={80} autoFocus onFocus={(event) => event.currentTarget.select()} onKeyDown={(event) => { if (event.key === "Enter" || event.key === "Escape") { event.stopPropagation(); event.currentTarget.blur(); } }} onChange={(event) => patchSticker({ text: event.target.value })} />}
            {chosenSticker.kind !== "blur" && chosenSticker.kind !== "emoji" && (
              <span className="flex items-center gap-1.5" role="group" aria-label="Colour">
                {STICKER_COLORS.map((color) => <button key={color} className={`h-5 w-5 rounded-full border ${chosenSticker.color === color ? "border-white ring-2 ring-accent" : "border-white/30"}`} style={{ background: color }} aria-label={color} aria-pressed={chosenSticker.color === color} onClick={() => patchSticker({ color })} />)}
              </span>
            )}
            <span className="text-[12px] tabular-nums text-white/60">{formatTime(chosenSticker.start)} – {formatTime(chosenSticker.end)}</span>
            <button className="flex h-7 w-7 items-center justify-center rounded-full text-white/85 hover:bg-white/15" aria-label="Remove sticker" title="Remove sticker (Del)" onClick={() => void removePicked()}><Trash2 size={15} /></button>
          </div>
        )}
        {busy && (
          <div className="anim-fade absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/70 text-white">
            <div className="text-[15px] font-semibold tabular-nums">Saving… {Math.round((saving ?? 0) * 100)}%</div>
            <div className="h-1.5 w-[280px] overflow-hidden rounded-full bg-white/20" role="progressbar" aria-valuenow={Math.round((saving ?? 0) * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-accent transition-[width] duration-150" style={{ width: `${(saving ?? 0) * 100}%` }} />
            </div>
            <button className="focus-ring rounded-[9px] border border-white/30 px-3 py-1 text-[12px] hover:bg-white/10" onClick={() => stop.current?.abort()}>Cancel</button>
          </div>
        )}
      </div>

      {/* What can be done. */}
      <div className="flex min-h-9 flex-wrap items-center gap-1.5">
        <button className="focus-ring flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-surface hover:opacity-90 disabled:opacity-50" aria-label={playing ? "Pause" : "Play"} title={`${playing ? "Pause" : "Play"} (Space)`} disabled={busy} onClick={togglePlay}>{playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}</button>
        <span className="min-w-[124px] px-1.5 text-[13px] tabular-nums"><span className="font-semibold">{formatTime(time)}</span> <span className="text-muted">/ {formatTime(duration)}</span></span>

        <Divider />
        <ToolButton label="Start of part" keys="I" disabled={busy} onClick={markStart}><span className="text-[13px] font-bold">[</span></ToolButton>
        <ToolButton label="End of part" keys="O" disabled={busy} onClick={markEnd}><span className="text-[13px] font-bold">]</span></ToolButton>
        {selection && <span className="anim-fade rounded-[8px] bg-accent/15 px-2 py-1 text-[12px] tabular-nums text-accent">{formatTime(selection.start)} – {formatTime(selection.end)}</span>}
        <ToolButton label="Cut out" keys="Del" text disabled={!selection || busy} onClick={cutOut}><Scissors size={15} /></ToolButton>
        <ToolButton label="Silence" keys="M" text disabled={!selection || busy || !opened.media.audio} onClick={silence}><VolumeX size={15} /></ToolButton>
        <StickerMenu disabled={busy} onAdd={addSticker} />

        {picked?.type === "section" && (
          <>
            <Divider />
            <ToolButton label="Put back" keys="Del" text onClick={() => void removePicked()}><Undo2 size={15} /></ToolButton>
          </>
        )}

        <span className="ml-auto text-[12px] tabular-nums text-muted">{cuts.length ? `New length ${formatTime(length)}` : ""}</span>
        <IconButton label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom((value) => Math.max(1, value / 1.5))}><ZoomOut size={15} /></IconButton>
        <input className="w-24 accent-[hsl(var(--accent))]" type="range" aria-label="Zoom" min={0} max={1} step={0.01} value={Math.log(zoom) / Math.log(MAX_ZOOM)} onChange={(event) => setZoom(Math.pow(MAX_ZOOM, Number(event.target.value)))} />
        <IconButton label="Zoom in" disabled={zoom >= MAX_ZOOM} onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value * 1.5))}><ZoomIn size={15} /></IconButton>
      </div>

      <VEditorTimeline
        src={opened.src}
        duration={duration}
        aspect={aspect}
        time={time}
        playing={playing}
        edit={edit}
        selection={selection}
        picked={picked}
        peaks={peaks}
        zoom={zoom}
        disabled={busy}
        onZoom={setZoom}
        onSeek={seek}
        onSelection={(next) => choose(next && next.end - next.start >= 0.02 ? next : null)}
        onPick={setPicked}
        onLive={setLive}
        onCommit={commitLive}
      />
    </div>
  );
}

/** Nothing is open yet: open a video, or pick one of the recordings. */
function Start({ loading, dropping, onChoose, onOpen }: { loading: boolean; dropping: boolean; onChoose: () => void; onOpen: (file: string) => void }) {
  const recorder = window.tt?.recorder;
  const files = useQuery({ queryKey: ["recordings"], queryFn: () => recorder?.files() ?? Promise.resolve([]), enabled: Boolean(recorder) });
  const videos = (files.data ?? []).filter((file) => file.kind === "video" && /\.(mp4|m4v|mov)$/i.test(file.name)).slice(0, 12);
  return (
    <div className="max-w-[760px] space-y-4">
      <button className={`focus-ring flex w-full flex-col items-center gap-3 rounded-[14px] border-2 border-dashed bg-panel px-6 py-10 transition ${dropping ? "border-accent bg-accent/10" : "border-line hover:border-accent/60"}`} disabled={loading} onClick={onChoose}>
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-accent/15 text-accent">{loading ? <span className="h-5 w-5 rounded-full border-2 border-accent border-t-transparent anim-spin" /> : <Clapperboard size={26} />}</span>
        <span className="text-[15px] font-semibold">{loading ? "Opening…" : "Open a video"}</span>
      </button>
      {videos.length > 0 && (
        <section className="rounded-[14px] border border-line bg-panel shadow-panel">
          <h2 className="px-4 pb-1 pt-3.5 text-[15px] font-semibold">Recordings</h2>
          <div className="px-2 pb-2">
            {videos.map((file) => (
              <button key={file.path} className="focus-ring flex w-full items-center gap-3 rounded-[10px] px-2 py-1.5 text-left hover:bg-surface/70" disabled={loading} onClick={() => onOpen(file.path)}>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface text-muted"><Scissors size={15} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px]">{file.name}</span>
                  <span className="block text-[12px] tabular-nums text-muted">{format(file.modifiedAtMs, "MMM d, yyyy · h:mm a")} · {formatBytes(file.size)}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

const STICKER_SHAPES: Array<{ kind: StickerKind; label: string; icon: React.ReactNode }> = [
  { kind: "arrow", label: "Arrow", icon: <ArrowRight size={18} /> },
  { kind: "ring", label: "Circle", icon: <Circle size={18} /> },
  { kind: "box", label: "Box", icon: <SquareDashed size={18} /> },
  { kind: "text", label: "Text", icon: <Type size={18} /> },
  { kind: "cover", label: "Cover", icon: <Square size={18} fill="currentColor" /> },
  { kind: "blur", label: "Blur", icon: <Droplet size={18} /> }
];

function StickerMenu({ disabled, onAdd }: { disabled: boolean; onAdd: (kind: StickerKind, text?: string) => void }) {
  const [open, setOpen] = useState(false);
  const add = (kind: StickerKind, text?: string) => { setOpen(false); onAdd(kind, text); };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button className="focus-ring inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-line px-2.5 text-[13px] hover:bg-surface disabled:opacity-40" disabled={disabled} title="Sticker"><StickerIcon size={15} /> Sticker</button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" side="top" sideOffset={6} className="anim-popover z-50 w-[252px] rounded-[12px] border border-line bg-panel p-2 shadow-panel">
          <div className="grid grid-cols-6 gap-1">
            {STICKER_SHAPES.map((shape) => <button key={shape.kind} className="focus-ring flex h-9 items-center justify-center rounded-[8px] text-ink hover:bg-surface" aria-label={shape.label} title={shape.label} onClick={() => add(shape.kind)}>{shape.icon}</button>)}
          </div>
          <div className="mt-1 grid grid-cols-6 gap-1 border-t border-line pt-1">
            {STICKER_EMOJI.map((emoji) => <button key={emoji} className="focus-ring flex h-9 items-center justify-center rounded-[8px] text-[19px] hover:bg-surface" aria-label={emoji} onClick={() => add("emoji", emoji)}>{emoji}</button>)}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The sticker on the picture, as something to grab: move it, size it, turn it. */
function StickerHandle({ sticker, box, chosen, onPick, onLive, onCommit }: { sticker: Sticker; box: { width: number; height: number }; chosen: boolean; onPick: () => void; onLive: (patch: Partial<Sticker>) => void; onCommit: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  /** The pointer, seen from the middle of the sticker and with the sticker's turn undone. */
  const local = (event: PointerEvent) => {
    const stage = ref.current?.parentElement?.getBoundingClientRect();
    if (!stage) return { x: 0, y: 0, dx: 0, dy: 0 };
    const dx = event.clientX - (stage.left + sticker.x * stage.width);
    const dy = event.clientY - (stage.top + sticker.y * stage.height);
    const cos = Math.cos(sticker.rotation);
    const sin = Math.sin(sticker.rotation);
    return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos, dx, dy };
  };

  function move(event: React.PointerEvent) {
    event.stopPropagation();
    onPick();
    const startX = event.clientX;
    const startY = event.clientY;
    followPointer(event, (next) => onLive({ x: sticker.x + (next.clientX - startX) / box.width, y: sticker.y + (next.clientY - startY) / box.height }), (moved) => { if (moved) onCommit(); });
  }

  function resize(event: React.PointerEvent) {
    event.stopPropagation();
    followPointer(event, (next) => {
      const at = local(next);
      const width = Math.max(12, Math.abs(at.x) * 2);
      const height = Math.max(12, Math.abs(at.y) * 2);
      if (sticker.kind === "emoji") onLive({ h: Math.max(width, height) / box.height });
      else if (sticker.kind === "text") onLive({ h: height / box.height });
      else onLive({ w: width / box.width, h: height / box.height });
    }, (moved) => { if (moved) onCommit(); });
  }

  function turn(event: React.PointerEvent) {
    event.stopPropagation();
    followPointer(event, (next) => {
      const at = local(next);
      let angle = Math.atan2(at.dy, at.dx) + Math.PI / 2;
      // Straight and diagonal directions are easy to hit.
      const snap = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
      if (Math.abs(angle - snap) < 0.07) angle = snap;
      onLive({ rotation: angle });
    }, (moved) => { if (moved) onCommit(); });
  }

  return (
    <div
      ref={ref}
      className={`absolute cursor-move ${chosen ? "outline-dashed outline-2 outline-offset-2 outline-white" : "hover:outline-dashed hover:outline-1 hover:outline-offset-2 hover:outline-white/70"}`}
      style={{ left: (sticker.x - sticker.w / 2) * box.width, top: (sticker.y - sticker.h / 2) * box.height, width: sticker.w * box.width, height: sticker.h * box.height, transform: `rotate(${sticker.rotation}rad)` }}
      onPointerDown={move}
    >
      {chosen && (
        <>
          <span className="absolute -bottom-2.5 -right-2.5 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-white bg-accent shadow" title="Size" onPointerDown={resize} />
          <span className="absolute -top-8 left-1/2 flex h-5 w-5 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border-2 border-white bg-accent text-white shadow" title="Turn" onPointerDown={turn}><RotateCw size={10} strokeWidth={3} /></span>
        </>
      )}
    </div>
  );
}

function Divider() {
  return <span className="mx-1 h-5 w-px bg-line" />;
}

function IconButton({ label, keys, disabled, onClick, children }: { label: string; keys?: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button className="focus-ring inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-muted hover:bg-surface hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent" aria-label={label} title={keys ? `${label} (${keys})` : label} disabled={disabled} onClick={onClick}>{children}</button>;
}

function ToolButton({ label, keys, text, disabled, onClick, children }: { label: string; keys?: string; text?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={`focus-ring inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-[9px] border border-line text-[13px] hover:bg-surface disabled:opacity-40 disabled:hover:bg-transparent ${text ? "px-2.5" : "w-8"}`} aria-label={label} title={keys ? `${label} (${keys})` : label} disabled={disabled} onClick={onClick}>
      {children}{text && label}
    </button>
  );
}
