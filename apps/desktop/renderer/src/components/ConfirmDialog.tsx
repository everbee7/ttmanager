import { useEffect, useRef } from "react";
import * as Dialog from "@radix-ui/react-dialog";

export type ConfirmChoice = { label: string; tone?: "plain" | "danger" | "accent"; onPick: () => void };

type Props = {
  open: boolean;
  title: string;
  detail?: string;
  choices: ConfirmChoice[];
  onCancel: () => void;
  /** Nothing brings it back: Enter then cancels, and the answer has to be clicked. */
  careful?: boolean;
};

const tones: Record<NonNullable<ConfirmChoice["tone"]>, string> = {
  plain: "border border-line hover:bg-surface",
  danger: "bg-urgent font-semibold text-white hover:brightness-110",
  accent: "bg-accent font-semibold text-surface hover:brightness-110"
};

/** A small question in the middle of the window, with one button per answer. Enter takes the first, Esc cancels. */
export function ConfirmDialog({ open, onCancel, ...asked }: Props) {
  // While it fades out it keeps showing the question that was asked.
  const last = useRef(asked);
  if (open) last.current = asked;
  const { title, detail, choices, careful } = last.current;
  // A menu that closes as the question opens takes the focus back to its button. Enter answers all the same.
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || content.current?.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !last.current.careful) last.current.choices[0]?.onPick();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);
  const cancel = <button type="button" className="focus-ring inline-flex items-center gap-2 rounded-[10px] px-3 py-2 text-[13px] text-muted transition hover:bg-surface hover:text-ink" onClick={onCancel} autoFocus={careful}>Cancel</button>;
  // The first answer stands at the right end, where the eye ends up.
  const answers = choices.map((choice, index) => (
    <button key={choice.label} type="button" className={`focus-ring inline-flex items-center justify-center gap-2 rounded-[10px] px-3 py-2 text-[13px] transition ${tones[choice.tone ?? "plain"]}`} onClick={choice.onPick} autoFocus={!careful && index === 0}>
      {choice.label}
    </button>
  )).reverse();
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-[70] bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content
          ref={content}
          aria-describedby={undefined}
          className="anim-dialog fixed left-1/2 top-1/2 z-[71] w-[420px] max-w-[calc(100vw-40px)] -translate-x-1/2 -translate-y-1/2 rounded-[16px] border border-line bg-panel p-5 shadow-[0_24px_60px_rgba(0,0,0,.45)]"
          // Enter still held down from opening the question must not answer it.
          onKeyDown={(event) => { if (event.key === "Enter" && event.repeat) event.preventDefault(); }}
        >
          <Dialog.Title className="break-words text-[16px] font-semibold">{title}</Dialog.Title>
          {detail && <p className="mt-1.5 line-clamp-4 break-words text-[13px] text-muted">{detail}</p>}
          <div className="mt-5 flex flex-wrap justify-end gap-2">{cancel}{answers}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
