import * as Popover from "@radix-ui/react-popover";
import { useQuery } from "@tanstack/react-query";
import { Check, FileDown, FileUp, ImageUp, Keyboard, MoreHorizontal, Pencil, Pin, Plus, QrCode, RefreshCw, ScanLine, Search, ShieldAlert, ShieldCheck, Trash2, X, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_WINDOW_TOOLS, type OtpAccountInput, type OtpAdded, type OtpState, type OtpView } from "@shared/contracts";
import { useAppLock } from "@/components/AppLock";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Modal, ModalField } from "@/components/Modal";
import { PageHeader } from "@/components/PageHeader";
import { Choices, DesktopOnlyNotice } from "@/components/ui";
import { getSnapshot } from "@/lib/api";
import { hotkeyParts } from "@/lib/hotkeys";
import { makeQr, qrPath } from "@/lib/qrCode";
import { scanFile } from "@/lib/qrImage";
import { messageOf, toast } from "@/lib/toast";
import { useNow } from "@/lib/useNow";

type Ask = { kind: "key" | "backup" | "password" } | { kind: "edit" | "qr" | "remove"; account: OtpView } | null;
const nameOf = (account: OtpView) => account.issuer || account.account || "Account";
const added = ({ added: count, already }: OtpAdded) => (count ? `${count} account${count === 1 ? "" : "s"} added` : already === 1 ? "Already in Authenticator" : "All of them are here already");

