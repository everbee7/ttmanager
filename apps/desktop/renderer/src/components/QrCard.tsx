import { Contact, Copy, ExternalLink, Link2, Mail, Phone, ShieldCheck, ShieldPlus, Type, Wifi, type LucideIcon } from "lucide-react";
import type { QrAction } from "@shared/contracts";
import { describeQr, type QrContent } from "@/lib/qrContent";

const ICONS: Record<QrContent["kind"], LucideIcon> = { link: Link2, otp: ShieldCheck, wifi: Wifi, contact: Contact, mail: Mail, phone: Phone, text: Type };
export type QrAct = (action: QrAction, text: string) => void;

/** What pressing Enter does with a code. */
export function mainAct(text: string, act: QrAct) {
  const content = describeQr(text);
  if (content.kind === "otp") act("add", text);
  else if (content.open) act("open", content.open);
  else act("copy", content.copy);
}

/** A QR code that was read: what it says, and what can be done with it. */
export function QrCard({ text, onAct, className = "" }: { text: string; onAct: QrAct; className?: string }) {
  const content = describeQr(text);
  const Icon = ICONS[content.kind];
  const main = "inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-accent px-3 text-[12px] font-semibold text-[#11131e] hover:brightness-110 focus-ring";
  const other = "inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-white/15 px-3 text-[12px] font-medium text-white/90 hover:bg-white/10 focus-ring";
  return (
    <div className={`rounded-[14px] border border-line p-3 text-ink ${className}`} data-qr={content.kind}>
      <div className="flex items-start gap-2.5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-accent/15 text-accent"><Icon size={16} /></span>
        <div className="min-w-0 flex-1 select-text pt-0.5">
          <div className="line-clamp-4 whitespace-pre-wrap break-words text-[14px] font-medium leading-snug [overflow-wrap:anywhere]">{content.title}</div>
          {content.detail && <div className="mt-0.5 line-clamp-2 break-words text-[12px] text-muted">{content.detail}</div>}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {content.copy && <button type="button" className={content.open ? other : main} onClick={() => onAct("copy", content.copy)}><Copy size={13} /> {content.copyLabel}</button>}
        {content.open && <button type="button" className={main} onClick={() => onAct("open", content.open!)}><ExternalLink size={13} /> Open</button>}
        {content.kind === "otp" && <button type="button" className={main} onClick={() => onAct("add", text)}><ShieldPlus size={13} /> Add to Authenticator</button>}
      </div>
    </div>
  );
}
