/** Reads the Markdown that Claude writes, also while it is still being written. No HTML comes out of it, only parts to show. */
export type Inline =
  | { kind: "text" | "code"; text: string }
  | { kind: "bold" | "italic" | "strike"; parts: Inline[] }
  | { kind: "link"; href: string; parts: Inline[] };
export type ListItem = { parts: Inline[]; blocks: Block[] };
export type Block =
  | { kind: "paragraph" | "heading"; level: number; lines: Inline[][] }
  | { kind: "code"; language: string; text: string }
  | { kind: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { kind: "quote"; blocks: Block[] }
  | { kind: "table"; head: Inline[][]; rows: Inline[][][] }
  | { kind: "rule" };

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`]*)$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const TABLE_LINE = /^(?=.*\|)\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

export function readMarkdown(source: string): Block[] {
  return readBlocks(source.replace(/\r\n?/g, "\n").split("\n"), 0);
}

function readBlocks(lines: string[], depth: number): Block[] {
  const blocks: Block[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at];
    if (!line.trim()) { at++; continue; }
    const fence = FENCE.exec(line);
    if (fence) {
      const end = new RegExp(`^ {0,3}${fence[1][0]}{${fence[1].length},}\\s*$`);
      const from = ++at;
      while (at < lines.length && !end.test(lines[at])) at++;
      blocks.push({ kind: "code", language: fence[2].trim().split(/\s/)[0], text: lines.slice(from, at).join("\n") });
      at++;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) { blocks.push({ kind: "heading", level: heading[1].length, lines: [readInline(heading[2])] }); at++; continue; }
    if (RULE.test(line)) { blocks.push({ kind: "rule" }); at++; continue; }
    if (QUOTE.test(line) && depth < 6) {
      const inner: string[] = [];
      while (at < lines.length && QUOTE.test(lines[at])) inner.push(QUOTE.exec(lines[at++])![1]);
      blocks.push({ kind: "quote", blocks: readBlocks(inner, depth + 1) });
      continue;
    }
    const item = ITEM.exec(line);
    if (item && depth < 6) {
      const ordered = /\d/.test(item[2]);
      const indent = item[1].length;
      const items: ListItem[] = [];
      while (at < lines.length) {
        const next = ITEM.exec(lines[at]);
        if (!next || next[1].length > indent + 1 || /\d/.test(next[2]) !== ordered || RULE.test(lines[at])) break;
        const inner: string[] = [];
        at++;
        // What is set in further than the bullet belongs to it, blank lines in between included.
        while (at < lines.length) {
          const blank = !lines[at].trim();
          const inset = /^\s*/.exec(lines[at])![0].length > indent + 1;
          if (blank ? !(at + 1 < lines.length && /^\s*/.exec(lines[at + 1])![0].length > indent + 1 && lines[at + 1].trim()) : !inset) break;
          inner.push(lines[at++]);
        }
        const cut = Math.min(...inner.filter((one) => one.trim()).map((one) => /^\s*/.exec(one)![0].length));
        items.push({ parts: readInline(next[3]), blocks: inner.length ? readBlocks(inner.map((one) => one.slice(cut)), depth + 1) : [] });
        // Items may stand apart from each other.
        if (at + 1 < lines.length && !lines[at].trim() && ITEM.exec(lines[at + 1])?.[1].length === indent) at++;
      }
      blocks.push({ kind: "list", ordered, start: ordered ? parseInt(item[2], 10) : 1, items });
      continue;
    }
    if (line.includes("|") && TABLE_LINE.test(lines[at + 1] ?? "")) {
      const head = cells(line);
      at += 2;
      const rows: Inline[][][] = [];
      while (at < lines.length && lines[at].includes("|") && lines[at].trim()) {
        const row = cells(lines[at++]);
        rows.push(head.map((_cell, index) => row[index] ?? []));
      }
      blocks.push({ kind: "table", head, rows });
      continue;
    }
    const text = [line];
    at++;
    while (at < lines.length && lines[at].trim() && !FENCE.test(lines[at]) && !HEADING.test(lines[at]) && !QUOTE.test(lines[at]) && !ITEM.test(lines[at]) && !RULE.test(lines[at])) text.push(lines[at++]);
    // Messages are written line by line, so a line break stays one.
    blocks.push({ kind: "paragraph", level: 0, lines: text.map((one) => readInline(one.trim())) });
  }
  return blocks;
}

const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((cell) => readInline(cell.trim().replace(/\\\|/g, "|")));

const TOKEN = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)|\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*|~~(?=\S)([\s\S]+?)(?<=\S)~~|\*(?=[^\s*])([^*]+?)(?<=\S)\*(?!\*)|(?<![\p{L}\p{N}_])_(?=[^\s_])([^_]+?)(?<=\S)_(?![\p{L}\p{N}_])|(https?:\/\/[^\s<>"')\]]*[^\s<>"')\].,;:!?])|\\([\\`*_{}[\]()#+\-.!|~>])/gu;

export function readInline(source: string): Inline[] {
  const parts: Inline[] = [];
  const say = (text: string) => {
    const last = parts.at(-1);
    if (last?.kind === "text") last.text += text;
    else if (text) parts.push({ kind: "text", text });
  };
  let from = 0;
  for (const found of source.matchAll(TOKEN)) {
    say(source.slice(from, found.index));
    from = found.index + found[0].length;
    const [, tick, code, label, href, bold, strike, star, line, url, escaped] = found;
    if (tick) parts.push({ kind: "code", text: code });
    else if (href) parts.push({ kind: "link", href, parts: readInline(label) });
    else if (bold) parts.push({ kind: "bold", parts: readInline(bold) });
    else if (strike) parts.push({ kind: "strike", parts: readInline(strike) });
    else if (star || line) parts.push({ kind: "italic", parts: readInline(star ?? line) });
    else if (url) parts.push({ kind: "link", href: url, parts: [{ kind: "text", text: url }] });
    else if (escaped) say(escaped);
  }
  say(source.slice(from));
  return parts;
}
