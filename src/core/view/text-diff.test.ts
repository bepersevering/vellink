import { describe, expect, it } from "vitest";
import { diffSource, toChanges } from "./text-diff";

describe("diffSource", () => {
  it("returns null when nothing changed", () => {
    expect(diffSource("abc", "abc")).toBeNull();
    expect(diffSource("", "")).toBeNull();
  });

  it("describes an insertion at the very end", () => {
    expect(diffSource("abc", "abcd")).toEqual({ fromA: 3, toA: 3, fromB: 3, toB: 4 });
  });

  it("describes an insertion at the very start", () => {
    expect(diffSource("abc", "xabc")).toEqual({ fromA: 0, toA: 0, fromB: 0, toB: 1 });
  });

  it("describes a deletion in the middle", () => {
    expect(diffSource("abcde", "abde")).toEqual({ fromA: 2, toA: 3, fromB: 2, toB: 2 });
  });

  it("describes a replacement", () => {
    expect(diffSource("aXc", "aYc")).toEqual({ fromA: 1, toA: 2, fromB: 1, toB: 2 });
  });

  it("handles typing from empty and clearing everything", () => {
    expect(diffSource("", "abc")).toEqual({ fromA: 0, toA: 0, fromB: 0, toB: 3 });
    expect(diffSource("abc", "")).toEqual({ fromA: 0, toA: 3, fromB: 0, toB: 0 });
  });

  it("keeps the change within both strings", () => {
    // Property that matters: the ranges must be usable as Lezer changes
    const pairs: [string, string][] = [
      ["# 标题\n\n正文", "# 标题\n\n正文加一句"],
      ["## 小节", "## 小"],
      ["a\nb\nc", "a\n\nb\nc"],
      ["- 项一\n- 项二", "- 项一\n  - 项二"],
      ["末尾", "开头末尾"],
    ];
    for (const [before, after] of pairs) {
      const change = diffSource(before, after);
      expect(change).not.toBeNull();
      if (!change) continue;
      expect(change.fromA).toBeGreaterThanOrEqual(0);
      expect(change.toA).toBeLessThanOrEqual(before.length);
      expect(change.fromA).toBeLessThanOrEqual(change.toA);
      expect(change.fromB).toBeGreaterThanOrEqual(0);
      expect(change.toB).toBeLessThanOrEqual(after.length);
      expect(change.fromB).toBeLessThanOrEqual(change.toB);
      // Applying the change must reproduce the new text exactly
      const applied =
        before.slice(0, change.fromA) +
        after.slice(change.fromB, change.toB) +
        before.slice(change.toA);
      expect(applied).toBe(after);
    }
  });

  it("wraps into the array shape the parser takes", () => {
    expect(toChanges(null)).toEqual([]);
    expect(toChanges({ fromA: 0, toA: 0, fromB: 0, toB: 1 })).toHaveLength(1);
  });

  it("prefers the smallest region around a repeated tail", () => {
    // "aa" → "aaa": either insertion point is valid, but the change must stay one contiguous edit
    const change = diffSource("aa", "aaa");
    expect(change).not.toBeNull();
    if (!change) return;
    expect(change.toA - change.fromA).toBe(0);
    expect(change.toB - change.fromB).toBe(1);
  });
});