export function AuthenticatorPage() {
  const bridge = window.tt?.otp;
  const { data } = useQuery({ queryKey: ["snapshot"], queryFn: getSnapshot });
  const hotkey = hotkeyParts((data?.settings.windowTools ?? DEFAULT_WINDOW_TOOLS).hotkeys.qrScan);
  const [state, setState] = useState<OtpState | null>(null);
  const [query, setQuery] = useState("");
  const [ask, setAsk] = useState<Ask>(null);
  const [copied, setCopied] = useState("");
  const [dragged, setDragged] = useState<string | null>(null);
  const picture = useRef<HTMLInputElement>(null);
  const now = useNow(1000);

  const load = useCallback(() => { void bridge?.list().then(setState).catch(() => undefined); }, [bridge]);
  useEffect(() => {
    load();
    return bridge?.onChange(load);
  }, [bridge, load]);
  // New codes the moment the first of the old ones runs out.
  const ends = Math.min(...(state?.accounts ?? []).filter((account) => account.until).map((account) => account.until));
  useEffect(() => {
    if (!Number.isFinite(ends)) return;
    const timer = window.setTimeout(load, Math.max(50, ends - Date.now() + 20));
    return () => window.clearTimeout(timer);
  }, [ends, load]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(""), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const run = useCallback(async (action: () => Promise<OtpAdded | "password" | void | null>) => {
    try {
      const result = await action();
      if (result === "password") setAsk({ kind: "password" });
      else if (result) toast(added(result));
    } catch (failure) {
      toast(messageOf(failure), "error");
    }
  }, []);
  const readPictures = useCallback((files: File[]) => run(async () => {
    const texts = (await Promise.all(files.map(scanFile))).flat().map((code) => code.text);
    if (!texts.length) throw new Error("No QR code found");
    return bridge!.addText(texts.join("\n"));
  }), [bridge, run]);
  // A picture of a code, or a link, can be pasted anywhere on the page.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])].filter((file) => file.type.startsWith("image/"));
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (files.length) void readPictures(files);
      else if (/^\s*otpauth(-migration)?:\/\//i.test(text)) void run(() => bridge!.addText(text));
      else return;
      event.preventDefault();
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [bridge, readPictures, run]);

  const accounts = state?.accounts ?? [];
  const words = query.trim().toLowerCase();
  const visible = useMemo(() => accounts.filter((account) => !words || `${account.issuer} ${account.account}`.toLowerCase().includes(words)).sort((a, b) => Number(b.pinned) - Number(a.pinned)), [accounts, words]);

  function copy(account: OtpView) {
    void bridge?.copy(account.id).then(() => setCopied(account.id)).catch((failure) => toast(messageOf(failure), "error"));
  }
  function drop(on: OtpView) {
    if (!dragged || dragged === on.id) return;
    const ids = visible.map((account) => account.id);
    const from = ids.indexOf(dragged), to = ids.indexOf(on.id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    setState({ status: "ready", accounts: ids.map((id) => accounts.find((account) => account.id === id)!) });
    void bridge?.order(ids);
  }

  const outline = "focus-ring inline-flex h-9 items-center gap-2 rounded-[10px] border border-line px-3 text-[13px] font-medium hover:bg-surface";
  return (
    <div className="h-full overflow-auto p-5" onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }} onDrop={(event) => { const files = [...event.dataTransfer.files]; if (files.length) { event.preventDefault(); void readPictures(files); } }}>
      <PageHeader title="Authenticator">
        {accounts.length > 0 && (
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input className="input h-9 !w-[190px] !py-0 !pl-9" placeholder="Search" aria-label="Search accounts" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && visible[0]?.code) copy(visible[0]); if (event.key === "Escape") setQuery(""); }} />
            {query && <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-ink" aria-label="Clear search" onClick={() => setQuery("")}><X size={14} /></button>}
          </div>
        )}
        <Menu
          trigger={<button className={outline} disabled={!bridge}><Plus size={15} /> Add</button>}
          items={[
            { label: "Type a key", icon: Keyboard, run: () => setAsk({ kind: "key" }) },
            { label: "Open a picture", icon: ImageUp, run: () => picture.current?.click() },
            { label: "Import a file", icon: FileDown, run: () => void run(() => bridge!.importFile()) },
            ...(accounts.length ? [null, { label: "Back up", icon: FileUp, run: () => setAsk({ kind: "backup" }) }] : [])
          ]}
        />
        <button className="focus-ring inline-flex h-9 items-center gap-2 rounded-[10px] bg-accent px-3 text-[13px] font-semibold text-surface hover:opacity-90 disabled:opacity-50" disabled={!window.tt?.qr} onClick={() => void window.tt?.qr?.scan()}>
          <ScanLine size={15} /> Scan screen
          {hotkey.length > 0 && <span className="text-[11px] font-medium opacity-70">{hotkey.join(" ")}</span>}
        </button>
      </PageHeader>
      <input ref={picture} type="file" accept="image/*" multiple className="hidden" aria-label="Picture" onChange={(event) => { const files = [...(event.target.files ?? [])]; event.target.value = ""; if (files.length) void readPictures(files); }} />
      {!bridge && <DesktopOnlyNotice />}

      {state?.status === "broken" ? (
        <Empty icon={ShieldAlert} text="The saved accounts can't be read" />
      ) : state && !accounts.length ? (
        <Empty icon={ShieldCheck} text="No accounts yet" />
      ) : words && !visible.length ? (
        <Empty icon={Search} text="Nothing found" />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">
          {visible.map((account) => (
            <article
              key={account.id}
              draggable={!words}
              onDragStart={(event) => { setDragged(account.id); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/tt-account", account.id); }}
              onDragEnd={() => setDragged(null)}
              onDragOver={(event) => { if (dragged) event.preventDefault(); }}
              onDrop={(event) => { if (dragged) { event.preventDefault(); drop(account); } }}
              className={`group relative rounded-[14px] border bg-panel shadow-panel transition ${dragged === account.id ? "opacity-40" : ""} ${copied === account.id ? "border-accent" : "border-line hover:border-accent/60"}`}
            >
              <button type="button" className="focus-ring block w-full rounded-[14px] p-4 pr-14 text-left" onClick={() => copy(account)} disabled={!account.code} aria-label={`Copy the code for ${nameOf(account)}`}>
                <div className="flex h-5 items-center gap-1.5 pr-8 text-[13px] text-muted"><span className="truncate">{account.issuer || account.account || "Account"}</span></div>
                <Code account={account} now={now} />
                <div className="mt-1 h-5 truncate text-[13px] text-muted">{copied === account.id ? <span className="inline-flex items-center gap-1 text-accent" role="status"><Check size={14} /> Copied</span> : account.issuer ? account.account : ""}</div>
              </button>
              <div className="absolute right-3 top-3 flex items-center gap-0.5">
                <button type="button" className={`focus-ring grid h-7 w-7 place-items-center rounded-[8px] transition hover:bg-surface hover:text-ink ${account.pinned ? "text-accent" : "text-muted opacity-0 focus-visible:opacity-100 group-hover:opacity-100"}`} aria-label={account.pinned ? "Unpin" : "Pin"} title={account.pinned ? "Unpin" : "Pin"} aria-pressed={account.pinned} onClick={() => void run(() => bridge!.update(account.id, { pinned: !account.pinned }))}><Pin size={15} fill={account.pinned ? "currentColor" : "none"} /></button>
                <Menu
                  trigger={<button type="button" className="focus-ring grid h-7 w-7 place-items-center rounded-[8px] text-muted hover:bg-surface hover:text-ink" aria-label="More" title="More"><MoreHorizontal size={16} /></button>}
                  items={[
                    { label: "Edit", icon: Pencil, run: () => setAsk({ kind: "edit", account }) },
                    { label: "Show QR code", icon: QrCode, run: () => setAsk({ kind: "qr", account }) },
                    null,
                    { label: "Delete", icon: Trash2, danger: true, run: () => setAsk({ kind: "remove", account }) }
                  ]}
                />
              </div>
              <div className="absolute bottom-4 right-4">
                {account.kind === "hotp"
                  ? <button type="button" className="focus-ring grid h-7 w-7 place-items-center rounded-full border border-line text-muted hover:border-accent hover:text-ink" aria-label="Next code" title="Next code" onClick={() => void run(() => bridge!.next(account.id))}><RefreshCw size={13} /></button>
                  : <Ring left={Math.max(0, account.until - now) / 1000} of={account.period} />}
              </div>
            </article>
          ))}
        </div>
      )}

      {ask?.kind === "key" && <KeyDialog onClose={() => setAsk(null)} />}
      {ask?.kind === "backup" && <BackupDialog onClose={() => setAsk(null)} />}
      {ask?.kind === "password" && <PasswordDialog onClose={() => setAsk(null)} />}
      {ask?.kind === "edit" && <EditDialog account={ask.account} onClose={() => setAsk(null)} />}
      {ask?.kind === "qr" && <LinkDialog account={ask.account} onClose={() => setAsk(null)} />}
      <ConfirmDialog
        open={ask?.kind === "remove"}
        careful
        title={ask?.kind === "remove" ? `Delete ${nameOf(ask.account)}?` : ""}
        detail="You may not be able to sign in there without its codes."
        choices={[{ label: "Delete", tone: "danger", onPick: () => { if (ask?.kind === "remove") void run(() => bridge!.remove(ask.account.id)); setAsk(null); } }]}
        onCancel={() => setAsk(null)}
      />
    </div>
  );
}

