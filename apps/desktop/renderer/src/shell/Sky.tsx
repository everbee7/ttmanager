import { useLayoutEffect, useMemo } from "react";
import { hourIn, moonAge, moonPath, skyAt } from "@/lib/sky";
import { useNow } from "@/lib/useNow";
import { clockText } from "@/lib/worldClock";

/** Colours the whole window by the time of day. */
export function useSky(zone?: string) {
  const now = useNow();
  const hour = hourIn(now, zone);
  const sky = useMemo(() => skyAt(hour), [hour]);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add("app-glass");
    for (const [name, value] of Object.entries(sky.css)) root.style.setProperty(name, value);
  }, [sky]);
  return { sky, now };
}

/** Places of the stars, in percent, with a size. */
const STARS = [[4, 30, 1], [9, 68, 1.5], [15, 22, 1.5], [21, 52, 1], [27, 76, 1], [33, 34, 1], [38, 14, 1.5], [44, 60, 1], [51, 40, 1], [57, 78, 1.5], [63, 18, 1], [69, 48, 1.5], [75, 70, 1], [81, 28, 1], [87, 58, 1], [92, 16, 1.5], [97, 44, 1]];

/** The strip of sky in the top bar: the sun by day and the moon by night, on their way from left to right. */
export function SkyStrip({ sky, now }: ReturnType<typeof useSky>) {
  return (
    <div className="pointer-events-none relative mx-6 h-full min-w-0 flex-1" aria-hidden="true" data-sky={sky.body}>
      {sky.stars > 0 && STARS.map(([x, y, size]) => <i key={x} className="absolute rounded-full bg-white" style={{ left: `${x}%`, top: `${y}%`, width: size, height: size, opacity: sky.stars * (size > 1 ? 0.6 : 0.35) }} />)}
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
        <path d="M0 74Q50 -18 100 74" fill="none" stroke="rgb(255 255 255 / .16)" strokeWidth={1} strokeDasharray="2 5" vectorEffect="non-scaling-stroke" />
      </svg>
      <svg className="sky-body absolute h-[26px] w-[26px] -translate-x-1/2 -translate-y-1/2" viewBox="-13 -13 26 26" style={{ left: `${sky.way * 100}%`, top: `${74 - 46 * sky.height}%` }}>
        {sky.body === "sun" ? (
          <>
            <defs><radialGradient id="sky-sun" cx="40%" cy="35%"><stop offset="0" stopColor="#fff3cf" /><stop offset="1" stopColor="#ffb547" /></radialGradient></defs>
            <circle r={8.5} fill="url(#sky-sun)" />
          </>
        ) : (
          <>
            <circle r={10} fill="rgb(200 210 255 / .14)" />
            <path d={moonPath(moonAge(now))} fill="#e8ecff" />
          </>
        )}
      </svg>
    </div>
  );
}

/** The time in the app's time zone. */
export function TopClock({ now, zone, hours24 }: { now: number; zone: string; hours24: boolean }) {
  const { clock, half } = clockText(now, zone, hours24);
  return (
    <div className="text-right leading-tight">
      <div className="text-[13px] font-semibold tabular-nums">{clock} {half}</div>
      <div className="text-[11px] text-muted">{zone.split("/").at(-1)?.replace(/_/g, " ")}</div>
    </div>
  );
}
