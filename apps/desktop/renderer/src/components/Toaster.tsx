import { AlertCircle, Check } from "lucide-react";
import { useToasts } from "@/lib/toast";

/** Shows the app's toasts. Mounted once, in the shell. */
export function Toaster() {
  const items = useToasts((state) => state.items);
  const dismiss = useToasts((state) => state.dismiss);
  return (
    <div className="pointer-events-none fixed bottom-12 left-1/2 z-[95] flex -translate-x-1/2 flex-col items-center gap-2" aria-live="polite">
      {items.map((item) => (
        <div
          key={item.id}
          className={`anim-rise pointer-events-auto flex max-w-[460px] cursor-default items-center gap-2 rounded-full border px-4 py-2 text-left text-[13px] font-medium shadow-[0_10px_30px_rgba(0,0,0,.4)] ${item.tone === "error" ? "border-urgent/50 bg-[hsl(2_60%_16%)] text-[hsl(2_90%_86%)]" : "border-line bg-panel text-ink"}`}
          role={item.tone === "error" ? "alert" : "status"}
          onClick={() => dismiss(item.id)}
        >
          {item.tone === "error" ? <AlertCircle size={15} className="shrink-0" /> : <Check size={15} className="shrink-0 text-accent" />}
          <span className="min-w-0 break-words">{item.text}</span>
          {item.action && <button type="button" className="focus-ring -my-1 -mr-2 ml-1 shrink-0 rounded-full px-3 py-1 font-semibold text-accent transition hover:bg-accent/15" onClick={() => item.action?.run()}>{item.action.label}</button>}
        </div>
      ))}
    </div>
  );
}
