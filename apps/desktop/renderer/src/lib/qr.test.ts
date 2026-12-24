import { describe, expect, it } from "vitest";
import { makeQr, qrPath, readQr, repair, sizeOf, type QrGrid } from "./qrCode";
import { contactText, describeQr, wifiText } from "./qrContent";
import { scanQr, type Pixels } from "./qrScan";

/** A picture of a code, turned and with shades of grey if wanted. */
function picture({ size, dark }: QrGrid, { scale = 4, angle = 0, ink = 0, paper = 255 } = {}): Pixels {
  const side = Math.ceil((size + 8) * scale * 1.45);
  const data = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const dx = (x + 0.5 - side / 2) / scale, dy = (y + 0.5 - side / 2) / scale;
    const u = Math.floor(dx * Math.cos(angle) + dy * Math.sin(angle) + size / 2), v = Math.floor(dy * Math.cos(angle) - dx * Math.sin(angle) + size / 2);
    const value = u >= 0 && v >= 0 && u < size && v < size && dark[v * size + u] ? ink : paper;
    data.set([value, value, value, 255], (y * side + x) * 4);
  }
  return { width: side, height: side, data };
}

describe("QR codes", () => {
  it("reads back what it makes, in every kind of text and size", () => {
    for (const text of ["7", "0012345", "HELLO WORLD $1.50", "https://example.com/a?b=c", "Grüße, 世界 🎉", "x".repeat(300), "y".repeat(2000)]) {
      for (const level of ["L", "M", "Q", "H"] as const) {
        const code = makeQr(text, level);
        if (code) expect(readQr(code)).toBe(text);
      }
    }
    expect(makeQr("z".repeat(2953), "L")?.size).toBe(sizeOf(40));
    expect(makeQr("z".repeat(2954), "L")).toBeNull();
  });

  it("matches the example of the standard", () => {
    // ISO/IEC 18004, annex I: the error correction of "01234567" in version 1-M.
    const block = Uint8Array.from([0x10, 0x20, 0x0c, 0x56, 0x61, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xa5, 0x24, 0xd4, 0xc1, 0xed, 0x36, 0xc7, 0x87, 0x2c, 0x55]);
    const broken = block.slice();
    for (const at of [0, 7, 13, 20, 25]) broken[at] ^= 0x5a;
    expect(repair(broken, 10)).toBe(true);
    expect(broken).toEqual(block);
    for (const at of [1, 2, 3, 4, 5, 6, 8]) broken[at] ^= 0x33;
    expect(repair(broken, 10)).toBe(false);
  });

  it("finds codes in pictures: turned, faint, light on dark, several at once", () => {
    const code = makeQr("https://example.com/hello")!;
    for (const look of [{}, { angle: 0.6 }, { angle: 2.5, scale: 3 }, { ink: 110, paper: 165 }, { ink: 235, paper: 25 }, { scale: 2 }]) expect(scanQr(picture(code, look)).map((found) => found.text)).toEqual(["https://example.com/hello"]);
    const one = picture(code), two = picture(makeQr("second one")!);
    const width = one.width + two.width, height = Math.max(one.height, two.height);
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (const [from, left] of [[one, 0], [two, one.width]] as const) for (let y = 0; y < from.height; y++) data.set(from.data.subarray(y * from.width * 4, (y + 1) * from.width * 4), (y * width + left) * 4);
    const both = scanQr({ width, height, data });
    expect(both.map((found) => found.text).sort()).toEqual(["https://example.com/hello", "second one"]);
    const [a, , c] = both.find((found) => found.text !== "second one")!.corners;
    expect(Math.round((c.x - a.x) / 4)).toBe(code.size);
    expect(scanQr({ width: 40, height: 40, data: new Uint8ClampedArray(6400).fill(255) })).toEqual([]);
  });

  it("draws one path", () => {
    expect(qrPath({ size: 2, dark: Uint8Array.from([1, 1, 0, 1]) }, 1)).toBe("M1 1h2v1h-2zM2 2h1v1h-1z");
  });
});

describe("what a code says", () => {
  it("knows links, networks and people", () => {
    expect(describeQr("https://example.com/")).toMatchObject({ kind: "link", title: "example.com", open: "https://example.com/" });
    const wifi = wifiText({ name: "Cafe; upstairs", password: 'a:b\\c"d', security: "WPA", hidden: false });
    expect(describeQr(wifi)).toMatchObject({ kind: "wifi", title: "Cafe; upstairs", copy: 'a:b\\c"d' });
    const contact = contactText({ name: "Ada Example", phone: "+1 555 0100", email: "ada@example.com", company: "Lines, Inc", website: "" });
    expect(describeQr(contact)).toMatchObject({ kind: "contact", title: "Ada Example", detail: "+1 555 0100 · ada@example.com · Lines, Inc" });
    expect(describeQr("javascript:alert(1)")).toMatchObject({ kind: "text" });
    expect(describeQr("javascript:alert(1)").open).toBeUndefined();
  });

  it("never shows or copies the key of an account", () => {
    const account = describeQr("otpauth://totp/Example:ada%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example");
    expect(account).toMatchObject({ kind: "otp", title: "Example", detail: "ada@example.com", copy: "" });
    expect(JSON.stringify(account)).not.toContain("JBSWY3DPEHPK3PXP");
  });
});
