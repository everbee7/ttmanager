import * as Popover from "@radix-ui/react-popover";
import { Lock, LockOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DEFAULT_WINDOW_TOOLS, type LockState } from "@shared/contracts";
import { getSnapshot } from "@/lib/api";
import { hotkeyParts } from "@/lib/hotkeys";
import { toast } from "@/lib/toast";

const OPEN: LockState = { hasPin: false, locked: false, waitMs: 0 };

/** Whether the app is locked, kept current. `null` until it is known, so nothing private flashes up first. */
export function useAppLock() {
  const [state, setState] = useState<LockState | null>(window.tt?.lock ? null : OPEN);
  useEffect(() => {
    const bridge = window.tt?.lock;
    if (!bridge) return;
    void bridge.state().then(setState).catch(() => setState(OPEN));
    return bridge.onState(setState);
  }, []);
  return state;
}

/** All there is to see while the app is locked. */
export function LockScreen({ state }: { state: LockState }) {
  const [pin, setPin] = useState("");
  const [wrong, setWrong] = useState(false);
  const [waitMs, setWaitMs] = useState(state.waitMs);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (waitMs <= 0) return;
    const timer = window.setTimeout(() => setWaitMs((left) => Math.max(0, left - 1000)), 1000);
    return () => window.clearTimeout(timer);
  }, [waitMs]);
  useEffect(() => {
    const focus = () => input.current?.focus();
    focus();
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, []);

  async function unlock(event: React.FormEvent) {
    event.preventDefault();
    if (!pin || waitMs > 0) return;
    const next = await window.tt?.lock?.unlock(pin);
    if (!next || !next.locked) return;
    setPin("");
    setWrong(true);
    setWaitMs(next.waitMs);
    window.setTimeout(() => setWrong(false), 400);
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 bg-surface text-ink">
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent/15 text-accent"><Lock size={28} /></span>
      <div className="text-[18px] font-semibold">TT Manager is locked</div>
      <form className={`flex items-center gap-2 ${wrong ? "anim-shake" : ""}`} onSubmit={(event) => void unlock(event)}>
        <input
          ref={input}
          className="input w-[220px] text-center text-[16px] tracking-[0.3em]"
          type="password"
          autoComplete="off"
          aria-label="PIN"
          placeholder="PIN"
          maxLength={32}
          value={pin}
          disabled={waitMs > 0}
          aria-invalid={wrong}
          onChange={(event) => setPin(event.target.value)}
        />
        <button className="focus-ring inline-flex h-10 items-center gap-2 rounded-[10px] bg-accent px-4 text-[13px] font-semibold text-surface hover:opacity-90 disabled:opacity-50" disabled={!pin || waitMs > 0}><LockOpen size={15} /> Unlock</button>
      </form>
      <div className="h-4 text-[12px] tabular-nums text-muted" role="status">{waitMs > 0 ? `Try again in ${Math.ceil(waitMs / 1000)} s` : ""}</div>
    </div>
  );
}

/** Two boxes for a new PIN. Calls `onDone` once it is set. */
function NewPin({ current, onDone }: { current?: string; onDone: () => void }) {
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [problem, setProblem] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pin !== again) return setProblem("The two PINs differ");
    const failure = await window.tt?.lock?.setPin(current ?? "", pin);
    if (failure) return setProblem(failure);
    setPin("");
    setAgain("");
    setProblem("");
    onDone();
  }
  return (
    <form className="space-y-2" onSubmit={(event) => void submit(event)}>
      <input className="input w-full" type="password" autoComplete="new-password" aria-label="New PIN" placeholder="New PIN" maxLength={32} value={pin} autoFocus={current === undefined} onChange={(event) => setPin(event.target.value)} />
      <input className="input w-full" type="password" autoComplete="new-password" aria-label="New PIN again" placeholder="Again" maxLength={32} value={again} onChange={(event) => setAgain(event.target.value)} />
      {problem && <div className="text-[12px] text-urgent" role="alert">{problem}</div>}
      <button className="focus-ring w-full rounded-[10px] bg-accent px-3 py-2 text-[13px] font-semibold text-surface hover:opacity-90 disabled:opacity-50" disabled={pin.length < 4 || !again}>Set PIN</button>
    </form>
  );
}

/** The lock in the top bar: one click locks the app. The first click asks for a PIN to lock it with. */
export function LockButton({ state }: { state: LockState }) {
  const [open, setOpen] = useState(false);
  const { data: snapshot } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const hotkey = hotkeyParts((snapshot?.settings.windowTools ?? DEFAULT_WINDOW_TOOLS).hotkeys.lockApp).join("+");
  const title = hotkey ? `Lock (${hotkey})` : "Lock";
  // The lock shortcut with no PIN yet: ask for one here.
  useEffect(() => window.tt?.lock?.onAsk?.(() => setOpen(true)), []);
  const className = "focus-ring inline-flex h-9 w-9 items-center justify-center rounded-[10px] border border-line text-muted hover:border-accent hover:text-ink";
  if (!window.tt?.lock) return null;
  if (state.hasPin) return <button className={className} aria-label="Lock" title={title} onClick={() => void window.tt?.lock?.lock()}><Lock size={16} /></button>;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button className={className} aria-label="Lock" title={title}><Lock size={16} /></button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className="anim-popover z-50 w-[240px] rounded-[12px] border border-line bg-panel p-3 shadow-panel">
          <div className="mb-2 text-[13px] font-semibold">Lock with a PIN</div>
          <NewPin onDone={() => { setOpen(false); void window.tt?.lock?.lock(); }} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Settings: set, change or remove the PIN. */
export function LockSettings() {
  const state = useAppLock();
  const [current, setCurrent] = useState("");
  if (!window.tt?.lock || !state) return null;
  if (!state.hasPin) return <div className="max-w-[260px]"><NewPin current="" onDone={() => toast("PIN set")} /></div>;
  return (
    <div className="max-w-[260px] space-y-2">
      <input className="input w-full" type="password" autoComplete="off" aria-label="Current PIN" placeholder="Current PIN" maxLength={32} value={current} onChange={(event) => setCurrent(event.target.value)} />
      <NewPin current={current} onDone={() => { setCurrent(""); toast("PIN changed"); }} />
      <button
        className="focus-ring w-full rounded-[10px] border border-urgent/40 px-3 py-2 text-[13px] text-urgent hover:bg-urgent/10 disabled:opacity-50"
        disabled={!current}
        onClick={() => void window.tt?.lock?.removePin(current).then((failure) => {
          if (failure) return toast(failure, "error");
          setCurrent("");
          toast("PIN removed");
        })}
      >
        Remove PIN
      </button>
    </div>
  );
}
