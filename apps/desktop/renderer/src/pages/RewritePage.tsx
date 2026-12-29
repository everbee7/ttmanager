import { ArrowLeftRight, ClipboardPaste, RotateCw, SlidersHorizontal, Sparkles, Square, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AiRewriteOptions, AiState, AiTool } from "@shared/contracts";
import { AiPage, AssistantEditor } from "@/components/AiParts";
import { BrandLoader, BrandMark } from "@/components/Brand";
import { CopyButton } from "@/components/Markdown";
import { Choices } from "@/components/ui";
import { changeRewrite, rewrite, stopAi, useAi, wordsOf } from "@/lib/ai";
import { useSmoothText } from "@/lib/smoothText";
import { toast } from "@/lib/toast";

const TOOLS: Record<AiTool, { title: string; verb: string; busy: string; result: string; options: { key: keyof AiRewriteOptions; label: string; choices: { value: string; label: string }[] }[] }> = {
  humanize: {
    title: "Humanize", verb: "Humanize", busy: "Finding better words", result: "Humanized",
    options: [
      { key: "tone", label: "Tone", choices: [{ value: "natural", label: "Natural" }, { value: "friendly", label: "Friendly" }, { value: "professional", label: "Professional" }] },
      { key: "length", label: "Length", choices: [{ value: "same", label: "Same length" }, { value: "shorter", label: "Shorter" }] }
    ]
  },
  simplify: {
    title: "Simplify", verb: "Simplify", busy: "Making it easy", result: "Easy English",
    options: [{ key: "level", label: "Level", choices: [{ value: "basic", label: "Very simple" }, { value: "school", label: "High school" }] }]
  }
};

export function RewritePage({ tool }: { tool: AiTool }) {
  return <AiPage title={TOOLS[tool].title}>{(state) => <Rewriter tool={tool} state={state} />}</AiPage>;
}

const quiet = "focus-ring inline-flex h-9 items-center gap-1.5 rounded-[10px] px-3 text-[13px] text-muted hover:bg-surface hover:text-ink disabled:opacity-40";
const strong = "focus-ring inline-flex h-9 items-center gap-2 rounded-[10px] bg-accent px-4 text-[13px] font-semibold text-surface hover:brightness-110 disabled:opacity-40";

