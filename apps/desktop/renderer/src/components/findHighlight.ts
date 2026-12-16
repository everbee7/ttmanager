import { Extension } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { findRanges, termsFor } from "@/lib/find";

export type FindRequest = { query: string; index: number };
type FindState = FindRequest & { count: number; decorations: DecorationSet };

export const findKey = new PluginKey<FindState>("find");

function build(doc: Node, request: FindRequest): FindState {
  const blocks: Array<{ at: number; text: string }> = [];
  if (request.query.trim()) {
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      // One character for each position inside the block, so a match maps straight back to the document.
      let text = "";
      node.forEach((child) => { text += child.isText ? child.text ?? "" : "￼".repeat(child.nodeSize); });
      blocks.push({ at: pos + 1, text });
      return false;
    });
  }
  const terms = termsFor(blocks.map((block) => block.text).join("\n"), request.query);
  const spans = blocks.flatMap((block) => findRanges(block.text, terms).map((range) => ({ from: block.at + range.from, to: block.at + range.to })));
  const current = spans.length ? ((request.index % spans.length) + spans.length) % spans.length : -1;
  return {
    ...request,
    count: spans.length,
    decorations: DecorationSet.create(doc, spans.map((span, at) => Decoration.inline(span.from, span.to, { class: at === current ? "find-hit find-current" : "find-hit" })))
  };
}

/** Marks the text that is being looked for in an editor, and one match as the current one. */
export const FindHighlight = Extension.create({
  name: "findHighlight",
  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key: findKey,
        state: {
          init: (_config, state) => build(state.doc, { query: "", index: 0 }),
          apply(tr, previous) {
            const request = tr.getMeta(findKey) as FindRequest | undefined;
            if (request) return build(tr.doc, request);
            if (tr.docChanged && previous.query) return build(tr.doc, previous);
            return tr.docChanged ? { ...previous, decorations: previous.decorations.map(tr.mapping, tr.doc) } : previous;
          }
        },
        props: { decorations: (state) => findKey.getState(state)?.decorations }
      })
    ];
  }
});
