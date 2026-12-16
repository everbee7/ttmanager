/** Finding text in notes: the same rules for the list of notes and for the text of one note. */

/**
 * What to look for. The words as typed, as one phrase, when the text has that phrase;
 * otherwise each word on its own, so "milk eggs" still finds a note with both.
 */
export function termsFor(text: string, query: string) {
  const phrase = query.trim().toLowerCase();
  if (!phrase) return [];
  if (text.toLowerCase().includes(phrase)) return [phrase];
  return [...new Set(phrase.split(/\s+/).filter(Boolean))];
}

/** Where the terms are in a piece of text, first to last, never overlapping. Case is ignored. */
export function findRanges(text: string, terms: string[]) {
  const lower = text.toLowerCase();
  const found: Array<{ from: number; to: number }> = [];
  for (const term of terms) {
    if (!term) continue;
    for (let at = lower.indexOf(term); at !== -1; at = lower.indexOf(term, at + term.length)) found.push({ from: at, to: at + term.length });
  }
  found.sort((a, b) => a.from - b.from || b.to - a.to);
  const ranges: typeof found = [];
  for (const range of found) if (!ranges.length || range.from >= ranges[ranges.length - 1].to) ranges.push(range);
  return ranges;
}

/** One line of a note that has a match, cut short around the first one. */
export type FoundLine = { /** Which match of the note this is, counted from 0. */ index: number; before: string; match: string; after: string };

/** The lines of a note's text that match, with the number of matches in the whole note. */
export function findLines(plain: string, query: string, max = 3): { count: number; lines: FoundLine[] } {
  const terms = termsFor(plain, query);
  const lines: FoundLine[] = [];
  let count = 0;
  if (!terms.length) return { count, lines };
  for (const line of plain.split("\n")) {
    const ranges = findRanges(line, terms);
    if (!ranges.length) continue;
    if (lines.length < max) {
      const first = ranges[0];
      // Enough of the line before the match to place it, without pushing the match out of view.
      const start = first.from > 24 ? first.from - 20 : 0;
      lines.push({ index: count, before: (start ? "…" : "") + line.slice(start, first.from), match: line.slice(first.from, first.to), after: line.slice(first.to, first.to + 80) });
    }
    count += ranges.length;
  }
  return { count, lines };
}
