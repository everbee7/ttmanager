type Tint = [red: number, green: number, blue: number, alpha: number];
type Tone = { base: [hue: number, saturation: number, lightness: number]; left: Tint; right: Tint; low: Tint; stars: number };

export type Sky = {
  body: "sun" | "moon";
  /** How far along its way it is, from rising (0) to setting (1). */
  way: number;
  /** How high it stands: 0 at the horizon, 1 at its highest. */
  height: number;
  /** How well stars are seen, 0 to 1. */
  stars: number;
  /** The colours, as CSS variables. */
  css: Record<`--sky-${string}`, string>;
};

const SUNRISE = 6;
const SUNSET = 20;

const NIGHT: Tone = { base: [234, 44, 3.5], left: [92, 80, 226, 0.15], right: [40, 100, 196, 0.12], low: [108, 62, 190, 0.11], stars: 1 };
const DAWN: Tone = { base: [244, 36, 4.5], left: [128, 92, 226, 0.16], right: [238, 132, 112, 0.11], low: [206, 92, 150, 0.1], stars: 0.25 };
const DAY: Tone = { base: [226, 42, 5], left: [62, 122, 240, 0.15], right: [46, 176, 220, 0.13], low: [92, 100, 232, 0.1], stars: 0 };
const DUSK: Tone = { base: [250, 38, 4.5], left: [132, 74, 214, 0.17], right: [240, 124, 74, 0.11], low: [214, 84, 160, 0.12], stars: 0.2 };

/** The colours at these hours; in between they blend. */
const KEYS: [hour: number, tone: Tone][] = [[0, NIGHT], [4.5, NIGHT], [6.5, DAWN], [9, DAY], [16, DAY], [19, DUSK], [21.5, NIGHT], [24, NIGHT]];

const mix = (from: number, to: number, part: number) => from + (to - from) * part;
const mixAll = <T extends number[]>(from: T, to: T, part: number) => from.map((value, index) => mix(value, to[index], part)) as T;
const tint = ([red, green, blue, alpha]: Tint) => `rgb(${Math.round(red)} ${Math.round(green)} ${Math.round(blue)} / ${alpha.toFixed(3)})`;

/** The sky at an hour of the day (0 to 24, with a fraction). Always dark enough for light text. */
export function skyAt(hour: number): Sky {
  const at = ((hour % 24) + 24) % 24;
  const next = KEYS.findIndex(([key]) => key > at);
  const [fromHour, from] = KEYS[next - 1];
  const [toHour, to] = KEYS[next];
  const part = (at - fromHour) / (toHour - fromHour);
  const [hue, saturation, lightness] = mixAll(from.base, to.base, part);
  const day = at >= SUNRISE && at < SUNSET;
  const way = day ? (at - SUNRISE) / (SUNSET - SUNRISE) : ((at - SUNSET + 24) % 24) / (24 - SUNSET + SUNRISE);
  const height = 4 * way * (1 - way);
  const glow: Tint = day ? [255, 206, 138, 0.03 + 0.07 * height] : [186, 202, 255, 0.03 + 0.05 * height];
  return {
    body: day ? "sun" : "moon",
    way,
    height,
    stars: mix(from.stars, to.stars, part),
    css: {
      "--sky-base": `hsl(${hue.toFixed(1)} ${saturation.toFixed(1)}% ${lightness.toFixed(1)}%)`,
      "--sky-left": tint(mixAll(from.left, to.left, part)),
      "--sky-right": tint(mixAll(from.right, to.right, part)),
      "--sky-low": tint(mixAll(from.low, to.low, part)),
      "--sky-glow": tint(glow),
      "--sky-x": `${(34 + way * 48).toFixed(1)}%`
    }
  };
}

/** The hour of the day in a time zone, with a fraction. */
export function hourIn(at: number, zone?: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone || undefined, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(at);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return read("hour") + read("minute") / 60;
}

const NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);
const MONTH = 29.530588853 * 86_400_000;

/** How far the moon is between one new moon (0) and the next (1); 0.5 is full. */
export function moonAge(at: number) {
  return (((at - NEW_MOON) % MONTH) + MONTH) % MONTH / MONTH;
}

/** The lit part of the moon as an SVG path in a circle of radius 10 around 0,0, seen from the north. */
export function moonPath(age: number) {
  const waxing = age < 0.5;
  const bulge = Math.cos(age * 2 * Math.PI) * 10;
  const outer = waxing ? 1 : 0;
  const inner = waxing === bulge > 0 ? 0 : 1;
  return `M0 -10A10 10 0 0 ${outer} 0 10A${Math.abs(bulge).toFixed(2)} 10 0 0 ${inner} 0 -10Z`;
}
