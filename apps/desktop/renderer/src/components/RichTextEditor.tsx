import { EditorContent, Extension, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import { Bold, Code, Heading2, Italic, Link2, List, ListChecks, ListOrdered, Redo2, SquareCode, Strikethrough, TextQuote, Underline, Undo2 } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef } from "react";
import { FindHighlight, findKey, type FindRequest } from "@/components/findHighlight";
import { contentToHtml } from "@/lib/richText";

/** The keys chat programs use for a quote, code in a line, and a block of code, next to the editor's own. */
const ChatKeys = Extension.create({
  name: "chatKeys",
  addKeyboardShortcuts() {
    return {
      "Mod-Shift-9": () => this.editor.commands.toggleBlockquote(),
      "Mod-Shift-c": () => this.editor.commands.toggleCode(),
      "Mod-Alt-Shift-c": () => this.editor.commands.toggleCodeBlock()
    };
  }
});

type Props = {
  value: string | null;
  onChange: (html: string) => void;
  placeholder?: string;
  /** Changing this resets the editor to `value` (e.g. a different task was opened). */
  resetKey?: string | number;
  /** Accessible name of the text box. */
  label?: string;
  /** A shorter box, for forms with several editors. */
  compact?: boolean;
  /**
   * "fill" takes the whole height of its parent with no frame of its own.
   * "sticky" does the same with a short toolbar underneath, for small note windows.
   */
  layout?: "boxed" | "fill" | "sticky";
  /** Put the cursor at the end of the text when the editor appears. */
  autoFocus?: boolean;
  /** Text to mark in the note, with the match to bring into view. */
  find?: FindRequest | null;
  /** How many matches there are, whenever that changes. */
  onFindCount?: (count: number) => void;
};

