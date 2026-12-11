/** One thing said, and when (from the start of the transcript). */
type Phrase = { id: number; offsetMs: number; text: string };
export type TranscriptParagraph = { id: number; offsetMs: number; text: string };

/** Speech is transcribed phrase by phrase; roughly this many letters are spoken in a second. */
const LETTERS_PER_SECOND = 14;
/** Silence this long starts a new paragraph. */
const PAUSE_MS = 2500;
/** A paragraph this long ends at the next full stop, and is cut at twice this whatever it says. */
const LONG = 480;

/**
 * Joins the phrases of a transcript into paragraphs that read like text: a new
 * one after a pause, or when the current one has grown long and a sentence ends.
 */
export function transcriptParagraphs(phrases: Phrase[]): TranscriptParagraph[] {
  const paragraphs: TranscriptParagraph[] = [];
  let quietFrom = 0;
  for (const phrase of phrases) {
    const text = phrase.text.trim();
    if (!text) continue;
    const current = paragraphs[paragraphs.length - 1];
    const paused = phrase.offsetMs - quietFrom >= PAUSE_MS;
    const full = current ? current.text.length >= LONG * 2 || (current.text.length >= LONG && /[.!?。！？…]["')\]]?$/.test(current.text)) : false;
    if (!current || paused || full) paragraphs.push({ id: phrase.id, offsetMs: phrase.offsetMs, text });
    else current.text += ` ${text}`;
    quietFrom = phrase.offsetMs + (text.length / LETTERS_PER_SECOND) * 1000;
  }
  return paragraphs;
}

/** mm:ss, or h:mm:ss from an hour on. */
export function transcriptClock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  return hours ? `${hours}:${two(Math.floor((total % 3600) / 60))}:${two(total % 60)}` : `${two(Math.floor(total / 60))}:${two(total % 60)}`;
}

/** The transcript as plain text: each paragraph under the time it was said. */
export function transcriptPlainText(phrases: Phrase[], newline = "\n") {
  return transcriptParagraphs(phrases).map((paragraph) => `[${transcriptClock(paragraph.offsetMs)}]${newline}${paragraph.text}`).join(newline + newline);
}
