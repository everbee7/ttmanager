import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Pipette, Plus, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { COLOR_FORMATS, DEFAULT_WINDOW_TOOLS, type ColorFormat } from "@shared/contracts";
import { getSnapshot, updateSettings } from "@/lib/api";
import { formatColor, hsvToRgb, parseColor, readableOn, rgbToHex, rgbToHsv, shades, type Hsv, type Rgb } from "@/lib/color";
import { hotkeyParts } from "@/lib/hotkeys";
import { PageHeader } from "@/components/PageHeader";
import { DesktopOnlyNotice, Panel } from "@/components/ui";

const START: Rgb = { r: 255, g: 154, b: 31 };

export function ColorsPage() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const tools = data?.settings.windowTools ?? DEFAULT_WINDOW_TOOLS;
  const desktop = Boolean(window.tt?.colors);
  // HSV is the source of truth so the hue survives passing through grey or black.
  const [hsv, setHsv] = useState<Hsv>(() => rgbToHsv(START));
  const [recent, setRecent] = useState<string[]>([]);
  const [copied, setCopied] = useState("");
  const loaded = useRef(false);
  const save = useMutation({ mutationFn: updateSettings, onSuccess: () => qc.invalidateQueries({ queryKey: ["snapshot"] }) });

  const rgb = hsvToRgb(hsv);
  const hex = rgbToHex(rgb);
  const select = (next: Rgb) => setHsv((current) => {
    const converted = rgbToHsv(next);
    // Greys have no hue of their own; keep the one being worked with.
    return converted.s === 0 ? { ...converted, h: current.h } : converted;
  });

  useEffect(() => {
    const bridge = window.tt?.colors;
    if (!bridge) return;
    const apply = (colors: string[], jump: boolean) => {
      setRecent(colors);
      const first = colors[0] && parseColor(colors[0]);
      if (jump && first) select(first);
    };
    void bridge.list().then((colors) => {
      apply(colors, !loaded.current);
      loaded.current = true;
    });
    // A colour picked from the screen shows up here straight away.
    return bridge.onChange((colors) => apply(colors, true));
  }, []);

  useEffect(() => {
    if (!copied) return;
    const handle = window.setTimeout(() => setCopied(""), 1200);
    return () => window.clearTimeout(handle);
  }, [copied]);

  function copy(text: string) {
    void navigator.clipboard.writeText(text).then(() => setCopied(text));
  }
  const pickHotkey = hotkeyParts(tools.hotkeys.colorPick);

  return (
    <div className="h-full overflow-auto p-5">
      <PageHeader title="Colors">
        <div className="flex rounded-[10px] border border-line bg-surface p-0.5" role="group" aria-label="Copy format">
          {COLOR_FORMATS.map((format) => (
            <button
              key={format}
              className={`focus-ring rounded-[8px] px-2.5 py-1 text-[12px] font-medium uppercase ${tools.colorFormat === format ? "bg-accent text-surface" : "text-muted hover:text-ink"}`}
              aria-pressed={tools.colorFormat === format}
              onClick={() => save.mutate({ windowTools: { ...tools, colorFormat: format } })}
            >
              {format}
            </button>
          ))}
        </div>
        <button
          className="focus-ring inline-flex items-center gap-2 rounded-[10px] bg-accent px-3 py-2 text-[13px] font-semibold text-surface hover:opacity-90 disabled:opacity-50"
          disabled={!desktop}
          onClick={() => void window.tt?.colors.pick()}
        >
          <Pipette size={15} /> Pick from screen
          {pickHotkey.length > 0 && <span className="text-[11px] font-medium opacity-70">{pickHotkey.join(" ")}</span>}
        </button>
      </PageHeader>

      {!desktop && <DesktopOnlyNotice />}

      <div className="grid max-w-[980px] grid-cols-[360px_minmax(0,1fr)] items-start gap-4">
        <Panel>
          <SaturationSquare hsv={hsv} onChange={setHsv} />
          <HueSlider hue={hsv.h} onChange={(h) => setHsv({ ...hsv, h })} />
          <div className="mt-4 flex items-stretch gap-3">
            <button
              className="focus-ring group relative w-[72px] shrink-0 rounded-[12px] border border-line"
              style={{ background: hex, color: readableOn(rgb) }}
              onClick={() => void window.tt?.colors.add(hex)}
              aria-label="Save color"
              title="Save color"
            >
              <Plus size={18} className="absolute inset-0 m-auto opacity-0 transition group-hover:opacity-100" />
            </button>
            <div className="min-w-0 flex-1 space-y-1.5">
              {COLOR_FORMATS.map((format) => (
                <ValueRow key={format} format={format} rgb={rgb} copied={copied === formatColor(rgb, format)} onCopy={copy} onChange={select} />
              ))}
            </div>
          </div>
        </Panel>

        <div className="space-y-4">
          <Panel title="Shades">
            <div className="flex h-12 overflow-hidden rounded-[10px] border border-line">
              {shades(rgb).map((shade, index) => {
                const value = rgbToHex(shade);
                return (
                  <button
                    key={index}
                    className="focus-ring group relative min-w-0 flex-1"
                    style={{ background: value, color: readableOn(shade) }}
                    onClick={() => { select(shade); copy(formatColor(shade, tools.colorFormat)); }}
                    title={formatColor(shade, tools.colorFormat)}
                    aria-label={value}
                  >
                    <Copy size={13} className="absolute inset-0 m-auto opacity-0 transition group-hover:opacity-70" />
                  </button>
                );
              })}
            </div>
          </Panel>

          <Panel
            title="Recent"
            actions={recent.length > 0 && (
              <button className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded-[7px] text-muted hover:bg-surface hover:text-urgent" onClick={() => void window.tt?.colors.clear()} aria-label="Clear recent" title="Clear recent">
                <Trash2 size={14} />
              </button>
            )}
          >
            {recent.length === 0 ? (
              <div className="py-6 text-center text-[13px] text-muted">No colors yet</div>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-2">
                {recent.map((value) => {
                  const parsed = parseColor(value) ?? START;
                  const text = formatColor(parsed, tools.colorFormat);
                  return (
                    <div key={value} className={`group relative overflow-hidden rounded-[10px] border ${value === hex ? "border-accent" : "border-line"}`}>
                      <button className="focus-ring block w-full text-left" onClick={() => { select(parsed); copy(text); }} title={text}>
                        <span className="block h-11" style={{ background: value }} />
                        <span className="block truncate bg-surface px-2 py-1 font-mono text-[11px]">{copied === text ? "Copied" : value}</span>
                      </button>
                      <button
                        className="focus-ring absolute right-1 top-1 hidden h-5 w-5 items-center justify-center rounded-[5px] bg-black/50 text-white hover:bg-black/80 group-hover:inline-flex"
                        onClick={() => void window.tt?.colors.remove(value)}
                        aria-label={`Remove ${value}`}
                        title="Remove"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

/** One editable value: type or paste any colour format and press Enter. */
function ValueRow({ format, rgb, copied, onCopy, onChange }: { format: ColorFormat; rgb: Rgb; copied: boolean; onCopy: (text: string) => void; onChange: (rgb: Rgb) => void }) {
  const value = formatColor(rgb, format);
  const [draft, setDraft] = useState<string | null>(null);
  const invalid = draft !== null && draft.trim() !== "" && !parseColor(draft);

  function commit() {
    const parsed = draft === null ? null : parseColor(draft);
    if (parsed) onChange(parsed);
    setDraft(null);
  }

  return (
    <div className={`flex h-8 items-center rounded-[8px] border bg-surface ${invalid ? "border-urgent" : "border-line focus-within:border-accent"}`}>
      <span className="w-10 shrink-0 pl-2.5 text-[10px] font-semibold uppercase text-muted">{format}</span>
      <input
        value={draft ?? value}
        spellCheck={false}
        aria-label={format.toUpperCase()}
        className="min-w-0 flex-1 bg-transparent font-mono text-[12.5px] outline-none"
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          setDraft(event.target.value);
          const parsed = parseColor(event.target.value);
          if (parsed) onChange(parsed);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") { setDraft(null); event.currentTarget.blur(); }
        }}
      />
      <button className="focus-ring inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] text-muted hover:text-ink" onClick={() => onCopy(value)} aria-label={`Copy ${format.toUpperCase()}`} title="Copy">
        {copied ? <Check size={13} className="text-accent" /> : <Copy size={13} />}
      </button>
    </div>
  );
}

function useDrag(onMove: (x: number, y: number) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (event: React.PointerEvent) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    onMove(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)), Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)));
  };
  return {
    ref,
    onPointerDown: (event: React.PointerEvent) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      move(event);
    },
    onPointerMove: (event: React.PointerEvent) => {
      if (event.buttons & 1) move(event);
    }
  };
}

