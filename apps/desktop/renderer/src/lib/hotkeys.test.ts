import { describe, expect, it } from "vitest";
import { captureHotkey, hotkeyParts, sameHotkey } from "./hotkeys";

const press = (code: string, mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", boolean>> = {}) =>
  captureHotkey({ code, key: "", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });

describe("hotkey capture", () => {
  it("builds accelerators in a stable modifier order", () => {
    expect(press("KeyT", { altKey: true, ctrlKey: true })).toEqual({ kind: "complete", accelerator: "Ctrl+Alt+T" });
    expect(press("Equal", { ctrlKey: true, altKey: true })).toEqual({ kind: "complete", accelerator: "Ctrl+Alt+=" });
    expect(press("Digit0", { ctrlKey: true, shiftKey: true })).toEqual({ kind: "complete", accelerator: "Ctrl+Shift+0" });
    expect(press("ArrowUp", { metaKey: true, altKey: true })).toEqual({ kind: "complete", accelerator: "Alt+Super+Up" });
    expect(press("Numpad5", { ctrlKey: true })).toEqual({ kind: "complete", accelerator: "Ctrl+num5" });
  });

  it("waits while only modifiers are held", () => {
    expect(press("ControlLeft", { ctrlKey: true })).toEqual({ kind: "pending", modifiers: ["Ctrl"] });
    expect(press("AltRight", { ctrlKey: true, altKey: true })).toEqual({ kind: "pending", modifiers: ["Ctrl", "Alt"] });
  });

  it("rejects shortcuts that would swallow normal typing", () => {
    expect(press("KeyA").kind).toBe("invalid");
    expect(press("KeyA", { shiftKey: true }).kind).toBe("invalid");
    expect(press("Space").kind).toBe("invalid");
    expect(press("Enter", { ctrlKey: true }).kind).toBe("invalid");
  });

  it("allows function keys on their own", () => {
    expect(press("F9")).toEqual({ kind: "complete", accelerator: "F9" });
    expect(press("F12", { shiftKey: true })).toEqual({ kind: "complete", accelerator: "Shift+F12" });
  });

  it("formats key caps and compares case-insensitively", () => {
    expect(hotkeyParts("Ctrl+Alt+=")).toEqual(["Ctrl", "Alt", "="]);
    expect(hotkeyParts("Alt+Super+Up")).toEqual(["Alt", "Win", "↑"]);
    expect(hotkeyParts("Ctrl+num5")).toEqual(["Ctrl", "Num 5"]);
    expect(hotkeyParts("")).toEqual([]);
    expect(sameHotkey("Ctrl+Alt+T", " ctrl+alt+t ")).toBe(true);
  });
});