function Code({ account, now }: { account: OtpView; now: number }) {
  const half = Math.ceil(account.code.length / 2);
  const last = account.until > 0 && account.until - now <= 5000;
  return <div className={`mt-0.5 text-[32px] font-semibold leading-10 tracking-[0.06em] tabular-nums ${last ? "text-red-400" : "text-accent"}`}>{account.code.slice(0, half)}<span className="inline-block w-[0.3em]" />{account.code.slice(half)}</div>;
}

/** How long the code still holds. */
function Ring({ left, of }: { left: number; of: number }) {
  const around = 2 * Math.PI * 10;
  return (
    <svg width={28} height={28} viewBox="0 0 28 28" role="img" aria-label={`${Math.ceil(left)} seconds left`} className={left <= 5 ? "text-red-400" : "text-accent"}>
      <circle cx={14} cy={14} r={10} fill="none" stroke="currentColor" strokeWidth={3} opacity={0.2} />
      <circle cx={14} cy={14} r={10} fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeDasharray={around} strokeDashoffset={around * (1 - Math.min(1, left / of))} transform="rotate(-90 14 14)" style={{ transition: "stroke-dashoffset 1s linear" }} />
    </svg>
  );
}

function Empty({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return <div className="flex h-[50vh] flex-col items-center justify-center gap-3 text-muted"><Icon size={44} className="opacity-50" /><div className="text-[14px]">{text}</div></div>;
}

type Item = { label: string; icon: LucideIcon; danger?: boolean; run: () => void } | null;
function Menu({ trigger, items }: { trigger: React.ReactNode; items: Item[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className="anim-popover z-50 w-[200px] rounded-[12px] border border-line bg-panel p-1.5 shadow-panel">
          {items.map((item, index) => item
            ? <button key={item.label} type="button" className={`flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left text-[13px] ${item.danger ? "text-urgent hover:bg-urgent/10" : "hover:bg-surface"}`} onClick={() => { setOpen(false); item.run(); }}><item.icon size={14} /> {item.label}</button>
            : <div key={index} className="my-1 border-t border-line" />)}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Runs what a dialog was opened for; a refusal stays in the dialog. */
function useAttempt(onClose: () => void) {
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  async function attempt(action: () => Promise<string | false | void>) {
    setBusy(true);
    setProblem("");
    try {
      const done = await action();
      if (done === false) return;
      if (done) toast(done);
      onClose();
    } catch (failure) {
      setProblem(messageOf(failure));
    } finally {
      setBusy(false);
    }
  }
  return { problem, busy, attempt };
}

function KeyDialog({ onClose }: { onClose: () => void }) {
  const [account, setAccount] = useState<OtpAccountInput>({ issuer: "", account: "", secret: "", kind: "totp", algorithm: "SHA1", digits: 6, period: 30 });
  const [more, setMore] = useState(false);
  const { problem, busy, attempt } = useAttempt(onClose);
  const change = (patch: Partial<OtpAccountInput>) => setAccount({ ...account, ...patch });
  // A whole link in the key field is as good as its key.
  const link = /^\s*otpauth/i.test(account.secret);
  return (
    <Modal open title="Add account" submit="Add" onClose={onClose} problem={problem} disabled={busy || !account.secret.trim() || (!link && !account.issuer.trim() && !account.account.trim())} onSubmit={() => void attempt(async () => added(await (link ? window.tt!.otp!.addText(account.secret) : window.tt!.otp!.add(account))))}>
      <ModalField label="Service"><input className="input" value={account.issuer} autoFocus maxLength={200} onChange={(event) => change({ issuer: event.target.value })} /></ModalField>
      <ModalField label="Account"><input className="input" value={account.account} maxLength={200} onChange={(event) => change({ account: event.target.value })} /></ModalField>
      <ModalField label="Key"><input className="input font-mono" value={account.secret} autoComplete="off" spellCheck={false} onChange={(event) => change({ secret: event.target.value })} /></ModalField>
      {more ? (
        <div className="space-y-2.5">
          <Row label="Changes"><Choices label="Changes" value={account.kind} onChange={(kind) => change({ kind })} options={[{ value: "totp", label: "With time" }, { value: "hotp", label: "Each use" }]} /></Row>
          <Row label="Digits"><Choices label="Digits" value={account.digits} onChange={(digits) => change({ digits })} options={[6, 7, 8].map((value) => ({ value, label: value }))} /></Row>
          {account.kind === "totp" && <Row label="Seconds"><Choices label="Seconds" value={account.period} onChange={(period) => change({ period })} options={[30, 60].map((value) => ({ value, label: value }))} /></Row>}
          <Row label="Method"><Choices label="Method" value={account.algorithm} onChange={(algorithm) => change({ algorithm })} options={(["SHA1", "SHA256", "SHA512"] as const).map((value) => ({ value, label: value }))} /></Row>
        </div>
      ) : <button type="button" className="focus-ring rounded-[6px] text-[12px] text-muted hover:text-ink" onClick={() => setMore(true)}>More options</button>}
    </Modal>
  );
}
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex items-center justify-between gap-3 text-[12px] text-muted">{label}{children}</div>;
}

function EditDialog({ account, onClose }: { account: OtpView; onClose: () => void }) {
  const [issuer, setIssuer] = useState(account.issuer);
  const [name, setName] = useState(account.account);
  const { problem, busy, attempt } = useAttempt(onClose);
  return (
    <Modal open title="Edit account" submit="Save" onClose={onClose} problem={problem} disabled={busy || (!issuer.trim() && !name.trim())} onSubmit={() => void attempt(() => window.tt!.otp!.update(account.id, { issuer, account: name }))}>
      <ModalField label="Service"><input className="input" value={issuer} autoFocus maxLength={200} onChange={(event) => setIssuer(event.target.value)} /></ModalField>
      <ModalField label="Account"><input className="input" value={name} maxLength={200} onChange={(event) => setName(event.target.value)} /></ModalField>
    </Modal>
  );
}

function PinField({ value, onChange, autoFocus }: { value: string; onChange: (value: string) => void; autoFocus?: boolean }) {
  return <ModalField label="PIN of TT Manager"><input className="input" type="password" autoComplete="off" maxLength={32} value={value} autoFocus={autoFocus} onChange={(event) => onChange(event.target.value)} /></ModalField>;
}

/** The code that takes an account to a phone. */
function LinkDialog({ account, onClose }: { account: OtpView; onClose: () => void }) {
  const lock = useAppLock();
  const [pin, setPin] = useState("");
  const [link, setLink] = useState("");
  const [problem, setProblem] = useState("");
  const show = (given: string) => void window.tt!.otp!.link(account.id, given).then(setLink).catch((failure) => setProblem(messageOf(failure)));
  const open = lock !== null && !lock.hasPin;
  useEffect(() => { if (open) show(""); }, [open]);
  const code = useMemo(() => (link ? makeQr(link) : null), [link]);
  if (!lock) return null;
  if (!code) return <Modal open title={nameOf(account)} submit={open ? undefined : "Show"} disabled={!pin} problem={problem} onClose={onClose} onSubmit={() => show(pin)}>{!open && <PinField value={pin} onChange={setPin} autoFocus />}</Modal>;
  return (
    <Modal open title={nameOf(account)} onClose={onClose}>
      <svg viewBox={`0 0 ${code.size + 8} ${code.size + 8}`} className="mx-auto w-[260px] rounded-[14px] bg-white" shapeRendering="crispEdges" role="img" aria-label="QR code"><path d={qrPath(code)} fill="#11131e" /></svg>
      <div className="truncate text-center text-[13px] text-muted">{account.account}</div>
    </Modal>
  );
}

function BackupDialog({ onClose }: { onClose: () => void }) {
  const lock = useAppLock();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [pin, setPin] = useState("");
  const { problem, busy, attempt } = useAttempt(onClose);
  return (
    <Modal open title="Back up accounts" submit="Save" onClose={onClose} problem={problem || (again && !password.startsWith(again) ? "The two passwords differ" : "")} disabled={busy || password.length < 8 || password !== again || (Boolean(lock?.hasPin) && !pin)} onSubmit={() => void attempt(async () => ((await window.tt!.otp!.backup(password, pin)) ? "Backup saved" : false))}>
      <ModalField label="Password for the file (8 or more characters)"><input className="input" type="password" autoComplete="new-password" autoFocus value={password} onChange={(event) => setPassword(event.target.value)} /></ModalField>
      <ModalField label="Again"><input className="input" type="password" autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} /></ModalField>
      {lock?.hasPin && <PinField value={pin} onChange={setPin} />}
    </Modal>
  );
}

function PasswordDialog({ onClose }: { onClose: () => void }) {
  const [password, setPassword] = useState("");
  const { problem, busy, attempt } = useAttempt(onClose);
  return (
    <Modal open title="Import accounts" submit="Import" onClose={onClose} problem={problem} disabled={busy || !password} onSubmit={() => void attempt(async () => added(await window.tt!.otp!.unlockImport(password)))}>
      <ModalField label="Password of the file"><input className="input" type="password" autoComplete="off" autoFocus value={password} onChange={(event) => setPassword(event.target.value)} /></ModalField>
    </Modal>
  );
}
