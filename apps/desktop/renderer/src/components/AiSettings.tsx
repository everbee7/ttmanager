import { CheckCircle2, KeyRound, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type { AiProxyMode, AiProxyScheme, AiSet, AiState } from "@shared/contracts";
import { KeyForm } from "@/components/AiParts";
import { BrandMark } from "@/components/Brand";
import { Choices, SettingCard, SettingRow } from "@/components/ui";
import { AI_MODELS, useAiSetup } from "@/lib/ai";
import { messageOf, toast } from "@/lib/toast";

const button = "focus-ring rounded-[10px] border border-line px-3 py-2 text-[13px] hover:bg-surface disabled:opacity-50";

/** The key, the model and the way to Claude. */
export function AiSettings() {
  const bridge = window.tt?.ai;
  const state = useAiSetup();
  const [replacing, setReplacing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [tried, setTried] = useState<{ ok: boolean; message: string } | null>(null);
  if (!bridge || !state) return null;

  async function change(patch: AiSet) {
    try { await bridge!.set(patch); setTried(null); return ""; } catch (failure) { return messageOf(failure); }
  }
  async function test() {
    setTesting(true);
    setTried(null);
    setTried(await bridge!.test().catch((failure) => ({ ok: false, message: messageOf(failure) })));
    setTesting(false);
  }
  return (
    <>
      <SettingCard title="Claude">
        {state.hasKey && !replacing ? (
          <SettingRow label={<span className="flex items-center gap-2.5"><KeyRound size={15} className="text-muted" /> API key <span className="font-mono text-[12px] text-muted">•••• {state.keyEnd}</span></span>}>
            <button className={button} onClick={() => setReplacing(true)}>Replace</button>
            <button className={`${button} text-urgent`} onClick={() => void change({ key: "" }).then((problem) => problem && toast(problem, "error"))}>Remove</button>
          </SettingRow>
        ) : <div className="p-4"><KeyForm autoFocus={replacing} onDone={() => setReplacing(false)} /></div>}
        <SettingRow label="Model">
          <Choices label="Model" value={state.model} options={AI_MODELS.map((model) => ({ value: model.id, label: model.label }))} onChange={(model) => void change({ model })} />
        </SettingRow>
      </SettingCard>
      <ProxySettings state={state} change={change} />
      <SettingCard>
        <SettingRow label={testing
          ? <span className="flex items-center gap-2.5"><BrandMark size={16} moving /><span className="shimmer-text">Connecting</span></span>
          : tried
            ? <span className="anim-fade flex items-center gap-2.5" role="status">{tried.ok ? <CheckCircle2 size={16} className="shrink-0 text-emerald-400" /> : <TriangleAlert size={16} className="shrink-0 text-urgent" />}{tried.message}</span>
            : "Connection"}>
          <button className={button} disabled={!state.hasKey || testing} onClick={() => void test()}>Test</button>
        </SettingRow>
      </SettingCard>
    </>
  );
}

function ProxySettings({ state, change }: { state: AiState; change: (patch: AiSet) => Promise<string> }) {
  const { proxy } = state;
  const [mode, setMode] = useState<AiProxyMode>(proxy.mode);
  const [scheme, setScheme] = useState<AiProxyScheme>(proxy.scheme);
  const [address, setAddress] = useState(proxy.address);
  const [username, setUsername] = useState(proxy.username);
  /** Null: the saved one stays. */
  const [password, setPassword] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  // An address with everything in it is taken apart when it is saved.
  useEffect(() => { setMode(proxy.mode); setScheme(proxy.scheme); setAddress(proxy.address); setUsername(proxy.username); setPassword(null); }, [proxy.mode, proxy.scheme, proxy.address, proxy.username, proxy.hasPassword]);
  const dirty = proxy.mode !== "custom" || scheme !== proxy.scheme || address !== proxy.address || username !== proxy.username || password !== null;

  async function pick(next: AiProxyMode) {
    setMode(next);
    setProblem("");
    if (next !== "custom") setProblem(await change({ proxy: { mode: next } }));
  }
  async function save() {
    const trouble = await change({ proxy: { mode: "custom", scheme, address, username, ...(password === null ? {} : { password }) } });
    setProblem(trouble);
    if (!trouble) { setPassword(null); toast("Proxy saved"); }
  }
  return (
    <SettingCard title="Proxy">
      <SettingRow label="Connect through">
        <Choices label="Connect through" value={mode} options={[{ value: "system", label: "Windows settings" }, { value: "direct", label: "No proxy" }, { value: "custom", label: "My proxy" }]} onChange={(next) => void pick(next)} />
      </SettingRow>
      {mode === "custom" && (
        <form className="anim-fade space-y-3 p-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <div className="flex gap-3">
            <Choices label="Type" value={scheme} options={[{ value: "http", label: "HTTP" }, { value: "https", label: "HTTPS" }, { value: "socks5", label: "SOCKS5" }]} onChange={setScheme} />
            <input className="input" aria-label="Address" placeholder="host:port" spellCheck={false} value={address} aria-invalid={Boolean(problem)} onChange={(event) => { setAddress(event.target.value); setProblem(""); }} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <input className="input" aria-label="User name" placeholder="User name" autoComplete="off" spellCheck={false} value={username} onChange={(event) => { setUsername(event.target.value); setProblem(""); }} />
            <input className="input" type="password" aria-label="Password" placeholder={proxy.hasPassword ? "••••••••" : "Password"} autoComplete="new-password" value={password ?? ""} onChange={(event) => { setPassword(event.target.value); setProblem(""); }} />
          </div>
          <div className="flex items-center justify-end gap-3">
            {problem && <span className="mr-auto text-[12px] text-urgent" role="alert">{problem}</span>}
            <button className="focus-ring rounded-[10px] bg-accent px-4 py-2 text-[13px] font-semibold text-surface hover:brightness-110 disabled:opacity-40" disabled={!address.trim() || !dirty}>Save</button>
          </div>
        </form>
      )}
    </SettingCard>
  );
}
