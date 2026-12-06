import { describe, expect, it } from "vitest";
import { fuzzyMatch, fuzzyRank, highlightRuns } from "./fuzzy";

describe("fuzzyMatch", () => {
  it("matches substrings and subsequences case-insensitively", () => {
    expect(fuzzyMatch("read", "README.md")?.positions).toEqual([0, 1, 2, 3]);
    expect(fuzzyMatch("r dm", "README.md")?.positions).toEqual([0, 3, 4]);
    expect(fuzzyMatch("RDME", "readme.md")?.positions.length).toBe(4);
  });

  it("returns null when a character is missing or out of order", () => {
    expect(fuzzyMatch("xyz", "README.md")).toBeNull();
    expect(fuzzyMatch("ba", "ab")).toBeNull();
  });

  it("treats an empty query as a zero-cost match", () => {
    expect(fuzzyMatch("   ", "anything")).toEqual({ score: 0, positions: [] });
  });

  it("ranks contiguous word-boundary hits above scattered ones", () => {
    const tight = fuzzyMatch("read", "readme.md")!;
    const loose = fuzzyMatch("read", "r...e...a...d")!;
    expect(tight.score).toBeLessThan(loose.score);
  });

  it("prefers shorter haystacks on equal scores", () => {
    expect(fuzzyMatch("ab", "ab")!.score).toBeLessThan(fuzzyMatch("ab", "abxxxx")!.score);
  });
});

describe("fuzzyRank", () => {
  it("sorts by score and applies the limit", () => {
    const items = ["unrelated.txt", "README.md", "read me.md"];
    const ranked = fuzzyRank("read", items, (item) => item, 2);
    expect(ranked).toHaveLength(2);
    // README.md and "read me.md" both score as tight boundary runs; the shorter one wins.
    expect(ranked[0].item).toBe("README.md");
    expect(ranked.every((r) => r.match)).toBe(true);
  });

  it("keeps non-matches out entirely", () => {
    expect(fuzzyRank("zzz", ["alpha", "beta"], (x) => x)).toEqual([]);
  });
});

describe("highlightRuns", () => {
  it("merges adjacent hits into one run", () => {
    expect(highlightRuns("README", [0, 1, 2, 3])).toEqual([
      { text: "READ", hit: true },
      { text: "ME", hit: false },
    ]);
  });

  it("returns a single plain run with no positions", () => {
    expect(highlightRuns("abc", [])).toEqual([{ text: "abc", hit: false }]);
  });

  it("handles a hit at the end", () => {
    expect(highlightRuns("abc", [2])).toEqual([
      { text: "ab", hit: false },
      { text: "c", hit: true },
    ]);
  });
});
