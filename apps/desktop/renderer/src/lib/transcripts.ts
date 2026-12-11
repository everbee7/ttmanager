import { format } from "date-fns";
import type { Transcript } from "@shared/contracts";
import { formatElapsed } from "./recorderEngine";

/** Languages offered for transcription: Whisper's codes, the common ones. */
export const LANGUAGES: [code: string, name: string][] = [
  ["auto", "Detect the language"],
  ["en", "English"],
  ["es", "Spanish"],
  ["fr", "French"],
  ["de", "German"],
  ["it", "Italian"],
  ["pt", "Portuguese"],
  ["nl", "Dutch"],
  ["sv", "Swedish"],
  ["no", "Norwegian"],
  ["da", "Danish"],
  ["fi", "Finnish"],
  ["pl", "Polish"],
  ["cs", "Czech"],
  ["ro", "Romanian"],
  ["hu", "Hungarian"],
  ["el", "Greek"],
  ["uk", "Ukrainian"],
  ["ru", "Russian"],
  ["tr", "Turkish"],
  ["ar", "Arabic"],
  ["he", "Hebrew"],
  ["hi", "Hindi"],
  ["id", "Indonesian"],
  ["vi", "Vietnamese"],
  ["th", "Thai"],
  ["zh", "Chinese"],
  ["ja", "Japanese"],
  ["ko", "Korean"]
];

/** The name of a language code, or "" when it is unknown or not set. */
export function languageName(code: string) {
  if (!code || code === "auto") return "";
  return LANGUAGES.find(([known]) => known === code)?.[1] ?? code.toUpperCase();
}

/** What a transcript is called in lists: its title, else its first words, else when it was made. */
export function transcriptTitle(item: Pick<Transcript, "title" | "preview" | "startedAtUtc">) {
  const title = item.title.trim();
  if (title) return title;
  const preview = item.preview.trim();
  if (preview) return preview.length > 80 ? `${preview.slice(0, 80).trimEnd()}…` : preview;
  const started = Date.parse(item.startedAtUtc);
  return Number.isNaN(started) ? "Transcript" : `Transcript · ${format(started, "MMM d, h:mm a")}`;
}

/** The transcript as plain text, one timed line for each thing said. */
export function transcriptText(item: Pick<Transcript, "segments">) {
  return (item.segments ?? []).map((segment) => `[${formatElapsed(segment.offsetMs)}] ${segment.text}`).join("\n");
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The transcript as the content of a note: a heading, then a paragraph for each thing said. */
export function transcriptHtml(item: Pick<Transcript, "title" | "preview" | "startedAtUtc" | "segments">) {
  const started = Date.parse(item.startedAtUtc);
  const heading = item.title.trim() || (Number.isNaN(started) ? "Transcript" : `Transcript · ${format(started, "MMM d, yyyy h:mm a")}`);
  return `<h2>${escapeHtml(heading)}</h2>${(item.segments ?? []).map((segment) => `<p>${escapeHtml(segment.text)}</p>`).join("")}`;
}
