import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { NOTE_COLORS } from "@shared/contracts";
import { paperFromHue, paperOf, toPaper } from "@/lib/notes";

const KEY = "tt.noteColors";
const MAX_OWN = 18;

function read(): string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.map(String).filter((color) => /^#[0-9a-f]{6}$/i.test(color)).slice(0, MAX_OWN) : [];
  } catch {
    return [];
  }
}

/** The user's own paper colours. Kept on this computer and shared by every window of the app. */
function useOwnColors() {
  const [colors, setColors] = useState(read);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === KEY) setColors(read()); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const save = (next: string[]) => {
    setColors(next);
    try { window.localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* It still holds until the window closes. */ }
  };
  return {
    colors,
    add: (color: string) => save([...colors.filter((one) => one.toLowerCase() !== color.toLowerCase()), color].slice(-MAX_OWN)),
    remove: (color: string) => save(colors.filter((one) => one !== color))
  };
}

type Props = { value: string; onPick: (color: string) => void };

/** The paper colours a note can have: the ready-made ones, the user's own, and a way to make another. */
export function NoteColorPicker({ value, onPick }: Props) {
  const own = useOwnColors();
  const [making, setMaking] = useState(false);
  const [hue, setHue] = useState(200);
  const [hex, setHex] = useState("");
  const typed = /^#?[0-9a-f]{6}$/i.test(hex.trim()) ? toPaper(`#${hex.trim().replace(/^#/, "")}`) : null;
  const fresh = typed ?? paperFromHue(hue);
  const swatch = (color: string, label: string, mine: boolean) => (
    <button
      key={color}
      type="button"
      className={`h-[20px] w-[20px] rounded-full border outline-none transition hover:scale-110 focus-visible:ring-2 focus-visible:ring-black/50 ${value.toLowerCase() === color.toLowerCase() ? "border-black/70 ring-2 ring-black/35" : "border-black/20"}`}
      style={{ background: paperOf(color).paper }}
      title={mine ? `${label} (right-click to remove)` : label}
      aria-label={label}
      aria-pressed={value === color}
      onClick={() => onPick(color)}
      onContextMenu={mine ? (event) => { event.preventDefault(); own.remove(color); } : undefined}
    />
  );
  // A colour a note already has is offered even when it is not among the saved ones.
  const stray = /^#/.test(value) && !own.colors.some((color) => color.toLowerCase() === value.toLowerCase()) ? [value] : [];
  return (
    <div className="px-2.5 py-2" role="group" aria-label="Color">
      <div className="grid grid-cols-8 gap-x-[7px] gap-y-[7px]">
        {NOTE_COLORS.map((color) => swatch(color, paperOf(color).label, false))}
        {[...own.colors, ...stray].map((color) => swatch(color, color.toUpperCase(), own.colors.includes(color)))}
        <button
          type="button"
          className={`inline-flex h-[20px] w-[20px] items-center justify-center rounded-full border border-dashed outline-none transition hover:border-black/60 hover:text-black focus-visible:ring-2 focus-visible:ring-black/50 ${making ? "border-black/60 text-black" : "border-black/35 text-black/55"}`}
          title="New color"
          aria-label="New color"
          aria-expanded={making}
          onClick={() => setMaking((open) => !open)}
        >
          <Plus size={12} />
        </button>
      </div>
      {making && (
        <div className="mt-2 flex items-center gap-1.5">
          <input
            type="range"
            min={0}
            max={359}
            value={hue}
            aria-label="Hue"
            className="hue-slider h-[14px] min-w-0 flex-1"
            onChange={(event) => { setHue(Number(event.target.value)); setHex(""); }}
          />
          <input
            className="h-6 w-[68px] shrink-0 rounded-[6px] border border-black/20 bg-white px-1.5 text-[11px] text-black/85 outline-none focus:border-black/50"
            value={hex}
            placeholder={fresh.toUpperCase()}
            maxLength={7}
            spellCheck={false}
            aria-label="Hex color"
            onChange={(event) => setHex(event.target.value)}
          />
          <button
            type="button"
            className="h-6 shrink-0 rounded-[6px] border border-black/25 px-2 text-[11px] font-semibold text-black/80 outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-black/50"
            style={{ background: fresh }}
            onClick={() => { own.add(fresh); onPick(fresh); setMaking(false); setHex(""); }}
          >
            Add
          </button>
        </div>
      )}
    </div>
  );
}