export function RichTextEditor({ value, onChange, placeholder, resetKey, label, compact, layout = "boxed", autoFocus, find, onFindCount }: Props) {
  // Only reload content when the task changes, not on every keystroke.
  const initial = useMemo(() => contentToHtml(value), [resetKey]);
  // In the fill layouts the padding belongs to the text box, so the whole area is editable.
  const fillClass = layout === "sticky" ? " px-3 pb-1 pt-1" : layout === "fill" ? " px-5 py-4" : "";
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        link: { openOnClick: false, autolink: true, defaultProtocol: "https", protocols: ["http", "https", "mailto"] }
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: placeholder ?? "Write something..." }),
      FindHighlight,
      ChatKeys
    ],
    content: initial,
    editorProps: {
      // Copied text keeps the lines as written: one line break between lines, not a blank line.
      clipboardTextSerializer: (slice) => slice.content.textBetween(0, slice.content.size, "\n", (leaf) => (leaf.type.name === "hardBreak" ? "\n" : "")),
      attributes: { class: `rich-text rich-text-editor focus:outline-none${fillClass}`, "aria-label": label ?? "Content", role: "textbox", "aria-multiline": "true" }
    },
    onUpdate: ({ editor: current }) => onChange(current.getHTML()),
    autofocus: autoFocus ? "end" : false,
    immediatelyRender: true
  });

  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.commands.setContent(initial, { emitUpdate: false });
  }, [editor, initial]);

  const findQuery = find?.query ?? "";
  const findIndex = find?.index ?? 0;
  const reportCount = useRef(onFindCount);
  reportCount.current = onFindCount;
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta(findKey, { query: findQuery, index: findIndex }));
    if (!findQuery) return;
    // The match that is current comes into view, in the middle where it is easy to see.
    const frame = requestAnimationFrame(() => editor.view.dom.querySelector(".find-current")?.scrollIntoView({ block: "center", inline: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [editor, findQuery, findIndex, initial]);
  useEffect(() => {
    if (!editor) return;
    let last = -1;
    const report = () => {
      const count = findKey.getState(editor.state)?.count ?? 0;
      if (count !== last) reportCount.current?.((last = count));
    };
    report();
    editor.on("transaction", report);
    return () => { editor.off("transaction", report); };
  }, [editor]);

  if (layout !== "boxed") {
    const sticky = layout === "sticky";
    return (
      <div className="flex h-full min-h-0 flex-col">
        {editor && !sticky && <Toolbar editor={editor} />}
        <EditorContent editor={editor} className={`rich-text-fill scroll-smooth-ui min-h-0 flex-1 overflow-auto font-normal text-ink ${sticky ? "text-[13.5px]" : "text-[14px]"}`} onClick={(event) => { if (event.target === event.currentTarget) editor?.commands.focus("end"); }} />
        {editor && sticky && <Toolbar editor={editor} basic />}
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-[10px] border border-line bg-surface focus-within:border-accent focus-within:shadow-[0_0_0_2px_hsl(var(--accent)/0.28)]">
      {editor && <Toolbar editor={editor} />}
      <EditorContent editor={editor} className={`scroll-smooth-ui overflow-auto px-3 py-2 text-[13px] font-normal text-ink ${compact ? "rich-text-compact max-h-[220px] min-h-[76px]" : "max-h-[320px] min-h-[120px]"}`} />
    </div>
  );
}

function Toolbar({ editor, basic }: { editor: Editor; basic?: boolean }) {
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      underline: current.isActive("underline"),
      strike: current.isActive("strike"),
      heading: current.isActive("heading", { level: 2 }),
      bullet: current.isActive("bulletList"),
      ordered: current.isActive("orderedList"),
      task: current.isActive("taskList"),
      quote: current.isActive("blockquote"),
      inlineCode: current.isActive("code"),
      code: current.isActive("codeBlock"),
      link: current.isActive("link"),
      canUndo: current.can().undo(),
      canRedo: current.can().redo()
    })
  });
  const chain = () => editor.chain().focus();
  function toggleLink() {
    if (editor.isActive("link")) {
      chain().extendMarkRange("link").unsetLink().run();
      return;
    }
    const url = window.prompt("Link URL", "https://");
    if (!url || url === "https://") return;
    chain().extendMarkRange("link").setLink({ href: url }).run();
  }
  if (basic) {
    return (
      <div className="note-toolbar flex shrink-0 items-center gap-0 px-1.5 py-1" role="toolbar" aria-label="Formatting">
        <ToolButton label="Bold (Ctrl+B)" active={active.bold} onClick={() => chain().toggleBold().run()}><Bold size={14} /></ToolButton>
        <ToolButton label="Italic (Ctrl+I)" active={active.italic} onClick={() => chain().toggleItalic().run()}><Italic size={14} /></ToolButton>
        <ToolButton label="Strikethrough" active={active.strike} onClick={() => chain().toggleStrike().run()}><Strikethrough size={14} /></ToolButton>
        <ToolButton label="Bullet list" active={active.bullet} onClick={() => chain().toggleBulletList().run()}><List size={14} /></ToolButton>
        <ToolButton label="Checklist" active={active.task} onClick={() => chain().toggleTaskList().run()}><ListChecks size={14} /></ToolButton>
        <ToolButton label="Quote (Ctrl+Shift+9)" active={active.quote} onClick={() => chain().toggleBlockquote().run()}><TextQuote size={14} /></ToolButton>
        <ToolButton label="Code (Ctrl+Shift+C)" active={active.inlineCode} onClick={() => chain().toggleCode().run()}><Code size={14} /></ToolButton>
        <ToolButton label="Code block (Ctrl+Alt+Shift+C)" active={active.code} onClick={() => chain().toggleCodeBlock().run()}><SquareCode size={14} /></ToolButton>
      </div>
    );
  }
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-0 border-b border-line bg-panel/60 px-1 py-1" role="toolbar" aria-label="Formatting">
      <ToolButton label="Bold (Ctrl+B)" active={active.bold} onClick={() => chain().toggleBold().run()}><Bold size={14} /></ToolButton>
      <ToolButton label="Italic (Ctrl+I)" active={active.italic} onClick={() => chain().toggleItalic().run()}><Italic size={14} /></ToolButton>
      <ToolButton label="Underline (Ctrl+U)" active={active.underline} onClick={() => chain().toggleUnderline().run()}><Underline size={14} /></ToolButton>
      <ToolButton label="Strikethrough" active={active.strike} onClick={() => chain().toggleStrike().run()}><Strikethrough size={14} /></ToolButton>
      <Divider />
      <ToolButton label="Heading" active={active.heading} onClick={() => chain().toggleHeading({ level: 2 }).run()}><Heading2 size={14} /></ToolButton>
      <ToolButton label="Bullet list" active={active.bullet} onClick={() => chain().toggleBulletList().run()}><List size={14} /></ToolButton>
      <ToolButton label="Numbered list" active={active.ordered} onClick={() => chain().toggleOrderedList().run()}><ListOrdered size={14} /></ToolButton>
      <ToolButton label="Checklist" active={active.task} onClick={() => chain().toggleTaskList().run()}><ListChecks size={14} /></ToolButton>
      <ToolButton label="Quote (Ctrl+Shift+9)" active={active.quote} onClick={() => chain().toggleBlockquote().run()}><TextQuote size={14} /></ToolButton>
      <ToolButton label="Code (Ctrl+Shift+C)" active={active.inlineCode} onClick={() => chain().toggleCode().run()}><Code size={14} /></ToolButton>
      <ToolButton label="Code block (Ctrl+Alt+Shift+C)" active={active.code} onClick={() => chain().toggleCodeBlock().run()}><SquareCode size={14} /></ToolButton>
      <ToolButton label={active.link ? "Remove link" : "Add link"} active={active.link} onClick={toggleLink}><Link2 size={14} /></ToolButton>
      <Divider />
      <ToolButton label="Undo (Ctrl+Z)" disabled={!active.canUndo} onClick={() => chain().undo().run()}><Undo2 size={14} /></ToolButton>
      <ToolButton label="Redo (Ctrl+Y)" disabled={!active.canRedo} onClick={() => chain().redo().run()}><Redo2 size={14} /></ToolButton>
    </div>
  );
}

function ToolButton({ label, active, disabled, onClick, children }: { label: string; active?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`focus-ring inline-flex h-7 w-[26px] items-center justify-center rounded-[6px] transition disabled:opacity-35 ${active ? "bg-accent/20 text-accent" : "text-muted hover:bg-surface hover:text-ink"}`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={active}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <span className="mx-0.5 h-4 w-px bg-line" aria-hidden="true" />;
}

/** Read-only rendering of rich text content (sanitized). */
export function RichTextView({ value, className }: { value: string | null | undefined; className?: string }) {
  const html = useMemo(() => contentToHtml(value), [value]);
  if (!html) return null;
  return <div className={`rich-text ${className ?? ""}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
