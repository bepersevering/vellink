import { describe, expect, it } from "vitest";
import { nextOccurrence, replaceRanges, wordAt } from "./multi-cursor";

describe("multi-cursor helpers", () => {
  it("finds the next occurrence and wraps around", () => {
    expect(nextOccurrence("cat dog cat", "cat", 0)).toEqual({ from: 0, to: 3 });
    expect(nextOccurrence("cat dog cat", "cat", 3)).toEqual({ from: 8, to: 11 });
    expect(nextOccurrence("cat dog cat", "cat", 11)).toEqual({ from: 0, to: 3 });
  });

  it("returns null for an absent word", () => {
    expect(nextOccurrence("cat dog", "bird", 0)).toBeNull();
    expect(nextOccurrence("cat dog", "", 0)).toBeNull();
  });

  it("extracts the word under a caret", () => {
    expect(wordAt("hello world", 3, 3)).toBe("hello");
    expect(wordAt("你好 world", 1, 1)).toBe("你好");
    expect(wordAt("hello world", 6, 11)).toBe("world");
  });

  it("applies replacements right-to-left in one transaction", () => {
    const calls: Array<[number, number, string]> = [];
    const tr = {
      insertText(text: string, from: number, to: number) {
        calls.push([from, to, text]);
        return this;
      },
    };
    replaceRanges(
      tr as never,
      [
        { from: 0, to: 3 },
        { from: 8, to: 11 },
      ],
      "X",
    );
    expect(calls).toEqual([
      [8, 11, "X"],
      [0, 3, "X"],
    ]);
  });

  it("ignores duplicate ranges", () => {
    const calls: number[] = [];
    const tr = {
      insertText(_text: string, from: number) {
        calls.push(from);
        return this;
      },
    };
    replaceRanges(
      tr as never,
      [
        { from: 1, to: 2 },
        { from: 1, to: 2 },
      ],
      "x",
    );
    expect(calls).toEqual([1]);
  });
});
