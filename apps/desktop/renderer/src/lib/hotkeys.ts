/** Converts key presses to Electron accelerator strings such as "Ctrl+Alt+T". */

type KeyInput = Pick<KeyboardEvent, "code" | "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

export type HotkeyCapture =
  | { kind: "pending"; modifiers: string[] }
  | { kind: "complete"; accelerator: string }
  | { kind: "invalid"; reason: string };

const CODE_KEYS: Record<string, string> = {
  Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Backslash: "\\", Backquote: "`",
  ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right",
  Space: "Space", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown", Insert: "Insert", Delete: "Delete",
  NumpadAdd: "numadd", NumpadSubtract: "numsub", NumpadMultiply: "nummult", NumpadDivide: "numdiv", NumpadDecimal: "numdec"
};

const MODIFIER_CODES = /^(Control|Alt|Shift|Meta|OS)(Left|Right)?$/;

function keyFromCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return `num${code.slice(6)}`;
  if (/^F([1-9]|1\d|2[0-4])$/.test(code)) return code;
  return CODE_KEYS[code] ?? null;
}

export function captureHotkey(event: KeyInput): HotkeyCapture {
  const modifiers = [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Super"].filter(Boolean) as string[];
  if (MODIFIER_CODES.test(event.code)) return { kind: "pending", modifiers };
  const key = keyFromCode(event.code);
  if (!key) return { kind: "invalid", reason: "That key can't be used" };
  const isFunctionKey = /^F\d+$/.test(key);
  // A global shortcut must not swallow normal typing, so plain keys and Shift+key are not allowed.
  const strong = event.ctrlKey || event.altKey || event.metaKey;
  if (!strong && !isFunctionKey) return { kind: "invalid", reason: "Add Ctrl, Alt or Win" };
  return { kind: "complete", accelerator: [...modifiers, key].join("+") };
}

const LABELS: Record<string, string> = {
  Super: "Win", Up: "↑", Down: "↓", Left: "←", Right: "→", PageUp: "PgUp", PageDown: "PgDn", Insert: "Ins", Delete: "Del",
  numadd: "Num +", numsub: "Num -", nummult: "Num *", numdiv: "Num /", numdec: "Num ."
};

/** Key caps for display: "Ctrl+Alt+=" -> ["Ctrl", "Alt", "="]. */
export function hotkeyParts(accelerator: string): string[] {
  if (!accelerator) return [];
  const parts = accelerator.split("+");
  // A trailing empty part means the key itself is "+", which we never produce.
  return parts.filter(Boolean).map((part) => LABELS[part] ?? (/^num\d$/.test(part) ? `Num ${part.slice(3)}` : part));
}

export function sameHotkey(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
