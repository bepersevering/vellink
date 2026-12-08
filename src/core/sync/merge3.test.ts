import { describe, expect, it } from "vitest";
import { lineEdits, mergeThreeWay } from "./merge3";

describe("line diff", () => {
  it("detects insertion, deletion and replacement", () => {
    expect(lineEdits(["a", "b"], ["a", "x", "b"])).toEqual([{ start: 1, end: 1, lines: ["x"] }]);
    expect(lineEdits(["a", "b", "c"], ["a", "c"])).toEqual([{ start: 1, end: 2, lines: [] }]);
    expect(lineEdits(["a", "b"], ["a", "x"])).toEqual([{ start: 1, end: 2, lines: ["x"] }]);
  });

  it("returns no edits for identical text", () => {
    expect(lineEdits(["a", "b"], ["a", "b"])).toEqual([]);
  });
});

describe("three-way merge", () => {
  it("takes one side when the other did not change", () => {
    expect(mergeThreeWay("a\nb\n", "a\nB\n", "a\nb\n").merged).toBe("a\nB\n");
    expect(mergeThreeWay("a\nb\n", "a\nb\n", "A\nb\n").merged).toBe("A\nb\n");
  });

  it("keeps both sides when both are unchanged", () => {
    expect(mergeThreeWay("a\n", "a\n", "a\n").merged).toBe("a\n");
  });

  it("prefers identical edits from both sides without conflict", () => {
    expect(mergeThreeWay("a\nb\n", "a\nB\n", "a\nB\n")).toEqual({
      merged: "a\nB\n",
      conflicts: [],
      clean: true,
    });
  });

  it("merges non-overlapping edits", () => {
    const result = mergeThreeWay("a\nb\nc\nd\n", "A\nb\nc\nd\n", "a\nb\nc\nD\n");
    expect(result.merged).toBe("A\nb\nc\nD\n");
    expect(result.clean).toBe(true);
  });

  it("merges insertions at different seams", () => {
    const result = mergeThreeWay("a\nb\n", "x\na\nb\n", "a\nb\ny\n");
    expect(result.merged).toBe("x\na\nb\ny\n");
    expect(result.clean).toBe(true);
  });

  it("reports overlapping edits with conflict markers", () => {
    const result = mergeThreeWay("a\nb\nc\n", "a\nLOCAL\nc\n", "a\nREMOTE\nc\n");
    expect(result.clean).toBe(false);
    expect(result.conflicts).toHaveLength(1);
    expect(result.merged).toContain("<<<<<<< local");
    expect(result.merged).toContain("LOCAL");
    expect(result.merged).toContain("=======");
    expect(result.merged).toContain("REMOTE");
    expect(result.merged).toContain(">>>>>>> remote");
  });

  it("keeps conflict data structured for a UI", () => {
    const result = mergeThreeWay("a\nb\nc\n", "a\nL\nc\n", "a\nR\nc\n");
    expect(result.conflicts[0]).toMatchObject({
      start: 1,
      end: 2,
      base: ["b"],
      local: ["L"],
      remote: ["R"],
    });
  });

  it("can emit local only when marker size is zero", () => {
    const result = mergeThreeWay("a\nb\n", "a\nL\n", "a\nR\n", 0);
    expect(result.merged).toBe("a\nL\n");
    expect(result.conflicts).toHaveLength(1);
  });

  it("handles empty documents", () => {
    expect(mergeThreeWay("", "", "x\n").merged).toBe("x\n");
    expect(mergeThreeWay("", "local\n", "").merged).toBe("local\n");
    expect(mergeThreeWay("base\n", "", "").merged).toBe("");
  });

  it("merges append-only edits on the same side cleanly", () => {
    const result = mergeThreeWay("a\n", "a\nx\n", "a\ny\n");
    expect(result.clean).toBe(false);
    expect(result.conflicts[0].local).toEqual(["x"]);
    expect(result.conflicts[0].remote).toEqual(["y"]);
  });

  it("is deterministic", () => {
    const args: [string, string, string] = ["a\nb\nc\n", "A\nb\nc\n", "a\nb\nC\n"];
    expect(mergeThreeWay(...args)).toEqual(mergeThreeWay(...args));
  });
});
