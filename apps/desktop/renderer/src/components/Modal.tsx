import * as Dialog from "@radix-ui/react-dialog";
import type { ReactNode } from "react";

/** A small form in the middle of the window. Enter sends it, Esc closes it. */
export function Modal({ open, title, onClose, onSubmit, submit, disabled, problem, wide, aside, children }: { open: boolean; title: string; onClose: () => void; onSubmit?: () => void; submit?: string; disabled?: boolean; problem?: string; wide?: boolean; /** At the left end of the buttons. */ aside?: ReactNode; children: ReactNode }) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-[60] bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content aria-describedby={undefined} className={`anim-dialog fixed left-1/2 top-1/2 z-[61] ${wide ? "w-[640px]" : "w-[400px]"} max-w-[calc(100vw-40px)] -translate-x-1/2 -translate-y-1/2 rounded-[16px] border border-line bg-panel p-5 shadow-[0_24px_60px_rgba(0,0,0,.45)]`}>
          <form onSubmit={(event) => { event.preventDefault(); if (!disabled) onSubmit?.(); }}>
            <Dialog.Title className="mb-4 text-[16px] font-semibold">{title}</Dialog.Title>
            <div className="space-y-3">{children}</div>
            {problem && <div className="mt-3 text-[12px] text-urgent" role="alert">{problem}</div>}
            <div className="mt-5 flex items-center justify-end gap-2">
              {aside && <div className="mr-auto">{aside}</div>}
              <button type="button" className="focus-ring rounded-[10px] px-3 py-2 text-[13px] text-muted hover:bg-surface hover:text-ink" onClick={onClose}>{submit ? "Cancel" : "Close"}</button>
              {submit && <button className="focus-ring rounded-[10px] bg-accent px-4 py-2 text-[13px] font-semibold text-surface hover:brightness-110 disabled:opacity-40" disabled={disabled}>{submit}</button>}
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ModalField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-[12px] text-muted"><span className="mb-1 block">{label}</span>{children}</label>;
}
