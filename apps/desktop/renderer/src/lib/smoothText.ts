import { useEffect, useRef, useState } from "react";

/** How many more letters to show after `ms`: the further behind, the faster, so it flows evenly and still keeps up. */
export function nextLength(shown: number, target: string, ms: number, live: boolean) {
  const behind = target.length - shown;
  if (behind <= 0) return target.length;
  let next = Math.min(target.length, shown + Math.max(1, Math.round(ms * Math.max(0.04, behind / (live ? 320 : 160)))));
  // Never half of an emoji.
  const code = target.charCodeAt(next - 1);
  if (code >= 0xd800 && code <= 0xdbff && next < target.length) next++;
  return next;
}

/**
 * Text arrives in lumps; this lets it flow. What is there when the page opens shows at once,
 * and what comes later is written out letter by letter.
 */
export function useSmoothText(target: string, live: boolean) {
  const [shown, setShown] = useState(target.length);
  const place = useRef(target.length);
  const goal = useRef({ target, live });
  goal.current = { target, live };
  // A new answer in the place of an old one starts over.
  if (place.current > target.length) place.current = target.length;
  const behind = place.current < target.length;
  useEffect(() => {
    if (!behind) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      place.current = goal.current.target.length;
      return setShown(place.current);
    }
    let frame = 0;
    let before = performance.now();
    const step = (now: number) => {
      const next = nextLength(place.current, goal.current.target, Math.min(100, now - before), goal.current.live);
      before = now;
      place.current = next;
      setShown(next);
      if (next < goal.current.target.length) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [behind]);
  const length = Math.min(shown, place.current, target.length);
  return { text: target.slice(0, length), writing: length < target.length };
}
