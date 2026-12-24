import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, checked, codeAt, hotp, otpLink, readOtpLinks } from "../../../electron/src/otp";

const ascii = (text: string) => Buffer.from(text, "ascii");

describe("one-time codes", () => {
  it("counts like RFC 4226", () => {
    expect([0, 1, 2, 9].map((count) => hotp(ascii("12345678901234567890"), count))).toEqual(["755224", "287082", "359152", "520489"]);
  });

  it("follows the clock like RFC 6238", () => {
    const seed = "1234567890".repeat(7);
    const at = (seconds: number, algorithm: "SHA1" | "SHA256" | "SHA512", length: number) => codeAt(checked({ secret: base32Encode(ascii(seed.slice(0, length))), algorithm, digits: 8 }), seconds * 1000).code;
    expect([59, 1111111109, 20000000000].map((time) => at(time, "SHA1", 20))).toEqual(["94287082", "07081804", "65353130"]);
    expect(at(59, "SHA256", 32)).toBe("46119246");
    expect(at(59, "SHA512", 64)).toBe("90693936");
    expect(codeAt(checked({ secret: "JBSWY3DPEHPK3PXP" }), 59_000).until).toBe(60_000);
  });

  it("takes keys as people type them", () => {
    expect(base32Decode("jbsw y3dp-ehpk 3pxp==")).toEqual(base32Decode("JBSWY3DPEHPK3PXP"));
    for (const wrong of ["", "not a key!", "01890"]) expect(() => checked({ secret: wrong })).toThrow("That key isn't valid");
    expect(() => checked({ secret: "JBSWY3DP", digits: 12 })).toThrow();
  });

  it("reads links and writes them again", () => {
    const link = "otpauth://totp/Example%20Co:ada%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example%20Co&algorithm=SHA256&digits=8&period=60";
    const [account] = readOtpLinks(link);
    expect(account).toEqual({ issuer: "Example Co", account: "ada@example.com", secret: "JBSWY3DPEHPK3PXP", kind: "totp", algorithm: "SHA256", digits: 8, period: 60, counter: 0 });
    expect(readOtpLinks(otpLink(account))).toEqual([account]);
    expect(readOtpLinks("otpauth://hotp/Bob?secret=JBSWY3DP&counter=4")[0]).toMatchObject({ kind: "hotp", account: "Bob", counter: 4 });
    expect(readOtpLinks(`first line\r\n${link}\r\notpauth://totp/Two?secret=JBSWY3DP`)).toHaveLength(2);
    expect(() => readOtpLinks("https://example.com")).toThrow("No account found");
  });

  it("reads an export of Google Authenticator", () => {
    const field = (id: number, bytes: Buffer) => Buffer.concat([Buffer.from([(id << 3) | 2, bytes.length]), bytes]);
    const number = (id: number, value: number) => Buffer.from([id << 3, value]);
    const one = Buffer.concat([field(1, base32Decode("JBSWY3DPEHPK3PXP")!), field(2, Buffer.from("Example:ada@example.com")), field(3, Buffer.from("Example")), number(4, 1), number(5, 1), number(6, 2)]);
    const two = Buffer.concat([field(1, ascii("12345678901234567890")), field(2, Buffer.from("bob")), number(4, 2), number(5, 2), number(6, 1), number(7, 5)]);
    const data = Buffer.concat([field(1, one), field(1, two), number(2, 1), number(3, 1)]).toString("base64");
    const accounts = readOtpLinks(`otpauth-migration://offline?data=${encodeURIComponent(data)}`);
    expect(accounts[0]).toMatchObject({ issuer: "Example", account: "ada@example.com", secret: "JBSWY3DPEHPK3PXP", kind: "totp", digits: 6 });
    expect(accounts[1]).toMatchObject({ issuer: "", account: "bob", algorithm: "SHA256", kind: "hotp", digits: 8, counter: 5 });
    expect(() => readOtpLinks("otpauth-migration://offline?data=CgU%3D")).toThrow("That export can't be read");
  });
});
