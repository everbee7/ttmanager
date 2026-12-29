import Anthropic from "@anthropic-ai/sdk";
import { ipcMain, safeStorage, session, type IpcMainInvokeEvent, type Session } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ProxyLoginError, sessionFetch } from "./aiFetch";
import { BUILT_IN, chatTitle, rewriteRequest, rewriteSystem, type AiRewriteOptions, type AiTool } from "./aiPrompts";
import { proxyRules, readProxy, type ProxyScheme } from "./aiProxy";

const API = "https://api.anthropic.com";
/** Fallback on a refusal is not offered for Haiku. */
const MODELS = [
  { id: "claude-opus-5-6", fallback: true },
  { id: "claude-sonnet-5-6", fallback: true },
  { id: "claude-haiku-5-5", fallback: false }
];
const MAX_TOKENS = 64_000;
const MAX_TEXT = 200_000;
const MAX_CHATS = 300;
/** The server sends a sign of life every few seconds while it works. */
const QUIET_MS = 90_000;

type ProxyMode = "system" | "direct" | "custom";
type Proxy = { mode: ProxyMode; scheme: ProxyScheme; host: string; port: number; username: string; password: string };
type Own = { id: string; name: string; instructions: string };
type Saved = { key: string; model: string; proxy: Proxy; instructions: Record<string, string>; assistants: Own[] };
export type AiAssistant = { id: string; name: string; instructions: string; builtIn: boolean; changed: boolean };
export type AiState = {
  hasKey: boolean;
  /** The last characters of the key, to tell two apart. */
  keyEnd: string;
  model: string;
  proxy: { mode: ProxyMode; scheme: ProxyScheme; address: string; username: string; hasPassword: boolean };
  assistants: AiAssistant[];
};
export type AiMessage = { id: string; role: "user" | "assistant"; text: string; atMs: number; end?: "stopped" | "cut" | "refused" };
export type AiChat = { id: string; title: string; assistantId: string; updatedAtMs: number; messages: AiMessage[] };
export type AiChatInfo = Omit<AiChat, "messages">;
export type AiResult = { status: "done" | "stopped" | "cut" | "refused" | "error"; text: string; message?: string };
export type AiSet = { key?: string; model?: string; proxy?: { mode?: ProxyMode; scheme?: ProxyScheme; address?: string; username?: string; password?: string } };
type Deps = {
  dataDir: () => string;
  isMain: (event: IpcMainInvokeEvent) => boolean;
  locked: () => boolean;
  send: (channel: string, payload: unknown) => void;
};

const NO_PROXY: Proxy = { mode: "system", scheme: "http", host: "", port: 0, username: "", password: "" };

/**
 * Claude, for rewriting text and for chats. The key, the proxy password and the chats are
 * encrypted with the Windows account of the user and stay in this process; pages get the
 * answers, never the key.
 */
export class Ai {
  private saved: Saved | null = null;
  private chats: AiChat[] | null = null;
  private runs = new Map<string, AbortController>();
  private route: Promise<Session> | null = null;
  /** Where the API is. Only tests point it elsewhere. */
  api = API;

  constructor(private deps: Deps) {
    const handle = (channel: string, run: (...args: any[]) => unknown) => ipcMain.handle(channel, (event, ...args) => {
      if (!this.deps.isMain(event)) throw new Error("Not allowed");
      if (this.deps.locked()) throw new Error("TT Manager is locked");
      return run(...args);
    });
    handle("ai:state", () => this.state());
    handle("ai:set", (patch: unknown) => this.set((patch ?? {}) as AiSet));
    handle("ai:test", () => this.test());
    handle("ai:rewrite", (run: unknown, tool: unknown, text: unknown, options: unknown) => this.rewrite(String(run), tool === "simplify" ? "simplify" : "humanize", String(text ?? ""), (options ?? {}) as AiRewriteOptions));
    handle("ai:stop", (run: unknown) => this.runs.get(String(run))?.abort());
    handle("ai:saveAssistant", (raw: unknown) => this.saveAssistant((raw ?? {}) as Partial<Own>));
    handle("ai:removeAssistant", (id: unknown) => this.removeAssistant(String(id)));
    handle("ai:chats", () => this.list());
    handle("ai:chat", (id: unknown) => this.readChats().find((chat) => chat.id === id) ?? null);
    handle("ai:ask", (id: unknown, text: unknown, assistantId: unknown) => this.ask(id ? String(id) : null, String(text ?? ""), String(assistantId || "chat")));
    handle("ai:answer", (run: unknown, id: unknown) => this.answer(String(run), String(id)));
    handle("ai:renameChat", (id: unknown, title: unknown) => this.changeChat(String(id), (chat) => { chat.title = String(title ?? "").trim().slice(0, 120) || chat.title; }));
    handle("ai:removeChat", (id: unknown) => { this.writeChats(this.readChats().filter((chat) => chat.id !== id)); });
  }

