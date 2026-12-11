/** Sound for the transcriber: what the microphone or the computer plays, as 16 kHz mono. */

export const LISTEN_RATE = 16000;
export type ListenSource = "mic" | "system" | "both";
export type Listening = { close: () => void };

/**
 * Opens the chosen sources and calls `onSamples` with a tenth of a second of sound at a time.
 * `onLost` is called when a source goes away, for example an unplugged microphone.
 */
export async function openListening(source: ListenSource, micDeviceId: string, onSamples: (samples: Float32Array) => void, onLost: (message: string) => void): Promise<Listening> {
  const streams: MediaStream[] = [];
  const context = new AudioContext({ sampleRate: LISTEN_RATE });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    for (const stream of streams) for (const track of stream.getTracks()) track.stop();
    void context.close().catch(() => undefined);
  };
  try {
    await context.audioWorklet.addModule(new URL("listen-worklet.js", document.baseURI).href);
    // One channel in: the sources are mixed down to mono on the way.
    const tap = new AudioWorkletNode(context, "tt-listen", { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit", channelInterpretation: "speakers" });
    tap.port.onmessage = (event) => { if (!closed) onSamples(event.data as Float32Array); };
    const connect = (stream: MediaStream, lost: string) => {
      streams.push(stream);
      context.createMediaStreamSource(stream).connect(tap);
      for (const track of stream.getAudioTracks()) track.addEventListener("ended", () => { if (!closed) onLost(lost); });
    };
    let problem = "";
    if (source !== "system") {
      const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      const mic = await navigator.mediaDevices
        .getUserMedia({ audio: micDeviceId ? { ...audio, deviceId: { exact: micDeviceId } } : audio })
        // The chosen microphone may be gone: fall back to the default one.
        .catch(() => (micDeviceId ? navigator.mediaDevices.getUserMedia({ audio }) : Promise.reject(new Error("no microphone"))))
        .catch(() => null);
      if (mic) connect(mic, "The microphone went away");
      else problem = "No microphone was found";
    }
    if (source !== "mic") {
      const shared = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }).catch(() => null);
      const sound = shared?.getAudioTracks() ?? [];
      // Only the sound is wanted; the picture that comes with it is switched off.
      for (const track of shared?.getVideoTracks() ?? []) track.stop();
      if (sound.length) connect(new MediaStream(sound), "The computer sound went away");
      else problem = problem || "The computer sound couldn't be opened";
    }
    if (!streams.length) throw new Error(problem || "Nothing to listen to");
    await context.resume();
    return { close };
  } catch (error) {
    close();
    throw error;
  }
}

/** The sound of a recording as 16 kHz mono samples. */
export async function decodeSpeech(url: string): Promise<Float32Array> {
  const data = await (await fetch(url)).arrayBuffer();
  // Decoding into a 16 kHz context resamples on the way.
  const decoded = await new OfflineAudioContext(1, 1, LISTEN_RATE).decodeAudioData(data);
  return mixDown(Array.from({ length: decoded.numberOfChannels }, (_unused, index) => decoded.getChannelData(index)));
}

export function mixDown(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0];
  const out = new Float32Array(channels[0].length);
  for (const channel of channels) for (let i = 0; i < out.length; i++) out[i] += channel[i] / channels.length;
  return out;
}
