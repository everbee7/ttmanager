import { useEffect } from "react";
import { create } from "zustand";
import type { AiChat, AiChatInfo, AiResult, AiRewriteOptions, AiState, AiTool } from "@shared/contracts";
import { messageOf } from "@/lib/toast";

export const AI_MODELS = [
  { id: "claude-opus-5-6", label: "Opus 5.6", hint: "Best writing" },
  { id: "claude-sonnet-5-6", label: "Sonnet 5.6", hint: "Half the price" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5", hint: "Fastest and cheapest" }
];

/** Something Claude is working on. */
export type AiRun = { id: string; text: string };
export type Rewrite = { text: string; options: AiRewriteOptions; result: AiResult | null };
/** What is being worked on where: a tool, or the chat with an id. */
type Place = AiTool | `chat:${string}`;

type Store = {
  state: AiState | null;
  runs: Partial<Record<Place, AiRun>>;
  rewrites: Record<AiTool, Rewrite>;
  chats: AiChatInfo[] | null;
  open: Record<string, AiChat>;
  /** Why the last question of a chat got no answer. */
  problems: Record<string, string>;
};

const kept = (tool: AiTool, first: AiRewriteOptions): AiRewriteOptions => {
  try { return { ...first, ...JSON.parse(localStorage.getItem(`tt.ai.${tool}`) ?? "{}") }; } catch { return first; }
};

export const useAi = create<Store>(() => ({
  state: null,
  runs: {},
  rewrites: {
    humanize: { text: "", options: kept("humanize", { tone: "natural", length: "same" }), result: null },
    simplify: { text: "", options: kept("simplify", { level: "school" }), result: null }
  },
  chats: null,
  open: {},
  problems: {}
}));
const { setState: set, getState: get } = useAi;

let listening = false;
/** Loads what the AI pages need, and keeps it current for as long as the app runs. */
export function useAiSetup() {
  useEffect(() => {
    const bridge = window.tt?.ai;
    if (!bridge) return;
    if (!listening) {
      listening = true;
      bridge.onChanged((state) => set({ state }));
      bridge.onChats((chats) => set({ chats }));
      bridge.onDelta(({ run, text }) => set((store) => {
        const place = (Object.keys(store.runs) as Place[]).find((one) => store.runs[one]?.id === run);
        return place ? { runs: { ...store.runs, [place]: { id: run, text: store.runs[place]!.text + text } } } : store;
      }));
    }
    void bridge.state().then((state) => set({ state })).catch(() => undefined);
    void bridge.chats().then((chats) => set({ chats })).catch(() => undefined);
  }, []);
  return useAi((store) => store.state);
}

const start = (place: Place) => {
  const id = crypto.randomUUID();
  set((store) => ({ runs: { ...store.runs, [place]: { id, text: "" } } }));
  return id;
};
/** The run is over, and what came of it takes its place in the same moment. */
const finish = (place: Place, id: string, change: (store: Store) => Partial<Store>) => set((store) => {
  if (store.runs[place]?.id !== id) return store;
  const { [place]: _over, ...runs } = store.runs;
  return { ...change(store), runs };
});

export function stopAi(place: Place) {
  const run = get().runs[place];
  if (run) void window.tt?.ai?.stop(run.id);
}

export function changeRewrite(tool: AiTool, change: Partial<Rewrite>) {
  set((store) => ({ rewrites: { ...store.rewrites, [tool]: { ...store.rewrites[tool], ...change } } }));
  if (change.options) {
    try { localStorage.setItem(`tt.ai.${tool}`, JSON.stringify(change.options)); } catch { /* Not kept, then. */ }
  }
}

export async function rewrite(tool: AiTool) {
  const bridge = window.tt?.ai;
  const { text, options } = get().rewrites[tool];
  if (!bridge || !text.trim() || get().runs[tool]) return;
  const run = start(tool);
  changeRewrite(tool, { result: null });
  const result = await bridge.rewrite(run, tool, text, options).catch((error): AiResult => ({ status: "error", text: "", message: messageOf(error) }));
  finish(tool, run, (store) => ({ rewrites: { ...store.rewrites, [tool]: { ...store.rewrites[tool], result } } }));
}

export async function openChat(id: string) {
  if (get().open[id]) return;
  const chat = await window.tt?.ai?.chat(id).catch(() => null);
  if (chat) set((store) => ({ open: { ...store.open, [id]: store.open[id] ?? chat } }));
}

/** Asks in a chat, or in a new one when `id` is null. Resolves with the chat as soon as the question is in it. */
export async function askChat(id: string | null, text: string, assistantId: string) {
  const chat = await window.tt!.ai!.ask(id, text, assistantId);
  set((store) => ({ open: { ...store.open, [chat.id]: chat } }));
  void answerChat(chat.id);
  return chat;
}

/** Gets the answer to the last question; one that is there already makes room. */
export async function answerChat(id: string) {
  const bridge = window.tt?.ai;
  const place: Place = `chat:${id}`;
  if (!bridge || get().runs[place]) return;
  const run = start(place);
  set((store) => ({ problems: { ...store.problems, [id]: "" } }));
  const result = await bridge.answer(run, id).catch((error) => ({ status: "error" as const, text: "", message: messageOf(error), chat: null }));
  finish(place, run, (store) => ({
    open: result.chat ? { ...store.open, [id]: result.chat } : store.open,
    problems: { ...store.problems, [id]: result.status === "error" || (result.status === "refused" && !result.text) ? result.message ?? "Claude couldn't answer" : "" }
  }));
}

export async function removeChat(id: string) {
  stopAi(`chat:${id}`);
  await window.tt?.ai?.removeChat(id);
  set((store) => {
    const { [id]: _gone, ...open } = store.open;
    return { open };
  });
}

export const wordsOf = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
