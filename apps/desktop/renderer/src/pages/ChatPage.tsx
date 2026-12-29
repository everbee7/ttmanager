import * as Popover from "@radix-ui/react-popover";
import { ArrowDown, ArrowUp, Bot, Ellipsis, Pencil, Plus, RotateCw, Square, SquarePen, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { AiAssistant, AiChat, AiChatInfo, AiMessage, AiState } from "@shared/contracts";
import { AiPage, AssistantEditor } from "@/components/AiParts";
import { BrandLoader, BrandMark } from "@/components/Brand";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { CopyButton, Markdown } from "@/components/Markdown";
import { Modal, ModalField } from "@/components/Modal";
import { answerChat, askChat, openChat, removeChat, stopAi, useAi, type AiRun } from "@/lib/ai";
import { useSmoothText } from "@/lib/smoothText";
import { messageOf, toast } from "@/lib/toast";
import { Problem } from "./RewritePage";

export function ChatPage() {
  return <AiPage title="Chat">{(state) => <Chats state={state} />}</AiPage>;
}

/** The assistants to talk to; the two that rewrite have pages of their own. */
const talkers = (state: AiState) => state.assistants.filter((one) => one.id !== "humanize" && one.id !== "simplify");

function Chats({ state }: { state: AiState }) {
  const [params, setParams] = useSearchParams();
  const id = params.get("id");
  const chats = useAi((store) => store.chats);
  const chat = useAi((store) => (id ? store.open[id] : undefined));
  const [assistantId, setAssistantId] = useState("chat");
  const [editing, setEditing] = useState<{ assistant: AiAssistant | null } | null>(null);
  const known = !id || !chats || chats.some((one) => one.id === id);
  useEffect(() => { if (id) void openChat(id); }, [id]);
  // The chat was deleted: back to an empty one.
  useEffect(() => { if (!known) setParams({}, { replace: true }); }, [known, setParams]);
  const go = (next: string | null) => setParams(next ? { id: next } : {});
  const all = talkers(state);
  const assistant = all.find((one) => one.id === (chat?.assistantId ?? assistantId)) ?? all[0];

  async function send(text: string) {
    try {
      const asked = await askChat(id, text, assistant.id);
      if (asked.id !== id) go(asked.id);
      return true;
    } catch (failure) {
      toast(messageOf(failure), "error");
      return false;
    }
  }

  return (
    <div className="flex min-h-0 flex-1 gap-4">
      <ChatList chats={chats ?? []} selected={id} onOpen={go} />
      <section aria-label="Chat" className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[18px] border border-line bg-panel shadow-panel">
        {!id ? (
          <Welcome assistants={all} picked={assistant.id} onPick={setAssistantId} onEdit={(one) => setEditing({ assistant: one })} />
        ) : chat ? (
          <Conversation key={`read:${id}`} chat={chat} />
        ) : (
          <div className="grid flex-1 place-items-center"><BrandLoader /></div>
        )}
        <Composer key={`write:${id ?? ""}`} place={id} assistant={assistant} onEdit={() => setEditing({ assistant })} onSend={send} />
      </section>
      <AssistantEditor open={editing !== null} assistant={editing?.assistant ?? null} onClose={() => setEditing(null)} onSaved={(saved) => { if (!id) setAssistantId(saved); }} />
    </div>
  );
}

// ------------------------------------------------------------ the list

function ChatList({ chats, selected, onOpen }: { chats: AiChatInfo[]; selected: string | null; onOpen: (id: string | null) => void }) {
  const runs = useAi((store) => store.runs);
  const [renaming, setRenaming] = useState<AiChatInfo | null>(null);
  const [title, setTitle] = useState("");
  const [removing, setRemoving] = useState<AiChatInfo | null>(null);
  return (
    <aside aria-label="Chats" className="flex w-[232px] shrink-0 flex-col">
      <button className={`focus-ring mb-3 flex h-10 shrink-0 items-center gap-2.5 rounded-[12px] border px-3 text-[13px] font-medium ${selected ? "border-line hover:bg-surface" : "border-accent/50 bg-accent/10 text-accent"}`} onClick={() => onOpen(null)}><SquarePen size={15} /> New chat</button>
      <div className="scroll-smooth-ui -mx-1 min-h-0 flex-1 space-y-0.5 overflow-auto px-1 pb-1">
        {chats.map((chat) => (
          <div key={chat.id} className={`group relative flex items-center rounded-[10px] transition-colors ${chat.id === selected ? "bg-surface" : "hover:bg-surface/60"}`}>
            <button className={`focus-ring flex min-w-0 flex-1 items-center gap-2 rounded-[10px] py-2 pl-3 pr-9 text-left text-[13px] ${chat.id === selected ? "font-medium text-ink" : "text-muted group-hover:text-ink"}`} aria-current={chat.id === selected ? "true" : undefined} title={chat.title} onClick={() => onOpen(chat.id)}>
              {runs[`chat:${chat.id}`] && <BrandMark size={13} moving />}
              <span className="truncate">{chat.title}</span>
            </button>
            <Popover.Root>
              <Popover.Trigger asChild>
                <button className="focus-ring absolute right-1 grid h-7 w-7 place-items-center rounded-[8px] text-muted opacity-0 hover:bg-surface hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100" aria-label={`Options for ${chat.title}`}><Ellipsis size={15} /></button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content align="start" sideOffset={4} className="anim-popover z-50 w-[150px] rounded-[12px] border border-line bg-panel p-1 shadow-panel">
                  <Popover.Close className="focus-ring flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-[13px] hover:bg-surface" onClick={() => { setTitle(chat.title); setRenaming(chat); }}><Pencil size={14} className="text-muted" /> Rename</Popover.Close>
                  <Popover.Close className="focus-ring flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-[13px] text-urgent hover:bg-surface" onClick={() => setRemoving(chat)}><Trash2 size={14} /> Delete</Popover.Close>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          </div>
        ))}
      </div>
      <Modal open={renaming !== null} title="Rename chat" submit="Rename" disabled={!title.trim()} onClose={() => setRenaming(null)} onSubmit={() => { void window.tt?.ai?.renameChat(renaming!.id, title); setRenaming(null); }}>
        <ModalField label="Name"><input className="input" value={title} maxLength={120} autoFocus onFocus={(event) => event.target.select()} onChange={(event) => setTitle(event.target.value)} /></ModalField>
      </Modal>
      <ConfirmDialog open={removing !== null} title="Delete this chat?" detail={removing?.title} careful choices={[{ label: "Delete", tone: "danger", onPick: () => { const { id } = removing!; setRemoving(null); if (id === selected) onOpen(null); void removeChat(id).catch((failure) => toast(messageOf(failure), "error")); } }]} onCancel={() => setRemoving(null)} />
    </aside>
  );
}

// ------------------------------------------------------------ a new chat

function Welcome({ assistants, picked, onPick, onEdit }: { assistants: AiAssistant[]; picked: string; onPick: (id: string) => void; onEdit: (assistant: AiAssistant | null) => void }) {
  return (
    <div className="scroll-smooth-ui min-h-0 flex-1 overflow-auto">
      <div className="mx-auto flex min-h-full w-full max-w-[760px] flex-col items-center justify-center px-8 py-8">
        <div className="relative grid h-24 w-24 place-items-center"><span className="brand-glow absolute inset-0 rounded-full" /><BrandMark size={52} className="relative" /></div>
        <h2 className="mt-3 text-[26px] font-semibold">What can I help with?</h2>
        <div className="anim-stagger mt-7 flex w-full flex-wrap justify-center gap-3">
          {assistants.map((one) => (
            <div key={one.id} className={`group relative w-[220px] rounded-[14px] border transition-colors ${one.id === picked ? "border-accent/60 bg-accent/10" : "border-line hover:bg-surface"}`}>
              <button className="focus-ring block h-full w-full rounded-[14px] p-3.5 text-left" aria-pressed={one.id === picked} onClick={() => onPick(one.id)}>
                <span className="flex items-center gap-2 pr-7 text-[13px] font-semibold"><Bot size={15} className={`shrink-0 ${one.id === picked ? "text-accent" : "text-muted"}`} /><span className="truncate">{one.name}</span></span>
                <span className="line-clamp-2 mt-1.5 text-[12px] text-muted">{one.instructions}</span>
              </button>
              <button className="focus-ring absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-[8px] text-muted opacity-0 hover:bg-surface hover:text-ink focus-visible:opacity-100 group-hover:opacity-100" aria-label={`Edit ${one.name}`} title="Edit" onClick={() => onEdit(one)}><Pencil size={13} /></button>
            </div>
          ))}
          <button className="focus-ring flex min-h-[84px] w-[220px] items-center justify-center gap-2 rounded-[14px] border border-dashed border-line text-[13px] text-muted hover:bg-surface hover:text-ink" onClick={() => onEdit(null)}><Plus size={15} /> New assistant</button>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ the conversation

function Conversation({ chat }: { chat: AiChat }) {
  const run = useAi((store) => store.runs[`chat:${chat.id}`]);
  const problem = useAi((store) => store.problems[chat.id]);
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [away, setAway] = useState(false);
  // While a new answer is on its way the old one is gone.
  const messages = run && chat.messages.at(-1)?.role === "assistant" ? chat.messages.slice(0, -1) : chat.messages;
  const unanswered = !run && messages.at(-1)?.role === "user";
  const asked = messages.filter((message) => message.role === "user").length;

  const toEnd = (smooth = false) => { pinned.current = true; setAway(false); box.current?.scrollTo({ top: box.current.scrollHeight, behavior: smooth ? "smooth" : "instant" }); };
  // A chat opens at its end, and a new question brings the end back.
  useLayoutEffect(() => toEnd(), [asked]);
  // Whatever makes the text longer, the end stays in view until the reader scrolls up.
  useEffect(() => {
    const watch = new ResizeObserver(() => { if (pinned.current && box.current) box.current.scrollTop = box.current.scrollHeight; });
    if (inner.current) watch.observe(inner.current);
    return () => watch.disconnect();
  }, []);
  const last = messages.length - 1;
  return (
    <>
      <div
        ref={box}
        className="scroll-smooth-ui min-h-0 flex-1 overflow-auto"
        onWheel={(event) => { if (event.deltaY < 0) pinned.current = false; }}
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          const gap = scrollHeight - scrollTop - clientHeight;
          if (gap < 24) pinned.current = true;
          else if (gap > 200) pinned.current = false;
          setAway(gap > 200);
        }}
      >
        <div ref={inner} className="mx-auto w-full max-w-[760px] space-y-6 px-8 pb-6 pt-8" aria-live="polite" aria-busy={Boolean(run)}>
          {messages.map((message, index) => message.role === "user"
            ? <Question key={index} text={message.text} />
            : <Answer key={index} message={message} onAgain={index === last ? () => void answerChat(chat.id) : undefined} />)}
          {run && <Answer key={messages.length} run={run} />}
          {unanswered && (
            <div className="anim-fade space-y-3">
              {problem && <Problem>{problem}</Problem>}
              <button className="focus-ring inline-flex h-9 items-center gap-2 rounded-[10px] border border-line px-3 text-[13px] text-muted hover:bg-surface hover:text-ink" onClick={() => void answerChat(chat.id)}><RotateCw size={14} /> Try again</button>
            </div>
          )}
          {!unanswered && problem && !run && <Problem>{problem}</Problem>}
        </div>
      </div>
      <div className="relative h-0">
        <button className={`focus-ring glass-solid absolute bottom-3 left-1/2 grid h-9 w-9 -translate-x-1/2 place-items-center rounded-full border border-line transition ${away ? "" : "pointer-events-none translate-y-2 opacity-0"}`} aria-label="To the end" title="To the end" tabIndex={away ? 0 : -1} onClick={() => toEnd(true)}><ArrowDown size={16} /></button>
      </div>
    </>
  );
}

function Question({ text }: { text: string }) {
  return (
    <div className="anim-rise group flex items-end justify-end gap-1">
      <div className="opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100"><CopyButton text={text} small /></div>
      <div className="max-w-[80%] select-text whitespace-pre-wrap break-words rounded-[18px] rounded-br-[6px] border border-line bg-surface px-4 py-2.5 text-[14.5px] leading-[1.6]">{text}</div>
    </div>
  );
}

const ENDS: Record<NonNullable<AiMessage["end"]>, string> = { stopped: "Stopped", cut: "The answer was too long and ends early", refused: "Claude stopped here" };

/** One answer, from the first moment of thinking to the finished text: the same element all along, so nothing jumps. */
function Answer({ message, run, onAgain }: { message?: AiMessage; run?: AiRun; onAgain?: () => void }) {
  const target = run?.text ?? message?.text ?? "";
  const { text, writing } = useSmoothText(target, Boolean(run));
  const working = Boolean(run) || writing;
  const waiting = useWaiting(Boolean(run) && !target);
  return (
    <div className="group">
      <div className="flex gap-3.5">
        <div className="pt-[3px]"><BrandMark size={20} moving={working} /></div>
        <div className="min-w-0 flex-1 select-text">
          {run && !target ? <span className="shimmer-text anim-fade text-[14.5px] leading-[1.65]" role="status">{waiting}</span> : <Markdown text={text} />}
          {!working && message && (
            <div className="anim-fade mt-2 flex h-8 items-center gap-0.5">
              <div className={`-ml-2 flex items-center transition-opacity ${onAgain ? "" : "opacity-0 focus-within:opacity-100 group-hover:opacity-100"}`}>
                <CopyButton text={message.text} />
                {onAgain && <button className="focus-ring grid h-8 w-8 place-items-center rounded-[8px] text-muted hover:bg-surface hover:text-ink" aria-label="Answer again" title="Answer again" onClick={onAgain}><RotateCw size={15} /></button>}
              </div>
              {message.end && <span className="ml-1 text-[12px] text-muted">{ENDS[message.end]}</span>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function useWaiting(on: boolean) {
  const [long, setLong] = useState(false);
  useEffect(() => {
    setLong(false);
    if (!on) return;
    const timer = window.setTimeout(() => setLong(true), 9000);
    return () => window.clearTimeout(timer);
  }, [on]);
  return long ? "Still thinking" : "Thinking";
}

// ------------------------------------------------------------ writing

/** What was written but not sent, by chat. */
const drafts = new Map<string, string>();

function Composer({ place, assistant, onEdit, onSend }: { place: string | null; assistant: AiAssistant; onEdit: () => void; onSend: (text: string) => Promise<boolean> }) {
  const key = place ?? "";
  const [text, setTextState] = useState(() => drafts.get(key) ?? "");
  const setText = (next: string) => { setTextState(next); if (next) drafts.set(key, next); else drafts.delete(key); };
  const running = useAi((store) => Boolean(place && store.runs[`chat:${place}`]));
  const sending = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), []);
  // As tall as what is in it, up to a point.
  useLayoutEffect(() => {
    const box = input.current;
    if (!box) return;
    box.style.height = "0px";
    box.style.height = `${Math.min(220, Math.max(26, box.scrollHeight))}px`;
  }, [text]);
  async function send() {
    if (!text.trim() || running || sending.current) return;
    sending.current = true;
    const asked = text;
    setText("");
    if (!(await onSend(asked))) setText(asked);
    sending.current = false;
  }
  return (
    <div className="shrink-0 px-8 pb-6">
      <div className={`mx-auto w-full max-w-[760px] cursor-text rounded-[20px] border border-line bg-surface p-3 pl-4 transition-colors focus-within:!border-accent/50 ${running ? "ai-working" : ""}`} onClick={() => input.current?.focus()}>
        <textarea
          ref={input}
          rows={1}
          className="scroll-smooth-ui block w-full resize-none bg-transparent text-[14.5px] leading-[26px] outline-none placeholder:text-muted/70"
          aria-label="Message"
          placeholder={place ? "Reply" : "Write a message"}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }}
        />
        <div className="mt-2 flex items-center">
          <button className="focus-ring -ml-1.5 inline-flex h-8 max-w-[260px] items-center gap-1.5 rounded-[9px] px-2 text-[12px] text-muted hover:bg-surface hover:text-ink" title="Instructions" onClick={onEdit}><Bot size={14} className="shrink-0" /><span className="truncate">{assistant.name}</span></button>
          {running
            ? <button className="focus-ring ml-auto grid h-9 w-9 place-items-center rounded-full border border-line hover:bg-surface" aria-label="Stop" title="Stop" onClick={() => stopAi(`chat:${place}`)}><Square size={12} fill="currentColor" /></button>
            : <button className="focus-ring ml-auto grid h-9 w-9 place-items-center rounded-full bg-accent text-surface hover:brightness-110 disabled:opacity-35" aria-label="Send" title="Send" disabled={!text.trim()} onClick={() => void send()}><ArrowUp size={18} strokeWidth={2.4} /></button>}
        </div>
      </div>
    </div>
  );
}
