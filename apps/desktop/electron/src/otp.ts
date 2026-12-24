import crypto from "node:crypto";

export type OtpAlgorithm = "SHA1" | "SHA256" | "SHA512" | "MD5";
/** What an account needs to make its codes. The secret is in base32, as the sites print it. */
export type OtpAccount = { issuer: string; account: string; secret: string; kind: "totp" | "hotp"; algorithm: OtpAlgorithm; digits: number; period: number; counter: number };

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const ALGORITHMS: OtpAlgorithm[] = ["SHA1", "SHA256", "SHA512", "MD5"];
const MAX_NAME = 200;

export function base32Encode(bytes: Uint8Array) {
  let out = "", value = 0, bits = 0;
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}

/** The key as people type it: any case, in groups, with or without "=" at the end. Null when it is not one. */
export function base32Decode(text: string): Buffer | null {
  const clean = text.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  if (!clean || /[^A-Z2-7]/.test(clean)) return null;
  const bytes: number[] = [];
  let value = 0, bits = 0;
  for (const letter of clean) {
    value = ((value << 5) | ALPHABET.indexOf(letter)) & 0xfff;
    bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return bytes.length ? Buffer.from(bytes) : null;
}

/** The code for one count (RFC 4226). */
export function hotp(secret: Buffer, counter: number, digits = 6, algorithm: OtpAlgorithm = "SHA1") {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const hash = crypto.createHmac(algorithm.toLowerCase(), secret).update(message).digest();
  const at = hash[hash.length - 1] & 15;
  return String((hash.readUInt32BE(Math.min(at, hash.length - 4)) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}

/** The code of an account at a moment, and when it runs out (RFC 6238). */
export function codeAt(account: OtpAccount, now: number) {
  const secret = base32Decode(account.secret);
  if (!secret) return { code: "", until: 0 };
  if (account.kind === "hotp") return { code: hotp(secret, account.counter, account.digits, account.algorithm), until: 0 };
  const span = account.period * 1000;
  const step = Math.floor(now / span);
  return { code: hotp(secret, step, account.digits, account.algorithm), until: (step + 1) * span };
}

/** Fills in and checks an account. Throws a sentence that can be shown. */
export function checked(raw: Partial<Record<keyof OtpAccount, unknown>>): OtpAccount {
  const text = (value: unknown) => String(value ?? "").trim().slice(0, MAX_NAME);
  const number = (value: unknown, fallback: number) => (value === undefined || value === null || value === "" ? fallback : Number(value));
  const secret = base32Decode(String(raw.secret ?? "").slice(0, 1000));
  if (!secret) throw new Error("That key isn't valid");
  const algorithm = String(raw.algorithm ?? "SHA1").toUpperCase().replace("-", "") as OtpAlgorithm;
  if (!ALGORITHMS.includes(algorithm)) throw new Error("That kind of code isn't supported");
  const digits = number(raw.digits, 6);
  const period = number(raw.period, 30);
  const counter = number(raw.counter, 0);
  if (!Number.isInteger(digits) || digits < 6 || digits > 8 || !Number.isInteger(period) || period < 5 || period > 3600 || !Number.isSafeInteger(counter) || counter < 0) throw new Error("That kind of code isn't supported");
  return { issuer: text(raw.issuer), account: text(raw.account), secret: base32Encode(secret), kind: raw.kind === "hotp" ? "hotp" : "totp", algorithm, digits, period, counter };
}

export const isOtpLink = (text: string) => /^\s*otpauth(-migration)?:\/\//i.test(text);

/** Reads every account in a text: links from sites, and exports of Google Authenticator, one on each line. */
export function readOtpLinks(text: string): OtpAccount[] {
  const accounts = text.split(/\r?\n/).filter(isOtpLink).flatMap((line) => readOtpLink(line.trim()));
  if (!accounts.length) throw new Error("No account found");
  return accounts;
}

function readOtpLink(link: string): OtpAccount[] {
  let url: URL;
  try { url = new URL(link); } catch { throw new Error("That link isn't valid"); }
  if (url.protocol === "otpauth-migration:") {
    // A plus sign in the data is a plus sign, not a space.
    const data = /[?&]data=([^&#]*)/.exec(link)?.[1];
    if (!data) throw new Error("That link isn't valid");
    return readMigration(Buffer.from(decode(data).replace(/ /g, "+").replace(/-/g, "+").replace(/_/g, "/"), "base64"));
  }
  const kind = /^otpauth:\/\/([^/?]*)/i.exec(link)?.[1].toLowerCase();
  if (kind !== "totp" && kind !== "hotp") throw new Error("That kind of code isn't supported");
  const label = decode(/^otpauth:\/\/[^/?]*\/?([^?#]*)/i.exec(link)?.[1] ?? "");
  const names = splitLabel(label);
  const get = (name: string) => url.searchParams.get(name) ?? undefined;
  return [checked({ issuer: get("issuer") || names.issuer, account: names.account, secret: get("secret"), kind, algorithm: get("algorithm"), digits: get("digits"), period: get("period"), counter: get("counter") })];
}

const decode = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };
function splitLabel(label: string) {
  const at = label.indexOf(":");
  return at < 0 ? { issuer: "", account: label.trim() } : { issuer: label.slice(0, at).trim(), account: label.slice(at + 1).trim() };
}

/** The link that moves an account to another app. */
export function otpLink(account: OtpAccount) {
  const label = [account.issuer, account.account].filter(Boolean).map(encodeURIComponent).join(":") || "Account";
  const values = [`secret=${account.secret}`];
  if (account.issuer) values.push(`issuer=${encodeURIComponent(account.issuer)}`);
  if (account.algorithm !== "SHA1") values.push(`algorithm=${account.algorithm}`);
  if (account.digits !== 6) values.push(`digits=${account.digits}`);
  if (account.kind === "hotp") values.push(`counter=${account.counter}`);
  else if (account.period !== 30) values.push(`period=${account.period}`);
  return `otpauth://${account.kind}/${label}?${values.join("&")}`;
}

/** Walks the fields of a protocol buffer message. */
function* fields(data: Buffer): Generator<{ id: number; value: number; bytes: Buffer }> {
  let at = 0;
  const varint = () => {
    let value = 0, scale = 1;
    for (;;) {
      if (at >= data.length || scale > 2 ** 63) throw new Error("That export can't be read");
      const byte = data[at++];
      value += (byte & 127) * scale;
      if (byte < 128) return value;
      scale *= 128;
    }
  };
  while (at < data.length) {
    const key = varint();
    const id = Math.floor(key / 8);
    if (key % 8 === 0) yield { id, value: varint(), bytes: Buffer.alloc(0) };
    else if (key % 8 === 2) {
      const length = varint();
      if (at + length > data.length) throw new Error("That export can't be read");
      yield { id, value: 0, bytes: data.subarray(at, at += length) };
    } else throw new Error("That export can't be read");
  }
}

/** The accounts in an export of Google Authenticator. */
function readMigration(data: Buffer): OtpAccount[] {
  const accounts: OtpAccount[] = [];
  for (const { id, bytes } of fields(data)) {
    if (id !== 1) continue;
    let secret: Buffer = Buffer.alloc(0), name = "", issuer = "", algorithm = 1, digits = 1, kind = 2, counter = 0;
    for (const field of fields(bytes)) {
      if (field.id === 1) secret = field.bytes;
      else if (field.id === 2) name = field.bytes.toString("utf8");
      else if (field.id === 3) issuer = field.bytes.toString("utf8");
      else if (field.id === 4) algorithm = field.value;
      else if (field.id === 5) digits = field.value;
      else if (field.id === 6) kind = field.value;
      else if (field.id === 7) counter = field.value;
    }
    const names = splitLabel(name);
    accounts.push(checked({ issuer: issuer || names.issuer, account: names.account, secret: base32Encode(secret), kind: kind === 1 ? "hotp" : "totp", algorithm: ALGORITHMS[Math.max(1, algorithm) - 1], digits: digits === 2 ? 8 : 6, counter }));
  }
  return accounts;
}
