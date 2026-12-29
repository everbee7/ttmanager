import { useEffect, useState } from "react";
import type { UpdateStatus } from "@shared/contracts";
import { toast } from "@/lib/toast";

/** How this copy stands against the newest version, kept current by the main process. */
export function useUpdate() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    const bridge = window.tt?.updates;
    if (!bridge) return;
    let pushed = false;
    const off = bridge.onStatus((next) => {
      pushed = true;
      // A look at the server now and then must not make the button blink.
      setStatus((before) => (next.state === "checking" && before ? before : next));
    });
    void bridge.status().then((next) => { if (!pushed) setStatus(next); }).catch(() => undefined);
    return off;
  }, []);
  return status;
}

/** Fetches the new version when that has not happened yet, then restarts into it. */
export async function updateNow() {
  const bridge = window.tt?.updates;
  if (!bridge) return;
  try {
    let status = await bridge.status();
    if (status.state !== "ready") status = await bridge.download();
    // A look that was already under way may have ended without fetching.
    if (status.state === "available") status = await bridge.download();
    const problem = status.state === "ready" ? await bridge.install() : status.message || "Can't reach the update server";
    if (problem) toast(problem, "error");
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), "error");
  }
}
