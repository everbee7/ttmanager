import type { LabelColor, Note, NoteLabel } from "@shared/contracts";

/** Paper colours. Notes always use dark ink, so these stay light in both themes. */
export const PAPER: Record<string, { label: string; paper: string; edge: string }> = {
  yellow: { label: "Yellow", paper: "#FDF3B4", edge: "#F2DC6B" },
  orange: { label: "Orange", paper: "#FFE0B8", edge: "#F7BC7A" },
  red: { label: "Red", paper: "#FFD2CC", edge: "#F5A196" },
  pink: { label: "Pink", paper: "#FBD3E0", edge: "#F2A3BE" },
  purple: { label: "Purple", paper: "#E3D7FA", edge: "#C2A9F2" },
  blue: { label: "Blue", paper: "#CFE6FB", edge: "#97C6F2" },
  teal: { label: "Teal", paper: "#C5EEEA", edge: "#8AD6CF" },
  green: { label: "Green", paper: "#D3F2C4", edge: "#A5DB8B" },
  lime: { label: "Lime", paper: "#E6F5B5", edge: "#C4E070" },
  brown: { label: "Brown", paper: "#EBDCCB", edge: "#D1B594" },
  gray: { label: "Gray", paper: "#E7E9EE", edge: "#C3C8D2" },
  white: { label: "White", paper: "#FFFFFF", edge: "#E2E4E9" }
};

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const toHex = (rgb: number[]) => `#${rgb.map((value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, "0")).join("")}`;

/** The paper and bar colour of a note: a named paper, or a colour of the user's own ("#rrggbb"). */
export function paperOf(color: string) {
  if (/^#[0-9a-f]{6}$/i.test(color)) return { label: color.toUpperCase(), paper: color, edge: toHex(channels(color).map((value) => value * 0.86)) };
  return PAPER[color] ?? PAPER.yellow;
}

/**
 * Makes any colour usable as paper. Notes are written in dark ink, so a dark colour is
 * lightened, keeping its hue, until the ink reads well on it.
 */
export function toPaper(hex: string) {
  const rgb = channels(hex);
  const light = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  const floor = 0.74;
  if (light >= floor) return toHex(rgb);
  const mix = (floor - light) / (1 - light);
  return toHex(rgb.map((value) => value + (255 - value) * mix));
}

/** A soft paper colour of the given hue (0 to 359). */
export function paperFromHue(hue: number) {
  const s = 0.8, l = 0.86;
  const k = (n: number) => (n + hue / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}

/** A note's first line is its title; the rest is the preview. Both come from its plain text. */
export function splitNote(plain: string) {
  const lines = plain.split("\n").map((line) => line.trim()).filter(Boolean);
  // A note that starts with a list is titled by its first item, without the bullet.
  return { title: (lines[0] ?? "").replace(/^(•|\[[ x]\])\s*/, ""), preview: lines.slice(1).join(" ") };
}

/** What a note is called and the text shown under it. A title that was typed wins over the first line. */
export function noteHead(title: string, plain: string) {
  const own = title.trim();
  if (!own) return splitNote(plain);
  return { title: own, preview: plain.split("\n").map((line) => line.trim()).filter(Boolean).join(" ") };
}

/** How much of a note's checklist is ticked off. */
export function checklistProgress(content: string) {
  const done = content.split('data-checked="true"').length - 1;
  const open = content.split('data-checked="false"').length - 1;
  return { done, total: done + open };
}

/** Label colours. Like paper, they keep dark ink on a light chip in both themes. */
export const LABEL_TINT: Record<LabelColor, { label: string; chip: string; ink: string; dot: string }> = {
  gray: { label: "Gray", chip: "#E5E7EB", ink: "#374151", dot: "#6B7280" },
  red: { label: "Red", chip: "#FECACA", ink: "#991B1B", dot: "#DC2626" },
  orange: { label: "Orange", chip: "#FED7AA", ink: "#9A3412", dot: "#EA580C" },
  yellow: { label: "Yellow", chip: "#FDE68A", ink: "#854D0E", dot: "#CA8A04" },
  green: { label: "Green", chip: "#BBF7D0", ink: "#166534", dot: "#16A34A" },
  teal: { label: "Teal", chip: "#99F6E4", ink: "#115E59", dot: "#0D9488" },
  blue: { label: "Blue", chip: "#BFDBFE", ink: "#1E40AF", dot: "#2563EB" },
  purple: { label: "Purple", chip: "#DDD6FE", ink: "#5B21B6", dot: "#7C3AED" },
  pink: { label: "Pink", chip: "#FBCFE8", ink: "#9D174D", dot: "#DB2777" }
};

export function tintOf(color: string) {
  return LABEL_TINT[color as LabelColor] ?? LABEL_TINT.gray;
}

/** The labels on a note, in the order the labels are listed. Ids of labels that are gone are left out. */
export function labelsOf(ids: string[], all: NoteLabel[]) {
  return all.filter((label) => ids.includes(label.id));
}

/** Every word typed must appear somewhere in the note, in any order. */
export function noteMatches(plain: string, query: string) {
  const text = plain.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word));
}

/** Pinned first, then most recently edited. */
export function sortNotes<T extends Pick<Note, "pinned" | "updatedAtUtc" | "id">>(notes: T[]) {
  return [...notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAtUtc.localeCompare(a.updatedAtUtc) || a.id.localeCompare(b.id));
}

/** "Just now", "12 min ago", "Yesterday", then a date. */
export function editedLabel(iso: string, now = new Date()) {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((dayStart(now) - dayStart(then)) / 86_400_000);
  if (days === 0) return then.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (days === 1) return "Yesterday";
  if (days < 7) return then.toLocaleDateString([], { weekday: "long" });
  return then.toLocaleDateString([], then.getFullYear() === now.getFullYear() ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" });
}

/** Days left before a note in the trash is removed for good. */
export function trashDaysLeft(deletedAtUtc: string | null, now = new Date(), keepDays = 30) {
  if (!deletedAtUtc) return keepDays;
  const gone = Math.floor((now.getTime() - new Date(deletedAtUtc).getTime()) / 86_400_000);
  return Math.max(0, keepDays - gone);
}
