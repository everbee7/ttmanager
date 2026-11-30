import DOMPurify from "dompurify";

/**
 * Task content is stored as HTML from the rich text editor. Older tasks hold
 * plain text, so every reader goes through these helpers.
 */

const ALLOWED_TAGS = ["p", "br", "strong", "b", "em", "i", "u", "s", "strike", "code", "pre", "blockquote", "h1", "h2", "h3", "ul", "ol", "li", "a", "label", "input", "span", "div", "hr"];
const ALLOWED_ATTR = ["href", "target", "rel", "data-type", "data-checked", "type", "checked", "disabled", "start"];

let hooksInstalled = false;
function installHooks() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A") {
      const href = node.getAttribute("href") ?? "";
      if (!/^(https?:|mailto:)/i.test(href)) node.removeAttribute("href");
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
    }
    if (node.tagName === "INPUT") {
      if (node.getAttribute("type") !== "checkbox") node.remove();
      else node.setAttribute("disabled", "");
    }
  });
}

export function looksLikeHtml(value: string) {
  return /<(p|ul|ol|li|h[1-6]|br|strong|em|blockquote|pre|code|div|span|a|s|u)\b[^>]*>/i.test(value);
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char] ?? char));
}

/** Plain text (legacy content) becomes paragraphs; "- item" lines become a bullet list. */
export function plainTextToHtml(value: string) {
  const lines = value.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) out.push(`<ul>${list.map((item) => `<li><p>${escapeHtml(item)}</p></li>`).join("")}</ul>`);
    list = [];
  };
  for (const line of lines) {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      list.push(bullet[1]);
      continue;
    }
    flush();
    out.push(line.trim() ? `<p>${escapeHtml(line)}</p>` : "<p></p>");
  }
  flush();
  return out.join("");
}

/** HTML safe to render or load into the editor, whatever format was stored. */
export function contentToHtml(value: string | null | undefined) {
  if (!value?.trim()) return "";
  installHooks();
  const html = looksLikeHtml(value) ? value : plainTextToHtml(value);
  return DOMPurify.sanitize(html, { ALLOWED_TAGS, ALLOWED_ATTR });
}

/** Plain-text preview for cards, search and tooltips. */
export function contentToPlain(value: string | null | undefined) {
  if (!value?.trim()) return "";
  if (!looksLikeHtml(value)) return value.trim();
  const doc = new DOMParser().parseFromString(contentToHtml(value), "text/html");
  doc.querySelectorAll("li").forEach((item) => {
    const checked = item.getAttribute("data-checked");
    const prefix = checked === "true" ? "[x] " : checked === "false" ? "[ ] " : "• ";
    item.insertAdjacentText("afterbegin", prefix);
  });
  doc.querySelectorAll("p, li, h1, h2, h3, blockquote, pre, br").forEach((node) => {
    // A list item already ends its line; its paragraph shouldn't add another.
    if (node.tagName === "P" && node.closest("li")) return;
    node.insertAdjacentText("afterend", "\n");
  });
  return (doc.body.textContent ?? "").replace(/[ \t ]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Editor HTML for an empty document is "<p></p>"; store that as no content. */
export function normalizeEditorHtml(html: string) {
  const text = contentToPlain(html);
  return text ? contentToHtml(html) : null;
}
