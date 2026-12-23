import { create } from "zustand";

export type ToastTone = "ok" | "error";
export type ToastAction = { label: string; run: () => void };
export type ToastItem = { id: number; text: string; tone: ToastTone; action?: ToastAction };

type ToastState = { items: ToastItem[]; push: (text: string, tone: ToastTone, action?: ToastAction) => void; dismiss: (id: number) => void };

let nextId = 0;

export const useToasts = create<ToastState>((set, get) => ({
  items: [],
  push: (text, tone, action) => {
    const id = ++nextId;
    // Three at most: older ones make room.
    set((state) => ({ items: [...state.items.slice(-2), { id, text, tone, action }] }));
    window.setTimeout(() => get().dismiss(id), action ? 8000 : tone === "error" ? 6000 : 2600);
  },
  dismiss: (id) => set((state) => ({ items: state.items.filter((item) => item.id !== id) }))
}));

/** A short message at the bottom of the window. Errors stay longer, and so does one with something to press. */
export function toast(text: string, tone: ToastTone = "ok", action?: ToastAction) {
  useToasts.getState().push(text, tone, action);
}

/** What went wrong, in the service's words, as a sentence. */
export function messageOf(failure: unknown) {
  const text = failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "").trim() : "";
  return text ? text[0].toUpperCase() + text.slice(1) : "Something went wrong";
}