  dispose() {
    for (const run of this.runs.values()) run.abort();
  }

  // ------------------------------------------------------------ settings

  state(): AiState {
    const { key, model, proxy, instructions, assistants } = this.read();
    return {
      hasKey: Boolean(key),
      keyEnd: key.slice(-4),
      model,
      proxy: { mode: proxy.mode, scheme: proxy.scheme, address: proxy.host ? `${proxy.host}:${proxy.port}` : "", username: proxy.username, hasPassword: Boolean(proxy.password) },
      assistants: [
        ...(["chat", "humanize", "simplify"] as const).map((id) => ({ id, name: BUILT_IN[id].name, instructions: instructions[id] ?? BUILT_IN[id].instructions, builtIn: true, changed: instructions[id] !== undefined })),
        ...assistants.map((one) => ({ ...one, builtIn: false, changed: false }))
      ]
    };
  }

  private set(patch: AiSet) {
    const next: Saved = { ...this.read() };
    if (typeof patch.key === "string") {
      const key = patch.key.trim();
      // A header can't hold anything else, and a pasted sentence is not a key.
      if (key && !/^[\x21-\x7e]{20,400}$/.test(key)) throw new Error("That is not an API key");
      next.key = key;
    }
    if (typeof patch.model === "string" && MODELS.some((model) => model.id === patch.model)) next.model = patch.model;
    if (patch.proxy) next.proxy = this.proxyFrom(next.proxy, patch.proxy);
    this.write(next);
    if (patch.proxy) this.route = null;
    return this.state();
  }

  private proxyFrom(before: Proxy, patch: NonNullable<AiSet["proxy"]>): Proxy {
    const next: Proxy = { ...before };
    if (patch.mode === "system" || patch.mode === "direct" || patch.mode === "custom") next.mode = patch.mode;
    if (patch.scheme === "http" || patch.scheme === "https" || patch.scheme === "socks5") next.scheme = patch.scheme;
    if (typeof patch.username === "string") next.username = patch.username.trim();
    if (typeof patch.password === "string") next.password = patch.password;
    if (typeof patch.address === "string") {
      const read = readProxy(patch.address, next.scheme);
      Object.assign(next, { scheme: read.scheme, host: read.host, port: read.port });
      // A name and password written into the address win over the fields.
      if (read.username) Object.assign(next, { username: read.username, password: read.password });
    }
    // Without a name a password means nothing.
    if (!next.username) next.password = "";
    if (next.mode === "custom") {
      if (!next.host) throw new Error("Enter the address of the proxy");
      // Chromium, which makes the connection, has no sign-in for SOCKS.
      if (next.scheme === "socks5" && next.username) throw new Error("SOCKS5 works only without a user name. Use the HTTP address of this proxy.");
    }
    return next;
  }

  private saveAssistant(raw: Partial<Own>) {
    const instructions = String(raw.instructions ?? "").trim().slice(0, 20_000);
    const saved = this.read();
    if (raw.id && raw.id in BUILT_IN) {
      const { [raw.id]: _old, ...rest } = saved.instructions;
      const same = !instructions || instructions === BUILT_IN[raw.id as AiTool | "chat"].instructions;
      this.write({ ...saved, instructions: same ? rest : { ...rest, [raw.id]: instructions } });
      return raw.id;
    }
    const name = String(raw.name ?? "").trim().slice(0, 60);
    if (!name) throw new Error("Give the assistant a name");
    if (!instructions) throw new Error("Tell the assistant what to do");
    const old = saved.assistants.find((one) => one.id === raw.id);
    const own: Own = { id: old?.id ?? crypto.randomUUID(), name, instructions };
    this.write({ ...saved, assistants: old ? saved.assistants.map((one) => (one.id === own.id ? own : one)) : [...saved.assistants, own] });
    return own.id;
  }

