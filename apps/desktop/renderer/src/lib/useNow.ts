import { useEffect, useState } from "react";

const floor = (step: number) => Math.floor(Date.now() / step) * step;

/** The time now, rounded down to `step`. The page is drawn again only when that changes. */
export function useNow(step = 60_000) {
  const [now, setNow] = useState(() => floor(step));
  useEffect(() => {
    const tick = () => setNow(floor(step));
    tick();
    const timer = window.setInterval(tick, Math.min(step, 1000));
    return () => window.clearInterval(timer);
  }, [step]);
  return now;
}
