import crypto from "node:crypto";

export type UpdateFile = { name: string; size: number; sha512: string };
export type UpdateManifest = { version: string; releasedAt: string; files: { installer?: UpdateFile; portable?: UpdateFile } };

/** The only names an update file may have: nothing with a path in it. */
const FILE_NAME = /^TT Manager( Setup)? \d+\.\d+\.\d+\.exe$/;
const VERSION = /^\d+\.\d+\.\d+$/;

/** Below zero when `a` is the older version, above when it is the newer. */
export function compareVersions(a: string, b: string) {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let index = 0; index < 3; index++) {
    const difference = (left[index] || 0) - (right[index] || 0);
    if (difference) return difference;
  }
  return 0;
}

export function isUpdateFileName(name: string) {
  return FILE_NAME.test(name);
}

/** What goes on the server: the manifest as text, and the signature of exactly that text. */
export function signManifest(manifest: UpdateManifest, privateKeyPem: string) {
  const text = JSON.stringify(manifest);
  return JSON.stringify({ manifest: text, signature: crypto.sign(null, Buffer.from(text, "utf8"), privateKeyPem).toString("base64") });
}

/**
 * Reads what the server sent. The manifest only counts when it was signed with the key
 * this app was built with: the server is reached over the plain network, and what it names
 * gets installed, so nothing unsigned is believed.
 */
export function readSignedManifest(body: string, publicKeyPem: string): UpdateManifest {
  let envelope: { manifest?: unknown; signature?: unknown };
  try {
    envelope = JSON.parse(body);
  } catch {
    throw new Error("The update server sent something unreadable");
  }
  if (typeof envelope?.manifest !== "string" || typeof envelope?.signature !== "string") throw new Error("The update server sent something unreadable");
  let signed = false;
  try {
    signed = crypto.verify(null, Buffer.from(envelope.manifest, "utf8"), publicKeyPem, Buffer.from(envelope.signature, "base64"));
  } catch {
    signed = false;
  }
  if (!signed) throw new Error("The update is not signed by the maker of this app");
  const raw = JSON.parse(envelope.manifest) as Partial<UpdateManifest>;
  if (typeof raw.version !== "string" || !VERSION.test(raw.version)) throw new Error("The update has no version");
  const file = (value: unknown): UpdateFile | undefined => {
    const one = value as Partial<UpdateFile> | undefined;
    if (!one) return undefined;
    if (typeof one.name !== "string" || !isUpdateFileName(one.name) || !Number.isInteger(one.size) || (one.size as number) <= 0 || typeof one.sha512 !== "string" || !/^[0-9a-f]{128}$/.test(one.sha512)) throw new Error("The update names a file this app does not accept");
    return { name: one.name, size: one.size as number, sha512: one.sha512 };
  };
  return { version: raw.version, releasedAt: String(raw.releasedAt ?? ""), files: { installer: file(raw.files?.installer), portable: file(raw.files?.portable) } };
}