  /** Its chats stay, and go on with the assistant of the app. */
  private removeAssistant(id: string) {
    const saved = this.read();
    this.write({ ...saved, assistants: saved.assistants.filter((one) => one.id !== id) });
  }

  // ------------------------------------------------------------ talking to Claude

  /** Asks for the chosen model: that proves the key, the proxy and the model, and costs nothing. */
  private async test(): Promise<{ ok: boolean; message: string }> {
    try {
      const model = await (await this.client()).models.retrieve(this.read().model, {}, { timeout: 20_000, maxRetries: 0 });
      return { ok: true, message: `Connected · ${model.display_name}` };
    } catch (error) {
      return { ok: false, message: problemOf(error) };
    }
  }

  private async client() {
    const { key } = this.read();
    if (!key) throw new Error("Add your API key first");
    const route = await this.connect();
    // Everything the package would take from the environment is given here, so that nothing around the app changes where the key goes.
    return new Anthropic({
      apiKey: key,
      authToken: null,
      baseURL: this.api,
      logLevel: "off",
      fetch: sessionFetch(() => route, () => {
        const { proxy } = this.read();
        return proxy.mode === "custom" ? proxy : null;
      }) as unknown as typeof fetch
    });
  }

  /** A connection of its own in memory: its proxy is not the proxy of the rest of the app. */
  private connect() {
    this.route ??= (async () => {
      const { proxy } = this.read();
      const route = session.fromPartition("ai");
      await route.setProxy(proxy.mode === "custom" ? { mode: "fixed_servers", proxyRules: proxyRules(proxy) } : { mode: proxy.mode });
      await route.clearAuthCache();
      await route.closeAllConnections();
      return route;
    })().catch((error) => {
      this.route = null;
      throw error;
    });
    return this.route;
  }

  private async rewrite(run: string, tool: AiTool, text: string, options: AiRewriteOptions): Promise<AiResult> {
    if (!text.trim()) return { status: "error", text: "", message: "There is no text" };
    if (text.length > MAX_TEXT) return { status: "error", text: "", message: "That text is too long. Try it in parts." };
    return this.stream(run, {
      system: rewriteSystem(this.instructionsOf(tool)),
      effort: "low",
      messages: [{ role: "user", content: rewriteRequest(tool, text, options) }]
    });
  }

  private instructionsOf(id: string) {
    const all = this.state().assistants;
    return (all.find((one) => one.id === id) ?? all[0]).instructions;
  }

  private async stream(run: string, ask: { system: string; effort: "low" | "medium"; messages: Anthropic.Beta.BetaMessageParam[] }): Promise<AiResult> {
    const stop = new AbortController();
    this.runs.get(run)?.abort();
    this.runs.set(run, stop);
    let text = "";
    let sent = 0;
    let timer: NodeJS.Timeout | null = null;
    let quiet: NodeJS.Timeout | null = null;
    let silent = false;
    // Pieces go to the page a few dozen times a second at most, however small they come.
    const flush = () => {
      timer = null;
      if (text.length > sent) this.deps.send("ai:delta", { run, text: text.slice(sent) });
      sent = text.length;
    };
    const alive = () => {
      if (quiet) clearTimeout(quiet);
      quiet = setTimeout(() => { silent = true; stop.abort(); }, QUIET_MS);
    };
    try {
      const client = await this.client();
      const model = MODELS.find((one) => one.id === this.read().model) ?? MODELS[0];
      stop.signal.throwIfAborted();
      alive();
      const stream = client.beta.messages.stream({
        model: model.id,
        max_tokens: MAX_TOKENS,
        system: ask.system,
        messages: ask.messages,
        output_config: { effort: ask.effort },
        // The start of a chat is read again with every question; this makes that cheap.
        cache_control: { type: "ephemeral" },
        // A false alarm of the safety check goes to another model instead of ending the answer.
        ...(model.fallback ? { betas: ["server-side-fallback-2026-07-01" as const], fallbacks: "default" as const } : {})
      }, { signal: stop.signal });
      for await (const event of stream) {
        alive();
        if (event.type !== "content_block_delta" || event.delta.type !== "text_delta") continue;
        text += event.delta.text;
        timer ??= setTimeout(flush, 25);
      }
      const { stop_reason: reason } = await stream.finalMessage();
      const status = reason === "refusal" ? "refused" : reason === "max_tokens" || reason === "model_context_window_exceeded" ? "cut" : "done";
      return { status, text, message: status === "refused" ? "Claude can't help with this text" : status === "cut" ? "The answer was too long and ends early" : undefined };
    } catch (error) {
      if (silent) return { status: "error", text, message: "Claude stopped answering. Try again." };
      if (stop.signal.aborted) return { status: "stopped", text };
      return { status: "error", text, message: problemOf(error) };
    } finally {
      if (quiet) clearTimeout(quiet);
      if (timer) clearTimeout(timer);
      flush();
      if (this.runs.get(run) === stop) this.runs.delete(run);
    }
  }

