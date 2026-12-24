/** What a QR code says, for people: a link, a network, a person, or just text. */
export type QrContent = { kind: "link" | "otp" | "wifi" | "contact" | "mail" | "phone" | "text"; title: string; detail: string; /** What Copy puts on the clipboard. */ copy: string; copyLabel: string; /** Where Open goes. */ open?: string };

const plain = (text: string) => ({ kind: "text" as const, title: text.trim(), detail: "", copy: text, copyLabel: "Copy" });

export function describeQr(text: string): QrContent {
  const clean = text.trim();
  if (/^otpauth-migration:\/\//i.test(clean)) return { kind: "otp", title: "Google Authenticator export", detail: "", copy: "", copyLabel: "" };
  if (/^otpauth:\/\//i.test(clean)) {
    // Only the names. The key stays out of sight.
    const label = safely(/^otpauth:\/\/[^/?]*\/?([^?#]*)/i.exec(clean)?.[1] ?? "");
    const issuer = safely((/[?&]issuer=([^&#]*)/i.exec(clean)?.[1] ?? "").replace(/\+/g, " "));
    const split = label.indexOf(":");
    return { kind: "otp", title: issuer || (split > 0 ? label.slice(0, split) : label) || "Account", detail: split > 0 ? label.slice(split + 1).trim() : issuer ? label : "", copy: "", copyLabel: "" };
  }
  if (/^https?:\/\/\S+$/i.test(clean)) return { kind: "link", title: clean.replace(/^https?:\/\//i, "").replace(/\/$/, ""), detail: "", copy: clean, copyLabel: "Copy link", open: clean };
  if (/^mailto:/i.test(clean)) return { kind: "mail", title: safely(clean.slice(7).split("?")[0]), detail: "", copy: safely(clean.slice(7).split("?")[0]), copyLabel: "Copy address", open: clean };
  if (/^tel:/i.test(clean)) return { kind: "phone", title: clean.slice(4), detail: "", copy: clean.slice(4), copyLabel: "Copy number" };
  if (/^WIFI:/i.test(clean)) {
    const values = parts(clean.slice(5));
    const password = values.get("P") ?? "";
    return { kind: "wifi", title: values.get("S") ?? "", detail: password, copy: password || (values.get("S") ?? ""), copyLabel: password ? "Copy password" : "Copy name" };
  }
  if (/^BEGIN:VCARD/i.test(clean)) {
    const line = (name: string) => new RegExp(`^${name}(?:;[^:\\r\\n]*)?:(.*)$`, "im").exec(clean)?.[1].replace(/\\([,;\\])/g, "$1").trim() ?? "";
    const person = line("FN") || line("N").split(";").filter(Boolean).reverse().join(" ");
    const details = [line("TEL"), line("EMAIL"), line("ORG")].filter(Boolean);
    return { kind: "contact", title: person || details[0] || "Contact", detail: details.join(" · "), copy: [person, ...details].filter(Boolean).join("\n"), copyLabel: "Copy" };
  }
  return plain(text);
}

const safely = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };

/** The "S:name;P:password;" of a Wi-Fi code. A backslash protects the sign after it. */
function parts(text: string) {
  const values = new Map<string, string>();
  for (const [, name, value] of text.matchAll(/([A-Z]+):((?:\\.|[^\\;])*);?/gi)) if (!values.has(name.toUpperCase())) values.set(name.toUpperCase(), value.replace(/\\(.)/g, "$1").replace(/^"(.*)"$/, "$1"));
  return values;
}

export type WifiInput = { name: string; password: string; security: "WPA" | "WEP" | "nopass"; hidden: boolean };
export function wifiText({ name, password, security, hidden }: WifiInput) {
  const safe = (value: string) => value.replace(/([\\;,:"])/g, "\\$1");
  return `WIFI:T:${security};S:${safe(name)};${security === "nopass" ? "" : `P:${safe(password)};`}${hidden ? "H:true;" : ""};`;
}

export type ContactInput = { name: string; phone: string; email: string; company: string; website: string };
export function contactText(contact: ContactInput) {
  const safe = (value: string) => value.trim().replace(/([\\;,])/g, "\\$1").replace(/\r?\n/g, " ");
  const name = contact.name.trim();
  const split = name.lastIndexOf(" ");
  const lines = [`N:${safe(split < 0 ? "" : name.slice(split + 1))};${safe(split < 0 ? name : name.slice(0, split))};;;`, `FN:${safe(name)}`];
  if (contact.company.trim()) lines.push(`ORG:${safe(contact.company)}`);
  if (contact.phone.trim()) lines.push(`TEL:${safe(contact.phone)}`);
  if (contact.email.trim()) lines.push(`EMAIL:${safe(contact.email)}`);
  if (contact.website.trim()) lines.push(`URL:${safe(contact.website)}`);
  return ["BEGIN:VCARD", "VERSION:3.0", ...lines, "END:VCARD"].join("\n");
}
