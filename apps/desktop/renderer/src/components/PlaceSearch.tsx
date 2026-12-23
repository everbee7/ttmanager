import { Clock3, MapPin, Search, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { clockText, findPlaces, parsePlaceQuery, shortZone, type Place } from "@/lib/worldClock";

type Props = {
  placeholder: string;
  label: string;
  hours24: boolean;
  onPick: (place: Place) => void;
  /** Also takes a time, like "3pm" or "9:30 in Tokyo". `place` is null for the clock at the top. */
  onTime?: (time: string, place: Place | null) => void;
  /** The name of the clock at the top. */
  home?: string;
  autoFocus?: boolean;
  /** The results push down what follows instead of lying over it. */
  inline?: boolean;
  className?: string;
};

type Found = { key: string; title: string; detail: string; time?: string; place: Place | null };

const spoken = (time: string, hours24: boolean) => {
  const { clock, half } = clockText(Date.parse(`2026-01-01T${time}:00Z`), "UTC", hours24);
  return half ? `${clock} ${half}` : clock;
};

/** Finds a city or a time zone while typing. Enter takes the marked one. */
export function PlaceSearch({ placeholder, label, hours24, onPick, onTime, home, autoFocus, inline, className }: Props) {
  const [text, setText] = useState("");
  const [marked, setMarked] = useState(0);
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const found = useMemo<Found[]>(() => {
    const asked = onTime ? parsePlaceQuery(text) : null;
    if (asked) {
      if (!asked.place) return [{ key: "time", title: spoken(asked.time, hours24), detail: home ?? "", time: asked.time, place: null }];
      return findPlaces(asked.place, 5).map((place) => ({ key: `${place.name}${place.zone}`, title: `${spoken(asked.time, hours24)} in ${place.name}`, detail: place.country, time: asked.time, place }));
    }
    return findPlaces(text).map((place) => ({ key: `${place.name}${place.zone}`, title: place.name, detail: place.country, place }));
  }, [text, hours24, home, onTime]);
  const shown = open && text.trim() !== "";

  function take(item: Found | undefined) {
    if (!item) return;
    if (item.time) onTime?.(item.time, item.place);
    else if (item.place) onPick(item.place);
    setText("");
    setMarked(0);
    setOpen(false);
  }

  return (
    <div className={`relative ${className ?? ""}`}>
      <div className="flex h-10 items-center gap-2.5 rounded-[10px] border border-line bg-surface px-3 text-muted transition focus-within:border-accent">
        <Search size={16} className="shrink-0" />
        <input
          ref={inputRef}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none"
          value={text}
          placeholder={placeholder}
          aria-label={label}
          role="combobox"
          aria-expanded={shown}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={(event) => { setText(event.target.value); setMarked(0); setOpen(true); }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (found.length) setMarked((current) => (current + (event.key === "ArrowDown" ? 1 : found.length - 1)) % found.length);
            } else if (event.key === "Enter") {
              event.preventDefault();
              take(found[marked]);
            } else if (event.key === "Escape" && text) {
              event.preventDefault();
              event.stopPropagation();
              setText("");
            }
          }}
        />
        {text && <button type="button" className="focus-ring -mr-1 rounded p-0.5 hover:text-ink" onMouseDown={(event) => event.preventDefault()} onClick={() => { setText(""); inputRef.current?.focus(); }} aria-label="Clear"><X size={15} /></button>}
      </div>
      {shown && (
        <div className={inline ? "mt-1.5" : "anim-fade absolute inset-x-0 top-full glass-solid z-30 mt-1.5 overflow-hidden rounded-[12px] border border-line bg-panel p-1 shadow-[0_18px_44px_rgba(0,0,0,.5)]"} role="listbox" aria-label={label} onMouseDown={(event) => event.preventDefault()}>
          {found.map((item, index) => (
            <button key={item.key} type="button" role="option" aria-selected={index === marked} tabIndex={-1} className={`flex w-full items-center gap-3 rounded-[9px] px-2.5 py-2 text-left text-[13px] ${index === marked ? "bg-surface" : ""}`} onMouseMove={() => setMarked(index)} onClick={() => take(item)}>
              {item.time ? <Clock3 size={15} className="shrink-0 text-accent" /> : <MapPin size={15} className="shrink-0 text-muted" />}
              <span className="min-w-0 flex-1 truncate"><span className="font-medium">{item.title}</span> <span className="text-muted">{item.detail}</span></span>
              {!item.time && item.place && <span className="shrink-0 tabular-nums text-muted">{shortZone(item.place.zone, Date.now())} · {Object.values(clockText(Date.now(), item.place.zone, hours24)).filter(Boolean).join(" ")}</span>}
            </button>
          ))}
          {!found.length && <div className="px-2.5 py-2 text-[13px] text-muted">No matches</div>}
        </div>
      )}
    </div>
  );
}
