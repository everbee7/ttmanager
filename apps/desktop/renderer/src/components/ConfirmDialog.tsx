import { useRef } from "react";
import * as Dialog from "@radix-ui/react-dialog";

export type ConfirmChoice = { label: string; tone?: "plain" | "danger" | "accent"; onPick: () => void };

type Props = {
  open: boolean;
  title: string;
  detail?: string;
  choices: ConfirmChoice[];
  onCancel: () => void;
};

const tones: Record<NonNullable<ConfirmChoice["tone"]>, string> = {
  plain: "border border-line hover:bg-surface",
  danger: "bg-urgent font-semibold text-white hover:brightness-110",
  accent: "bg-accent font-semibold text-surface hover:brightness-110"
};

/** A small question in the middle of the window, with one button per answer. */
export function ConfirmDialog({ open, onCancel, ...asked }: Props) {
  // While it fades out it keeps showing the question that was asked.
  const last = useRef(asked);
  if (open) last.current = asked;
  const { title, detail, choices } = last.current;
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-[70] bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content aria-describedby={undefined} className="anim-dialog fixed left-1/2 top-1/2 z-[71] w-[400px] max-w-[calc(100vw-40px)] -translate-x-1/2 -translate-y-1/2 rounded-[16px] border border-line bg-panel p-5 shadow-[0_24px_60px_rgba(0,0,0,.45)]">
          <Dialog.Title className="break-words text-[16px] font-semibold">{title}</Dialog.Title>
          {detail && <p className="mt-1.5 break-words text-[13px] text-muted">{detail}</p>}
          <div className={`mt-5 gap-2 ${choices.length > 1 ? "grid" : "flex justify-end"}`} style={choices.length > 1 ? { gridTemplateColumns: `repeat(${choices.length}, minmax(0, 1fr))` } : undefined}>
            {choices.map((choice) => (
              <button key={choice.label} type="button" className={`focus-ring rounded-[10px] px-3 py-2 text-[13px] transition ${tones[choice.tone ?? "plain"]}`} onClick={choice.onPick}>{choice.label}</button>
            ))}
          </div>
          <div className="mt-2 flex justify-end">
            <button type="button" className="focus-ring rounded-[10px] px-3 py-2 text-[13px] text-muted transition hover:bg-surface hover:text-ink" onClick={onCancel} autoFocus>Cancel</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
