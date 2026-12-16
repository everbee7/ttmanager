import { describe, expect, it } from "vitest";
import { findLines, findRanges, termsFor } from "./find";

describe("finding text in notes", () => {
  it("looks for the phrase when the text has it, and for each word otherwise", () => {
    expect(termsFor("Buy milk and eggs", "Milk AND")).toEqual(["milk and"]);
    expect(termsFor("Buy milk and eggs", "eggs milk")).toEqual(["eggs", "milk"]);
    expect(termsFor("anything", "  ")).toEqual([]);
  });

  it("finds every match in order, ignoring case, without overlaps", () => {
    expect(findRanges("Aa aA a", ["aa"])).toEqual([{ from: 0, to: 2 }, { from: 3, to: 5 }]);
    expect(findRanges("aaa", ["aa"])).toEqual([{ from: 0, to: 2 }]);
    expect(findRanges("milk, eggs, milk", ["eggs", "milk"])).toEqual([{ from: 0, to: 4 }, { from: 6, to: 10 }, { from: 12, to: 16 }]);
    expect(findRanges("nothing here", ["zzz"])).toEqual([]);
  });

  it("lists the matching lines with the number of each line's first match", () => {
    const found = findLines("first line\nsecond has two: line line\nthird\nfourth line", "LINE", 2);
    expect(found.count).toBe(4);
    expect(found.lines).toEqual([
      { index: 0, before: "first ", match: "line", after: "" },
      { index: 1, before: "second has two: ", match: "line", after: " line" }
    ]);
  });

  it("cuts a long line short before the match", () => {
    const [line] = findLines(`${"x".repeat(60)} needle after`, "needle").lines;
    expect(line.before.startsWith("…")).toBe(true);
    expect(line.before.length).toBe(21);
    expect(line.match).toBe("needle");
  });
});
