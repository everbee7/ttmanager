import { Check, Copy } from "lucide-react";
import { Fragment, memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { readMarkdown, type Block, type Inline } from "@/lib/markdown";

/** An answer of Claude, with its headings, lists, tables and code. `tail` goes behind the last word. */
export const Markdown = memo(function Markdown({ text, tail }: { text: string; tail?: ReactNode }) {
  const blocks = useMemo(() => readMarkdown(text), [text]);
  const last = blocks.at(-1);
  const inside = last?.kind === "paragraph";
  return (
    <div className="ai-answer">
      {blocks.map((block, index) => <BlockView key={index} block={block} tail={inside && index === blocks.length - 1 ? tail : undefined} />)}
      {!inside && tail && <div>{tail}</div>}
    </div>
  );
});

function BlockView({ block, tail }: { block: Block; tail?: ReactNode }) {
  switch (block.kind) {
    case "heading": {
      const Tag = block.level <= 1 ? "h2" : block.level === 2 ? "h3" : "h4";
      return <Tag><Parts parts={block.lines[0]} /></Tag>;
    }
    case "paragraph":
      return <p>{block.lines.map((line, index) => <Fragment key={index}>{index > 0 && <br />}<Parts parts={line} /></Fragment>)}{tail}</p>;
    case "code":
      return <CodeBlock language={block.language} text={block.text} />;
    case "list": {
      const items = block.items.map((item, index) => <li key={index}><Parts parts={item.parts} />{item.blocks.map((inner, at) => <BlockView key={at} block={inner} />)}</li>);
      return block.ordered ? <ol start={block.start}>{items}</ol> : <ul>{items}</ul>;
    }
    case "quote":
      return <blockquote>{block.blocks.map((inner, index) => <BlockView key={index} block={inner} />)}</blockquote>;
    case "table":
      return (
        <div className="overflow-x-auto">
          <table>
            <thead><tr>{block.head.map((cell, index) => <th key={index}><Parts parts={cell} /></th>)}</tr></thead>
            <tbody>{block.rows.map((row, index) => <tr key={index}>{row.map((cell, at) => <td key={at}><Parts parts={cell} /></td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    case "rule":
      return <hr />;
  }
}

function Parts({ parts }: { parts: Inline[] }) {
  return <>{parts.map((part, index) => {
    switch (part.kind) {
      case "text": return <Fragment key={index}>{part.text}</Fragment>;
      case "code": return <code key={index}>{part.text}</code>;
      case "bold": return <strong key={index}><Parts parts={part.parts} /></strong>;
      case "italic": return <em key={index}><Parts parts={part.parts} /></em>;
      case "strike": return <s key={index}><Parts parts={part.parts} /></s>;
      case "link": return <a key={index} href={part.href} target="_blank" rel="noreferrer" title={part.href}><Parts parts={part.parts} /></a>;
    }
  })}</>;
}

function CodeBlock({ language, text }: { language: string; text: string }) {
  return (
    <div className="overflow-hidden rounded-[12px] border border-line bg-black/25">
      <div className="flex h-8 items-center justify-between pl-3 pr-1 text-[12px] text-muted"><span>{language}</span><CopyButton text={text} small /></div>
      <pre className="thin-scroll px-3 pb-3"><code>{text}</code></pre>
    </div>
  );
}

/** Copies a text and says so on the button itself. */
export function CopyButton({ text, small, label = "Copy" }: { text: string; small?: boolean; label?: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setDone(false), 1600);
    return () => window.clearTimeout(timer);
  }, [done]);
  const Icon = done ? Check : Copy;
  return (
    <button type="button" className={`focus-ring grid place-items-center rounded-[8px] text-muted hover:bg-surface hover:text-ink ${small ? "h-6 w-6" : "h-8 w-8"}`} aria-label={done ? "Copied" : label} title={done ? "Copied" : label} onClick={() => void navigator.clipboard.writeText(text).then(() => setDone(true)).catch(() => undefined)}>
      <Icon size={small ? 13 : 15} className={done ? "text-emerald-400" : ""} />
    </button>
  );
}
