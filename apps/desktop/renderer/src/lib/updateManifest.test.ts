// @vitest-environment node
import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { compareVersions, isUpdateFileName, readSignedManifest, signManifest, type UpdateManifest } from "../../../electron/src/updateManifest";

const keys = () => {
  const pair = crypto.generateKeyPairSync("ed25519");
  return { secret: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(), open: pair.publicKey.export({ type: "spki", format: "pem" }).toString() };
};
const manifest: UpdateManifest = { version: "1.6.0", releasedAt: "2026-12-18T00:00:00.000Z", files: { installer: { name: "TT Manager Setup 1.6.0.exe", size: 10, sha512: "a".repeat(128) }, portable: { name: "TT Manager 1.6.0.exe", size: 12, sha512: "b".repeat(128) } } };

describe("compareVersions", () => {
  it("orders by number, not by text", () => {
    expect(compareVersions("1.5.10", "1.5.9")).toBeGreaterThan(0);
    expect(compareVersions("1.5.3", "1.6.0")).toBeLessThan(0);
    expect(compareVersions("2.0.0", "2.0.0")).toBe(0);
  });
});

describe("isUpdateFileName", () => {
  it("accepts the two files of a version and nothing with a path", () => {
    expect(isUpdateFileName("TT Manager Setup 1.6.0.exe")).toBe(true);
    expect(isUpdateFileName("TT Manager 1.6.0.exe")).toBe(true);
    expect(isUpdateFileName("..\\TT Manager 1.6.0.exe")).toBe(false);
    expect(isUpdateFileName("evil.exe")).toBe(false);
    expect(isUpdateFileName("TT Manager 1.6.0.exe/../../x")).toBe(false);
  });
});

describe("readSignedManifest", () => {
  it("reads a manifest signed with the right key", () => {
    const { secret, open } = keys();
    expect(readSignedManifest(signManifest(manifest, secret), open)).toEqual(manifest);
  });

  it("refuses one signed with another key", () => {
    const { open } = keys();
    expect(() => readSignedManifest(signManifest(manifest, keys().secret), open)).toThrow(/not signed/);
  });

  it("refuses one changed after signing", () => {
    const { secret, open } = keys();
    const sent = JSON.parse(signManifest(manifest, secret));
    sent.manifest = sent.manifest.replace("1.6.0", "9.9.9");
    expect(() => readSignedManifest(JSON.stringify(sent), open)).toThrow(/not signed/);
  });

  it("refuses a signed manifest that names a strange file", () => {
    const { secret, open } = keys();
    const bad = { ...manifest, files: { installer: { ...manifest.files.installer!, name: "..\\..\\evil.exe" } } };
    expect(() => readSignedManifest(signManifest(bad, secret), open)).toThrow(/does not accept/);
  });

  it("refuses rubbish", () => {
    const { open } = keys();
    expect(() => readSignedManifest("<html>", open)).toThrow(/unreadable/);
    expect(() => readSignedManifest("{}", open)).toThrow(/unreadable/);
  });
});