function Rewriter({ tool, state }: { tool: AiTool; state: AiState }) {
  const kind = TOOLS[tool];
  const { text, options, result } = useAi((store) => store.rewrites[tool]);
  const run = useAi((store) => store.runs[tool]);
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const assistant = state.assistants.find((one) => one.id === tool) ?? null;
  const written = run?.text ?? result?.text ?? "";
  const smooth = useSmoothText(written, Boolean(run));
  const working = Boolean(run) || smooth.writing;
  // Follows the writing down, unless the reader has scrolled up.
  const output = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (!run?.text) follow.current = true;
    const box = output.current;
    if (box && working && follow.current) box.scrollTop = box.scrollHeight;
  }, [smooth.text, working, run?.text]);
  useEffect(() => input.current?.focus(), []);

  const paste = () => void navigator.clipboard.readText().then((clip) => { if (clip.trim()) { changeRewrite(tool, { text: clip }); input.current?.focus(); } }).catch(() => toast("Couldn't paste", "error"));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        {kind.options.map((option) => <Choices key={option.key} label={option.label} value={options[option.key]} options={option.choices} onChange={(value) => changeRewrite(tool, { options: { ...options, [option.key]: value } })} />)}
        <button className={`${quiet} ml-auto border border-line`} onClick={() => setEditing(true)}><SlidersHorizontal size={14} className={assistant?.changed ? "text-accent" : ""} /> Instructions</button>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-4">
        <Pane
          title="Your text"
          words={wordsOf(text)}
          top={text && <button className="focus-ring grid h-8 w-8 place-items-center rounded-[8px] text-muted hover:bg-surface hover:text-ink" aria-label="Clear" title="Clear" onClick={() => { changeRewrite(tool, { text: "" }); input.current?.focus(); }}><X size={15} /></button>}
          bottom={<>
            <button className={quiet} onClick={paste}><ClipboardPaste size={15} /> Paste</button>
            {run
              ? <button className={`${quiet} ml-auto border border-line`} onClick={() => stopAi(tool)}><Square size={12} fill="currentColor" /> Stop</button>
              : <button className={`${strong} ml-auto`} disabled={!text.trim()} title="Ctrl+Enter" onClick={() => void rewrite(tool)}><Sparkles size={15} /> {kind.verb}</button>}
          </>}
        >
          <textarea
            ref={input}
            className="scroll-smooth-ui h-full w-full resize-none bg-transparent px-5 py-1 text-[14.5px] leading-[1.65] outline-none placeholder:text-muted/70"
            aria-label="Your text"
            placeholder="Write or paste a text"
            value={text}
            onChange={(event) => changeRewrite(tool, { text: event.target.value })}
            onKeyDown={(event) => { if (event.key === "Enter" && event.ctrlKey && !event.nativeEvent.isComposing) { event.preventDefault(); void rewrite(tool); } }}
          />
        </Pane>
        <Pane
          title={kind.result}
          words={wordsOf(smooth.text)}
          working={Boolean(run)}
          top={result?.text && !working && <CopyButton text={result.text} />}
          bottom={result && !run && <>
            <button className={quiet} disabled={!text.trim()} onClick={() => void rewrite(tool)}><RotateCw size={14} /> Try again</button>
            {result.text && <button className={quiet} title="Go on with this text" onClick={() => { changeRewrite(tool, { text: result.text, result: null }); input.current?.focus(); }}><ArrowLeftRight size={14} /> Use as my text</button>}
          </>}
        >
          {run && !run.text ? (
            <div className="grid h-full place-items-center"><BrandLoader label={kind.busy} /></div>
          ) : written || result?.message ? (
            <div ref={output} className="scroll-smooth-ui h-full overflow-auto px-5 py-1" aria-live="polite" aria-busy={Boolean(run)} onWheel={(event) => { if (event.deltaY < 0) follow.current = false; }}>
              <div className="anim-fade select-text whitespace-pre-wrap break-words text-[14.5px] leading-[1.65]">{smooth.text}{run && <BrandMark size={14} moving className="ml-1.5 inline-block align-[-2px]" />}</div>
              {result?.message && !working && <Problem className={written ? "mt-4" : ""}>{result.message}</Problem>}
            </div>
          ) : (
            <div className="grid h-full place-items-center"><BrandMark size={52} className="opacity-[0.13] grayscale" /></div>
          )}
        </Pane>
      </div>
      <AssistantEditor assistant={assistant} open={editing} onClose={() => setEditing(false)} />
    </div>
  );
}

export function Problem({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`anim-fade flex items-start gap-2 rounded-[12px] border border-urgent/30 bg-urgent/10 px-3 py-2.5 text-[13px] ${className}`} role="alert"><TriangleAlert size={15} className="mt-0.5 shrink-0 text-urgent" /><span className="min-w-0 break-words">{children}</span></div>;
}

function Pane({ title, words, top, bottom, working, children }: { title: string; words: number; top?: ReactNode; bottom?: ReactNode; working?: boolean; children: ReactNode }) {
  return (
    <section aria-label={title} className={`flex min-h-0 min-w-0 flex-col rounded-[18px] border border-line bg-panel shadow-panel transition-colors ${working ? "ai-working" : ""}`}>
      <div className="flex h-12 shrink-0 items-center gap-2 pl-5 pr-3">
        <h2 className="text-[13px] font-semibold">{title}</h2>
        {words > 0 && <span className="text-[12px] tabular-nums text-muted">{words} {words === 1 ? "word" : "words"}</span>}
        <div className="ml-auto">{top}</div>
      </div>
      <div className="min-h-0 flex-1">{children}</div>
      <div className="flex h-14 shrink-0 items-center gap-1 px-3">{bottom}</div>
    </section>
  );
}
