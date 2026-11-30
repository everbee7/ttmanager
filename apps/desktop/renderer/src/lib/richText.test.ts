import { describe, expect, it } from "vitest";
import { contentToHtml, contentToPlain, normalizeEditorHtml, plainTextToHtml } from "./richText";

describe("rich text content", () => {
  it("converts legacy plain text, turning dash lines into a bullet list", () => {
    expect(plainTextToHtml("Intro\n- one\n- two\nEnd")).toBe("<p>Intro</p><ul><li><p>one</p></li><li><p>two</p></li></ul><p>End</p>");
    expect(contentToHtml("a < b & c")).toBe("<p>a &lt; b &amp; c</p>");
  });

  it("sanitizes stored HTML", () => {
    const html = contentToHtml(`<p onclick="x()">Hi<script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">bad</a><a href="https://example.com">ok</a></p>`);
    expect(html).not.toMatch(/script|onerror|onclick|javascript:|<img/i);
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("keeps checklists but makes their checkboxes read-only", () => {
    const html = contentToHtml(`<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Done</p></div></li></ul>`);
    expect(html).toContain('data-checked="true"');
    expect(html).toMatch(/<input[^>]*disabled/);
  });

  it("builds plain-text previews", () => {
    expect(contentToPlain("<h2>Plan</h2><ul><li><p>One</p></li><li><p>Two</p></li></ul><p><strong>Bold</strong> end</p>")).toBe("Plan\n• One\n• Two\nBold end");
    expect(contentToPlain(`<ul data-type="taskList"><li data-checked="false"><div><p>Todo</p></div></li></ul>`)).toBe("[ ] Todo");
    expect(contentToPlain("plain stays\nas is")).toBe("plain stays\nas is");
    expect(contentToPlain(null)).toBe("");
  });

  it("stores an empty editor as no content", () => {
    expect(normalizeEditorHtml("<p></p>")).toBeNull();
    expect(normalizeEditorHtml("<p>  </p><p></p>")).toBeNull();
    expect(normalizeEditorHtml("<p>Text</p>")).toBe("<p>Text</p>");
  });
});