function SaturationSquare({ hsv, onChange }: { hsv: Hsv; onChange: (hsv: Hsv) => void }) {
  const drag = useDrag((x, y) => onChange({ ...hsv, s: x * 100, v: (1 - y) * 100 }));
  const pure = rgbToHex(hsvToRgb({ h: hsv.h, s: 100, v: 100 }));
  return (
    <div
      {...drag}
      role="slider"
      tabIndex={0}
      aria-label="Saturation and brightness"
      aria-valuetext={`Saturation ${Math.round(hsv.s)}%, brightness ${Math.round(hsv.v)}%`}
      className="focus-ring relative h-[200px] cursor-crosshair touch-none rounded-[10px] border border-line"
      style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${pure})` }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 10 : 1;
        const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
        const move = moves[event.key];
        if (!move) return;
        event.preventDefault();
        onChange({ ...hsv, s: Math.min(100, Math.max(0, hsv.s + move[0])), v: Math.min(100, Math.max(0, hsv.v + move[1])) });
      }}
    >
      <span
        className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,.6)]"
        style={{ left: `${hsv.s}%`, top: `${100 - hsv.v}%`, background: rgbToHex(hsvToRgb(hsv)) }}
      />
    </div>
  );
}

function HueSlider({ hue, onChange }: { hue: number; onChange: (hue: number) => void }) {
  const drag = useDrag((x) => onChange(Math.min(359.9, x * 360)));
  return (
    <div
      {...drag}
      role="slider"
      tabIndex={0}
      aria-label="Hue"
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={Math.round(hue)}
      className="focus-ring relative mt-3 h-4 cursor-pointer touch-none rounded-full border border-line"
      style={{ background: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)" }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 10 : 1;
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        onChange((hue + (event.key === "ArrowRight" ? step : -step) + 360) % 360);
      }}
    >
      <span
        className="pointer-events-none absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,.6)]"
        style={{ left: `${(hue / 360) * 100}%`, background: rgbToHex(hsvToRgb({ h: hue, s: 100, v: 100 })) }}
      />
    </div>
  );
}
