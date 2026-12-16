import { describe, expect, it } from "vitest";
import { editedLabel, noteMatches, paperFromHue, paperOf, toPaper, sortNotes, splitNote, trashDaysLeft, checklistProgress, labelsOf, noteHead, tintOf } from "./notes";

describe("paper colours", () => {
  it("takes named papers and the user's own colours", () => {
    expect(paperOf("teal").paper).toBe("#C5EEEA");
    expect(paperOf("nope").paper).toBe(paperOf("yellow").paper);
    expect(paperOf("#C8E0FF")).toEqual({ label: "#C8E0FF", paper: "#C8E0FF", edge: "#acc1db" });
  });
  it("lightens a dark colour until dark ink reads on it, and leaves a light one alone", () => {
    expect(toPaper("#ffeecc")).toBe("#ffeecc");
    const light = toPaper("#102060");
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(light.slice(at, at + 2), 16));
    expect((0.299 * r + 0.587 * g + 0.114 * b) / 255).toBeGreaterThan(0.73);
    expect(b).toBeGreaterThan(r);
    expect(paperFromHue(0)).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("notes", () => {
  it("uses the first line as the title", () => {
    expect(splitNote("\n  Groceries \n• milk\n\n• eggs")).toEqual({ title: "Groceries", preview: "• milk • eggs" });
    expect(splitNote("   ")).toEqual({ title: "", preview: "" });
    expect(splitNote("[ ] Buy milk\n[x] Eggs").title).toBe("Buy milk");
    expect(splitNote("• First").title).toBe("First");
  });

  it("matches every word in any order", () => {
    expect(noteMatches("Call the dentist on Monday", "monday DENT")).toBe(true);
    expect(noteMatches("Call the dentist on Monday", "monday plumber")).toBe(false);
    expect(noteMatches("anything", "  ")).toBe(true);
  });

  it("lists pinned notes first, then the newest", () => {
    const notes = [
      { id: "a", pinned: false, updatedAtUtc: "2026-03-01T10:00:00Z" },
      { id: "b", pinned: true, updatedAtUtc: "2026-01-01T10:00:00Z" },
      { id: "c", pinned: false, updatedAtUtc: "2026-03-02T10:00:00Z" }
    ];
    expect(sortNotes(notes).map((note) => note.id)).toEqual(["b", "c", "a"]);
  });

  it("describes when a note was edited", () => {
    const now = new Date(2026, 2, 10, 15, 0, 0);
    expect(editedLabel(new Date(2026, 2, 10, 14, 59, 40).toISOString(), now)).toBe("Just now");
    expect(editedLabel(new Date(2026, 2, 10, 14, 35, 0).toISOString(), now)).toBe("25 min ago");
    expect(editedLabel(new Date(2026, 2, 9, 23, 0, 0).toISOString(), now)).toBe("Yesterday");
    expect(editedLabel("not a date", now)).toBe("");
  });

  it("counts down the days a note stays in the trash", () => {
    const now = new Date("2026-03-10T12:00:00Z");
    expect(trashDaysLeft("2026-03-10T08:00:00Z", now)).toBe(30);
    expect(trashDaysLeft("2026-02-20T12:00:00Z", now)).toBe(12);
    expect(trashDaysLeft("2025-01-01T00:00:00Z", now)).toBe(0);
  });

  it("uses a typed title before the first line", () => {
    expect(noteHead("", "Buy milk\nand eggs")).toEqual({ title: "Buy milk", preview: "and eggs" });
    expect(noteHead("  Shopping ", "Buy milk\nand eggs")).toEqual({ title: "Shopping", preview: "Buy milk and eggs" });
  });

  it("counts the ticked lines of a checklist", () => {
    const item = (checked: boolean) => `<li data-type="taskItem" data-checked="${checked}"><p>x</p></li>`;
    expect(checklistProgress("<p>No list</p>")).toEqual({ done: 0, total: 0 });
    expect(checklistProgress(`<ul data-type="taskList">${item(true)}${item(false)}${item(true)}</ul>`)).toEqual({ done: 2, total: 3 });
  });

  it("keeps a note's labels in list order and drops ones that are gone", () => {
    const all = [{ id: "a", name: "To do", color: "blue" as const }, { id: "b", name: "Done", color: "green" as const }];
    expect(labelsOf(["b", "zz", "a"], all).map((label) => label.name)).toEqual(["To do", "Done"]);
    expect(tintOf("nope")).toBe(tintOf("gray"));
  });

  it("falls back to yellow paper for an unknown colour", () => {
    expect(paperOf("no-such-colour")).toBe(paperOf("yellow"));
  });
});