  // ------------------------------------------------------------ chats

  private list(): AiChatInfo[] {
    return this.readChats().map(({ messages: _messages, ...info }) => info).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }

  /** Puts a question into a chat, or starts one with it. `answer` gets the reply. */
  private ask(id: string | null, raw: string, assistantId: string): AiChat {
    const text = raw.trim();
    if (!text) throw new Error("There is no text");
    if (text.length > MAX_TEXT) throw new Error("That message is too long");
    const chats = this.readChats();
    const now = Date.now();
    const message: AiMessage = { id: crypto.randomUUID(), role: "user", text, atMs: now };
    const old = chats.find((chat) => chat.id === id);
    const chat: AiChat = old
      ? { ...old, updatedAtMs: now, messages: [...old.messages, message] }
      : { id: crypto.randomUUID(), title: chatTitle(text), assistantId, updatedAtMs: now, messages: [message] };
    this.writeChats([chat, ...chats.filter((one) => one.id !== chat.id)]);
    return chat;
  }

  /** Answers the last question of a chat; an answer that is there already is replaced. */
  private async answer(run: string, id: string): Promise<AiResult & { chat: AiChat | null }> {
    const found = this.readChats().find((chat) => chat.id === id);
    if (!found) throw new Error("That chat is gone");
    const messages = found.messages.at(-1)?.role === "assistant" ? found.messages.slice(0, -1) : found.messages;
    const result = await this.stream(run, {
      system: this.instructionsOf(found.assistantId),
      effort: "medium",
      // Text only: thinking belongs to the answer it led to, and there are no tools that need it back.
      messages: messages.filter((message) => message.text).map((message) => ({ role: message.role, content: message.text }))
    });
    // What came before a failure is worth keeping; nothing at all leaves the old answer in place.
    if (result.text) {
      this.changeChat(id, (chat) => {
        const kept = chat.messages.at(-1)?.role === "assistant" ? chat.messages.slice(0, -1) : chat.messages;
        const end = result.status === "done" ? undefined : result.status === "error" ? "stopped" as const : result.status;
        chat.messages = [...kept, { id: crypto.randomUUID(), role: "assistant", text: result.text, atMs: Date.now(), ...(end ? { end } : {}) }];
        chat.updatedAtMs = Date.now();
      });
    }
    return { ...result, chat: this.readChats().find((chat) => chat.id === id) ?? null };
  }

  private changeChat(id: string, change: (chat: AiChat) => void) {
    const chats = this.readChats();
    if (!chats.some((chat) => chat.id === id)) return;
    this.writeChats(chats.map((chat) => {
      if (chat.id !== id) return chat;
      const copy = { ...chat };
      change(copy);
      return copy;
    }));
  }

  // ------------------------------------------------------------ kept between runs

