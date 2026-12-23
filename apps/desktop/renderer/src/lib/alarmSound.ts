import type { AlarmSound } from "../../../electron/src/alarmTime";

/** One note: pitch, when it starts, how long it lasts and how loud it is. */
type Note = [hertz: number, at: number, length: number, level?: number];
type Tune = { wave: OscillatorType; /** Seconds until it repeats. */ every: number; /** A bell has a sharp start and a long end. */ bell: boolean; notes: Note[] };

const TUNES: Record<AlarmSound, Tune> = {
  chime: { wave: "sine", every: 2.6, bell: true, notes: [[659, 0, 1.4], [784, 0.22, 1.4], [988, 0.44, 1.8], [1319, 0.66, 1.8, 0.7]] },
  bells: { wave: "triangle", every: 2, bell: true, notes: [[880, 0, 1.1], [1760, 0, 0.6, 0.3], [698, 0.5, 1.3], [1396, 0.5, 0.7, 0.3], [880, 1, 1], [1760, 1, 0.5, 0.3]] },
  marimba: { wave: "sine", every: 1.92, bell: true, notes: [[523, 0, 0.4], [659, 0.16, 0.4], [784, 0.32, 0.4], [1047, 0.48, 0.5], [784, 0.8, 0.4], [1047, 0.96, 0.6]] },
  digital: { wave: "square", every: 1, bell: false, notes: [[1976, 0, 0.07, 0.45], [1976, 0.13, 0.07, 0.45], [1976, 0.26, 0.07, 0.45], [1976, 0.39, 0.07, 0.45]] },
  beacon: { wave: "sawtooth", every: 1.4, bell: false, notes: [[622, 0, 0.32, 0.5], [831, 0.36, 0.32, 0.5]] }
};
export const SOUND_NAMES: Record<AlarmSound, string> = { chime: "Chime", bells: "Bells", marimba: "Marimba", digital: "Digital", beacon: "Beacon" };

/** How long a gradual alarm takes to reach its full volume. */
const RISE_SECONDS = 30;

/** Plays an alarm sound until the returned function is called. `rounds` ends it by itself, for a preview. */
export function playAlarm(sound: AlarmSound, volume: number, { gradual = false, rounds = Infinity }: { gradual?: boolean; rounds?: number } = {}) {
  const tune = TUNES[sound] ?? TUNES.chime;
  const context = new AudioContext();
  const master = context.createGain();
  // Loudness is heard in steps, not in a straight line.
  const full = Math.max(0.0025, (volume / 100) ** 2 * 0.6);
  master.gain.setValueAtTime(gradual ? full * 0.06 : full, context.currentTime);
  if (gradual) master.gain.exponentialRampToValueAtTime(full, context.currentTime + RISE_SECONDS);
  master.connect(context.destination);
  let next = context.currentTime + 0.05;
  let played = 0;
  let closed = false;
  // Notes are laid down a little ahead, so a busy page does not make the sound stumble.
  const fill = () => {
    while (played < rounds && next < context.currentTime + 1.5) {
      for (const note of tune.notes) ring(context, master, tune, note, next);
      next += tune.every;
      played += 1;
    }
    if (played >= rounds && context.currentTime > next + 0.5) stop();
  };
  const timer = window.setInterval(fill, 250);
  const stop = () => {
    if (closed) return;
    closed = true;
    window.clearInterval(timer);
    void context.close();
  };
  void context.resume();
  fill();
  return stop;
}

function ring(context: AudioContext, out: AudioNode, tune: Tune, [hertz, at, length, level = 1]: Note, start: number) {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  const from = start + at;
  oscillator.type = tune.wave;
  oscillator.frequency.value = hertz;
  gain.gain.setValueAtTime(0.0001, from);
  gain.gain.exponentialRampToValueAtTime(level, from + 0.012);
  if (tune.bell) gain.gain.exponentialRampToValueAtTime(0.0001, from + length);
  else {
    gain.gain.setValueAtTime(level, from + length - 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, from + length);
  }
  oscillator.connect(gain).connect(out);
  oscillator.start(from);
  oscillator.stop(from + length + 0.05);
}
