import { format } from "date-fns";
import type { Transcript } from "@shared/contracts";
import { transcriptParagraphs, transcriptPlainText } from "../../../electron/src/transcriptText";

export { transcriptParagraphs, type TranscriptParagraph } from "../../../electron/src/transcriptText";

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

/** The transcript as plain text: each paragraph under the time it was said. */
export function transcriptText(item: Pick<Transcript, "segments">) {
  return transcriptPlainText(item.segments ?? []);
}

/** How many words were said. */
export function wordCount(item: Pick<Transcript, "segments">) {
  return (item.segments ?? []).reduce((sum, segment) => sum + (segment.text.trim().match(/\S+/g)?.length ?? 0), 0);
}

/** Where a search text occurs in a text, ignoring case: the start of each hit. */
export function findHits(text: string, find: string) {
  const needle = find.trim().toLowerCase();
  const hits: number[] = [];
  if (!needle) return hits;
  const hay = text.toLowerCase();
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + needle.length)) hits.push(at);
  return hits;
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The transcript as the content of a note: a heading, when it was said, then its paragraphs. */
export function transcriptHtml(item: Pick<Transcript, "title" | "preview" | "startedAtUtc" | "segments">) {
  const started = Date.parse(item.startedAtUtc);
  const heading = item.title.trim() || (Number.isNaN(started) ? "Transcript" : `Transcript · ${format(started, "MMM d, yyyy h:mm a")}`);
  const when = item.title.trim() && !Number.isNaN(started) ? `<p>${escapeHtml(format(started, "MMM d, yyyy · h:mm a"))}</p>` : "";
  return `<h2>${escapeHtml(heading)}</h2>${when}${transcriptParagraphs(item.segments ?? []).map((paragraph) => `<p>${escapeHtml(paragraph.text)}</p>`).join("")}`;
}