  private read(): Saved {
    if (this.saved) return this.saved;
    const raw = (this.load("ai.json") ?? {}) as Partial<Saved>;
    const proxy = { ...NO_PROXY, ...(raw.proxy ?? {}) };
    return (this.saved = {
      key: typeof raw.key === "string" ? raw.key : "",
      model: MODELS.some((model) => model.id === raw.model) ? raw.model! : MODELS[0].id,
      proxy,
      instructions: raw.instructions ?? {},
      assistants: Array.isArray(raw.assistants) ? raw.assistants : []
    });
  }

  private write(next: Saved) {
    this.store("ai.json", next);
    this.saved = next;
    this.deps.send("ai:changed", this.state());
  }

  private readChats(): AiChat[] {
    if (this.chats) return this.chats;
    const raw = this.load("ai-chats.json");
    return (this.chats = Array.isArray(raw) ? (raw as AiChat[]) : []);
  }

  private writeChats(chats: AiChat[]) {
    const kept = [...chats].sort((a, b) => b.updatedAtMs - a.updatedAtMs).slice(0, MAX_CHATS);
    this.store("ai-chats.json", kept);
    this.chats = kept;
    this.deps.send("ai:chatsChanged", this.list());
  }

  private load(name: string): unknown {
    const file = path.join(this.deps.dataDir(), name);
    if (!fs.existsSync(file)) return null;
    try {
      const saved = JSON.parse(fs.readFileSync(file, "utf8")) as { data: string };
      return JSON.parse(safeStorage.decryptString(Buffer.from(saved.data, "base64")));
    } catch {
      // Nothing is written over a file that can't be read; it is set aside.
      try { fs.renameSync(file, `${file}.unreadable`); } catch { /* it stays, then */ }
      return null;
    }
  }

  private store(name: string, value: unknown) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows can't encrypt this right now");
    const file = path.join(this.deps.dataDir(), name);
    fs.mkdirSync(this.deps.dataDir(), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ version: 1, data: safeStorage.encryptString(JSON.stringify(value)).toString("base64") }));
    fs.renameSync(`${file}.tmp`, file);
  }
}

/** What went wrong, as a sentence for the user. */
export function problemOf(error: unknown): string {
  for (let cause: unknown = error, depth = 0; cause instanceof Error && depth < 5; cause = cause.cause, depth++) {
    if (cause instanceof ProxyLoginError) return "The proxy didn't accept the user name and password";
    if (/ERR_(PROXY|TUNNEL|SOCKS|MANDATORY_PROXY)|ERR_NO_SUPPORTED_PROXIES/.test(cause.message)) return "Can't get through the proxy. Check its address.";
    if (/ERR_CERT|ERR_SSL/.test(cause.message)) return "The connection isn't secure, so nothing was sent";
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) return "Claude took too long to answer. Try again.";
  if (error instanceof Anthropic.APIConnectionError) return "Can't reach Claude. Check the internet connection and the proxy.";
  if (error instanceof Anthropic.AuthenticationError) return "The API key isn't accepted. Check it in Settings.";
  if (error instanceof Anthropic.PaymentRequiredError) return "The Anthropic account has no credit left";
  if (error instanceof Anthropic.PermissionDeniedError) return `Anthropic refused the request: ${said(error) || "this key or this place isn't allowed"}`;
  if (error instanceof Anthropic.NotFoundError) return "This API key can't use the chosen model";
  if (error instanceof Anthropic.ContentTooLargeError) return "That is too much text at once";
  if (error instanceof Anthropic.RateLimitError) return "Too many requests. Wait a moment and try again.";
  // An error in the middle of an answer comes without a status, only with its type.
  if (error instanceof Anthropic.InternalServerError || (error instanceof Anthropic.APIError && /overloaded|api_error|timeout/.test(String(error.type)))) return "Claude is busy. Try again in a moment.";
  if (error instanceof Anthropic.APIError) return said(error) || "Claude couldn't answer. Try again.";
  return error instanceof Error && error.message && !/^net::/.test(error.message) ? error.message : "Can't reach Claude. Check the internet connection and the proxy.";
}

/** The words of the API itself, without the code in front of them. */
function said(error: InstanceType<typeof Anthropic.APIError>) {
  const body = error.error as { error?: { message?: unknown } } | undefined;
  return typeof body?.error?.message === "string" ? body.error.message.slice(0, 300) : "";
}
