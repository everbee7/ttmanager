import { Copy, Download, ImageUp, QrCode, ScanLine, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { DEFAULT_WINDOW_TOOLS } from "@shared/contracts";
import { PageHeader } from "@/components/PageHeader";
import { QrCard, type QrAct } from "@/components/QrCard";
import { Choices, DesktopOnlyNotice, Panel, SwitchRow } from "@/components/ui";
import { getSnapshot } from "@/lib/api";
import { hotkeyParts } from "@/lib/hotkeys";
import { makeQr, qrPath } from "@/lib/qrCode";
import { contactText, wifiText, type ContactInput, type WifiInput } from "@/lib/qrContent";
import { drawQr, pngOf, scanCanvas, scanFile, svgOf } from "@/lib/qrImage";
import { messageOf, toast } from "@/lib/toast";

type Kind = "text" | "wifi" | "contact";
const EMPTY_WIFI: WifiInput = { name: "", password: "", security: "WPA", hidden: false };
const EMPTY_CONTACT: ContactInput = { name: "", phone: "", email: "", company: "", website: "" };
const PAPER = "#ffffff";
const INK = "#11131e";

export function QrPage() {
  const { data } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const bridge = window.tt?.qr;
  const hotkey = hotkeyParts((data?.settings.windowTools ?? DEFAULT_WINDOW_TOOLS).hotkeys.qrScan);
  return (
    <div className="h-full overflow-auto p-5">
      <PageHeader title="QR code">
        <button className="focus-ring inline-flex items-center gap-2 rounded-[10px] bg-accent px-3 py-2 text-[13px] font-semibold text-surface hover:opacity-90 disabled:opacity-50" disabled={!bridge} onClick={() => void bridge?.scan()}>
          <ScanLine size={15} /> Scan screen
          {hotkey.length > 0 && <span className="text-[11px] font-medium opacity-70">{hotkey.join(" ")}</span>}
        </button>
      </PageHeader>
      {!bridge && <DesktopOnlyNotice />}
      <div className="grid max-w-[1160px] grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(300px,1fr)]">
        <Maker />
        <Reader />
      </div>
    </div>
  );
}

function Maker() {
  const [kind, setKind] = useState<Kind>("text");
  const [text, setText] = useState("");
  const [wifi, setWifi] = useState(EMPTY_WIFI);
  const [contact, setContact] = useState(EMPTY_CONTACT);
  const [look, setLook] = useState({ ink: INK, paper: PAPER });
  const content = kind === "text" ? text.trim() : kind === "wifi" ? (wifi.name ? wifiText(wifi) : "") : contact.name.trim() ? contactText(contact) : "";
  const code = useMemo(() => (content ? makeQr(content) : null), [content]);
  // Colours that are too close, or light on dark, are lost on many phones.
  const readable = useMemo(() => !code || (contrast(look.ink, look.paper) >= 3 && scanCanvas(drawQr(code, look, 300))[0]?.text === content), [code, look, content]);
  const bridge = window.tt?.qr;

  async function run(action: () => Promise<string | null | void>) {
    try {
      const done = await action();
      if (done) toast(done);
    } catch (failure) {
      toast(messageOf(failure), "error");
    }
  }
  const save = (type: "png" | "svg") => run(async () => {
    const name = await bridge?.save(type, type === "svg" ? new TextEncoder().encode(svgOf(code!, look)) : await pngOf(drawQr(code!, look, 1024)));
    return name ? `Saved ${name}` : null;
  });
  const button = "focus-ring inline-flex h-9 items-center justify-center gap-1.5 rounded-[10px] border border-line text-[13px] font-medium hover:bg-surface disabled:opacity-40";

  return (
    <Panel>
      <div className="mb-4 flex"><Choices label="What the code holds" value={kind} onChange={setKind} options={[{ value: "text", label: "Link or text" }, { value: "wifi", label: "Wi-Fi" }, { value: "contact", label: "Contact" }]} /></div>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-[minmax(0,1fr)_240px]">
        <div className="space-y-3">
          {kind === "text" && <textarea className="input min-h-[190px] resize-y" aria-label="Link or text" placeholder="Link or text" value={text} autoFocus spellCheck={false} onChange={(event) => setText(event.target.value)} />}
          {kind === "wifi" && (
            <>
              <Field label="Network"><input className="input" value={wifi.name} maxLength={64} autoFocus onChange={(event) => setWifi({ ...wifi, name: event.target.value })} /></Field>
              <Field label="Security"><Choices label="Security" value={wifi.security} onChange={(security) => setWifi({ ...wifi, security })} options={[{ value: "WPA", label: "WPA" }, { value: "WEP", label: "WEP" }, { value: "nopass", label: "None" }]} /></Field>
              {wifi.security !== "nopass" && <Field label="Password"><input className="input" value={wifi.password} maxLength={128} autoComplete="off" spellCheck={false} onChange={(event) => setWifi({ ...wifi, password: event.target.value })} /></Field>}
              <SwitchRow label="Hidden network" checked={wifi.hidden} onChange={(hidden) => setWifi({ ...wifi, hidden })} />
            </>
          )}
          {kind === "contact" && ([["name", "Name"], ["phone", "Phone"], ["email", "Email"], ["company", "Company"], ["website", "Website"]] as const).map(([field, label]) => (
            <Field key={field} label={label}><input className="input" value={contact[field]} maxLength={200} autoFocus={field === "name"} onChange={(event) => setContact({ ...contact, [field]: event.target.value })} /></Field>
          ))}
        </div>
        <div>
          <div className="grid aspect-square w-full place-items-center overflow-hidden rounded-[14px] border border-line" style={{ background: code ? look.paper : undefined }}>
            {code
              ? <svg viewBox={`0 0 ${code.size + 8} ${code.size + 8}`} className="h-full w-full" shapeRendering="crispEdges" role="img" aria-label="QR code"><path d={qrPath(code)} fill={look.ink} /></svg>
              : <QrCode size={56} className="text-muted opacity-40" />}
          </div>
          <div className="mt-2 min-h-5 text-center text-[12px] text-urgent" role="status">{content && !code ? "Too long for a QR code" : !readable ? "Hard to scan in these colors" : ""}</div>
          <div className="mb-3 flex items-center justify-center gap-4 text-[12px] text-muted">
            <ColorBox label="Code" value={look.ink} onChange={(ink) => setLook({ ...look, ink })} />
            <ColorBox label="Background" value={look.paper} onChange={(paper) => setLook({ ...look, paper })} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="focus-ring col-span-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-[10px] bg-accent text-[13px] font-semibold text-surface hover:opacity-90 disabled:opacity-40" disabled={!code || !bridge} onClick={() => void run(async () => { await bridge!.copy(await pngOf(drawQr(code!, look, 600))); return "QR code copied"; })}><Copy size={14} /> Copy</button>
            <button type="button" className={button} disabled={!code || !bridge} onClick={() => void save("png")}><Download size={14} /> PNG</button>
            <button type="button" className={button} disabled={!code || !bridge} onClick={() => void save("svg")}><Download size={14} /> SVG</button>
          </div>
        </div>
      </div>
    </Panel>
  );
}

function Reader() {
  const navigate = useNavigate();
  const [found, setFound] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const [empty, setEmpty] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function read(files: Iterable<File>) {
    try {
      const texts: string[] = [];
      for (const file of files) texts.push(...(await scanFile(file)).map((code) => code.text));
      setEmpty(!texts.length);
      if (texts.length) setFound((current) => [...new Set([...texts, ...current])].slice(0, 20));
    } catch (failure) {
      toast(messageOf(failure), "error");
    }
  }
  const reader = useRef(read);
  reader.current = read;
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])].filter((file) => file.type.startsWith("image/"));
      if (!files.length) return;
      event.preventDefault();
      void reader.current(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  const act: QrAct = (action, text) => {
    if (action === "open") return void window.open(text);
    if (action === "copy") return void navigator.clipboard.writeText(text).then(() => toast("Copied"));
    void window.tt?.otp?.addText(text).then(({ added }) => {
      toast(added ? "Added to Authenticator" : "Already in Authenticator");
      navigate("/authenticator");
    }).catch((failure) => toast(messageOf(failure), "error"));
  };

  return (
    <div className="space-y-3">
      <button
        type="button"
        className={`focus-ring flex h-[150px] w-full flex-col items-center justify-center gap-2 rounded-[14px] border border-dashed bg-panel text-[13px] transition ${over ? "border-accent text-ink" : "border-line text-muted hover:border-accent hover:text-ink"}`}
        onClick={() => input.current?.click()}
        onDragOver={(event) => { event.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => { event.preventDefault(); setOver(false); void read(event.dataTransfer.files); }}
      >
        <ImageUp size={26} className={over ? "text-accent" : ""} />
        <span>Open, drop or paste a picture</span>
        {empty && <span className="text-[12px] text-urgent" role="status">No QR code found</span>}
      </button>
      <input ref={input} type="file" accept="image/*" multiple className="hidden" aria-label="Picture" onChange={(event) => { void read([...(event.target.files ?? [])]); event.target.value = ""; }} />
      {found.map((text) => (
        <div key={text} className="group relative">
          <QrCard text={text} onAct={act} className="bg-panel pr-9 shadow-panel" />
          <button type="button" className="focus-ring absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-[8px] text-muted hover:bg-surface hover:text-ink" aria-label="Remove" title="Remove" onClick={() => setFound(found.filter((item) => item !== text))}><X size={14} /></button>
        </div>
      ))}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-[12px] text-muted"><span className="mb-1 block">{label}</span>{children}</label>;
}

function ColorBox({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2">
      <input type="color" className="h-7 w-7 cursor-pointer rounded-full border border-line bg-transparent p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0" value={value} aria-label={label} onChange={(event) => onChange(event.target.value)} />
      {label}
    </label>
  );
}

/** How much darker the code is than its background (WCAG); 0 when it is lighter. */
function contrast(ink: string, paper: string) {
  const light = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  return light(ink) < light(paper) ? (light(paper) + 0.05) / (light(ink) + 0.05) : 0;
}
