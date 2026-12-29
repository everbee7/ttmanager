import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, ExternalLink, RotateCcw, Settings2, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { AiAssistant, AiState } from "@shared/contracts";
import { BrandLoader, BrandMark } from "@/components/Brand";
import { Modal, ModalField } from "@/components/Modal";
import { PageHeader } from "@/components/PageHeader";
import { DesktopOnlyNotice } from "@/components/ui";
import { AI_MODELS, useAiSetup } from "@/lib/ai";
import { messageOf, toast } from "@/lib/toast";

/** A page of the AI hub: the tabs, the model, and its content once there is a key to work with. */
export function AiPage({ title, children }: { title: string; children: (state: AiState) => ReactNode }) {
  const state = useAiSetup();
  const navigate = useNavigate();
  return (
    <div className="flex h-full min-h-0 flex-col p-6">
      <PageHeader title={title}>
        {state?.hasKey && <ModelPicker model={state.model} />}
        {state && <button className="focus-ring inline-flex h-9 w-9 items-center justify-center rounded-[10px] border border-line text-muted hover:bg-surface hover:text-ink" aria-label="AI settings" title="AI settings" onClick={() => navigate("/settings?section=ai")}><Settings2 size={16} /></button>}
      </PageHeader>
      {!window.tt?.ai ? <DesktopOnlyNotice /> : !state ? <div className="grid flex-1 place-items-center"><BrandLoader /></div> : state.hasKey ? children(state) : <Connect />}
    </div>
  );
}

function Connect() {
  return (
    <div className="grid min-h-0 flex-1 place-items-center overflow-auto">
      <div className="anim-rise w-[440px] max-w-full rounded-[18px] border border-line bg-panel p-7 shadow-panel">
        <BrandMark size={40} />
        <h2 className="mt-4 text-[20px] font-semibold">Connect Claude</h2>
        <div className="mt-5"><KeyForm autoFocus /></div>
      </div>
    </div>
  );
}

/** Takes the API key and tries it out right away. */
export function KeyForm({ autoFocus, onDone }: { autoFocus?: boolean; onDone?: () => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function save() {
    const bridge = window.tt?.ai;
    if (!bridge || !key.trim() || busy) return;
    setBusy(true);
    setProblem("");
    try {
      await bridge.set({ key });
      setKey("");
      onDone?.();
      const tried = await bridge.test();
      toast(tried.message, tried.ok ? "ok" : "error");
    } catch (failure) {
      setProblem(messageOf(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="flex gap-2">
        <input className="input" type="password" autoComplete="off" spellCheck={false} aria-label="API key" placeholder="API key" value={key} autoFocus={autoFocus} aria-invalid={Boolean(problem)} onChange={(event) => { setKey(event.target.value); setProblem(""); }} />
        <button className="focus-ring shrink-0 rounded-[10px] bg-accent px-4 text-[13px] font-semibold text-surface hover:brightness-110 disabled:opacity-40" disabled={!key.trim() || busy}>Connect</button>
      </div>
      {problem && <div className="mt-2 text-[12px] text-urgent" role="alert">{problem}</div>}
      <a className="focus-ring mt-3 inline-flex items-center gap-1.5 rounded-[6px] text-[13px] text-muted hover:text-ink" href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">Get a key <ExternalLink size={13} /></a>
    </form>
  );
}

const menu = "anim-popover z-50 rounded-[14px] border border-line bg-panel p-1.5 shadow-panel";
const menuItem = "focus-ring flex w-full items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left text-[13px] hover:bg-surface";

export function ModelPicker({ model }: { model: string }) {
  const [open, setOpen] = useState(false);
  const now = AI_MODELS.find((one) => one.id === model) ?? AI_MODELS[0];
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button className="focus-ring inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-line px-3 text-[13px] text-muted hover:bg-surface hover:text-ink" title="Model">{now.label} <ChevronDown size={14} /></button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className={`${menu} w-[230px]`}>
          {AI_MODELS.map((one) => (
            <button key={one.id} className={menuItem} aria-pressed={one.id === model} onClick={() => { setOpen(false); void window.tt?.ai?.set({ model: one.id }).catch((failure) => toast(messageOf(failure), "error")); }}>
              <span className="min-w-0 flex-1"><span className="block font-medium">{one.label}</span><span className="block text-[12px] text-muted">{one.hint}</span></span>
              {one.id === model && <Check size={15} className="shrink-0 text-accent" />}
            </button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** What an assistant is told. One that comes with the app can go back to how it was; one of the user's own can be deleted. */
export function AssistantEditor({ assistant, open, onClose, onSaved }: { assistant: AiAssistant | null; open: boolean; onClose: () => void; onSaved?: (id: string) => void }) {
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (!open) return;
    setName(assistant?.name ?? "");
    setInstructions(assistant?.instructions ?? "");
    setProblem("");
  }, [open, assistant]);
  const bridge = window.tt?.ai;
  const act = async (work: () => Promise<unknown>) => {
    try { await work(); onClose(); } catch (failure) { setProblem(messageOf(failure)); }
  };
  const quiet = "focus-ring inline-flex items-center gap-1.5 rounded-[10px] px-3 py-2 text-[13px] text-muted hover:bg-surface";
  return (
    <Modal
      open={open}
      wide
      title={!assistant ? "New assistant" : assistant.builtIn ? `${assistant.name}: instructions` : assistant.name}
      submit={assistant ? "Save" : "Create"}
      disabled={!instructions.trim() || (!assistant?.builtIn && !name.trim())}
      problem={problem}
      onClose={onClose}
      onSubmit={() => void act(async () => { const id = await bridge!.saveAssistant({ id: assistant?.id, name, instructions }); onSaved?.(id); })}
      aside={assistant?.builtIn
        ? assistant.changed && <button type="button" className={`${quiet} hover:text-ink`} onClick={() => void act(() => bridge!.saveAssistant({ id: assistant.id, instructions: "" }))}><RotateCcw size={14} /> Use the original</button>
        : assistant && <button type="button" className={`${quiet} hover:text-urgent`} onClick={() => void act(() => bridge!.removeAssistant(assistant.id))}><Trash2 size={14} /> Delete</button>}
    >
      {!assistant?.builtIn && <ModalField label="Name"><input className="input" value={name} maxLength={60} placeholder="Email writer" onChange={(event) => setName(event.target.value)} autoFocus /></ModalField>}
      <ModalField label="Instructions"><textarea className="input scroll-smooth-ui resize-none !leading-relaxed" rows={14} maxLength={20_000} value={instructions} placeholder="Write short, polite emails to customers. Always end with a clear next step." onChange={(event) => setInstructions(event.target.value)} /></ModalField>
    </Modal>
  );
}
