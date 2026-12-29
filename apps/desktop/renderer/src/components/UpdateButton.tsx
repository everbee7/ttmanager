import { Download } from "lucide-react";
import { updateNow, useUpdate } from "@/lib/useUpdate";

/** In the top bar while there is a newer version. */
export function UpdateButton() {
  const status = useUpdate();
  if (!status || status.kind === "dev" || !["available", "downloading", "ready"].includes(status.state)) return null;
  const loading = status.state === "downloading";
  return (
    <button className="focus-ring inline-flex h-9 items-center gap-2 rounded-[10px] bg-accent px-3 text-[13px] font-medium text-surface hover:opacity-90 disabled:opacity-60" disabled={loading} title={`Update to ${status.latest}`} onClick={() => void updateNow()}>
      <Download size={15} />
      <span className="tabular-nums">{loading ? `${Math.round(status.progress * 100)}%` : `Update ${status.latest}`}</span>
    </button>
  );
}
