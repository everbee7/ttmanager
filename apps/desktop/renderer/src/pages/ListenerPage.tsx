import { useEffect } from "react";
import type { ListenCommand } from "@/global";
import { decodeSpeech, openListening, type Listening } from "@/lib/listenEngine";

/**
 * A window nobody sees. It opens the microphone or the computer's sound for the transcriber
 * and passes the sound on, and it reads the sound out of a recording.
 */
export function ListenerPage() {
  useEffect(() => {
    const found = window.tt?.transcriber;
    if (!found) return;
    const bridge = found;
    let current: Listening | null = null;
    let turn = 0;

    async function apply(command: ListenCommand) {
      if (command.type === "decode") {
        try {
          bridge.fileAudio({ job: command.job, samples: await decodeSpeech(command.url) });
        } catch {
          bridge.fileAudio({ job: command.job, error: "That recording has no sound that can be read" });
        }
        return;
      }
      const mine = ++turn;
      current?.close();
      current = null;
      if (!command.active) return;
      try {
        const opened = await openListening(command.source, command.micDeviceId, bridge.audio, (message) => { if (mine === turn) bridge.listenError(message); });
        if (mine === turn) current = opened;
        else opened.close();
      } catch (error) {
        if (mine === turn) bridge.listenError(error instanceof Error ? error.message : String(error));
      }
    }

    const off = bridge.onListen((command) => void apply(command));
    void bridge.listenReady().then((command) => { if (command) void apply(command); }).catch(() => undefined);
    return () => {
      off();
      turn += 1;
      current?.close();
    };
  }, []);
  return null;
}
