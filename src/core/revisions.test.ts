import { describe, expect, it } from "vitest";
import {
  appendRevision,
  createRevision,
  deltaBetween,
  diffLines,
  groupByDay,
  MIN_REVISION_DELTA,
  revisionsFor,
  REVISION_LIMIT,
  shouldSnapshot,
  sourceStats,
} from "./revisions";

const rev = (id: string, source: string, t: number, manual = false) => ({
  id,
  docId: "a.md",
  source,
  createdAt: t,
  manual,
});

describe("sourceStats", () => {
  it("counts characters and lines", () => {
    expect(sourceStats("abc\ndef\n")).toEqual({ chars: 8, lines: 3 });
  });
});

describe("shouldSnapshot", () => {
  it("always keeps the first snapshot", () => {
    expect(shouldSnapshot(undefined, "hello", false)).toBe(true);
  });

  it("skips identical content", () => {
    expect(shouldSnapshot(rev("0", "same", 1), "same", false)).toBe(false);
  });

  it("skips tiny edits unless manual", () => {
    const previous = rev("0", "a".repeat(100), 1);
    expect(shouldSnapshot(previous, "a".repeat(100 + MIN_REVISION_DELTA - 1), false)).toBe(false);
    expect(shouldSnapshot(previous, "a".repeat(100 + MIN_REVISION_DELTA), false)).toBe(true);
    expect(shouldSnapshot(previous, "a".repeat(101), true)).toBe(true);
  });

  it("keeps a same-length rewrite of enough characters", () => {
    const previous = rev("0", "a".repeat(100), 1);
    expect(shouldSnapshot(previous, "b".repeat(100), false)).toBe(true);
    expect(shouldSnapshot(previous, "a".repeat(99) + "b", false)).toBe(false);
  });
});

describe("createRevision", () => {
  it("builds a collision-safe id and keeps the label", () => {
    const r = createRevision("a.md", "text", 1000, 3, true, "before rewrite");
    expect(r.id).toBe("a.md:1000:3");
    expect(r.label).toBe("before rewrite");
    expect(r.manual).toBe(true);
  });
});

describe("appendRevision", () => {
  it("puts the newest first", () => {
    const out = appendRevision([rev("old", "a", 1)], rev("new", "b", 2));
    expect(out.map((r) => r.id)).toEqual(["new", "old"]);
  });

  it("caps history and prefers manual snapshots", () => {
    let history: ReturnType<typeof rev>[] = [];
    for (let i = 0; i < REVISION_LIMIT + 5; i += 1) {
      history = appendRevision(history, rev(`auto${i}`, `s${i}`, i));
    }
    history = appendRevision(history, rev("manual", "important", 999, true));
    expect(history).toHaveLength(REVISION_LIMIT);
    expect(history.some((r) => r.id === "manual")).toBe(true);
  });
});

describe("revisionsFor", () => {
  it("filters by document and sorts newest first", () => {
    const all = [
      { ...rev("x1", "a", 100), docId: "x.md" },
      rev("a1", "b", 50),
      { ...rev("x2", "c", 200), docId: "x.md" },
    ];
    expect(revisionsFor(all, "x.md").map((r) => r.id)).toEqual(["x2", "x1"]);
  });
});

describe("deltaBetween", () => {
  it("reports the character delta", () => {
    expect(deltaBetween("abc", "abcde")).toBe(2);
    expect(deltaBetween("abcde", "a")).toBe(-4);
  });
});

describe("diffLines", () => {
  it("marks only the changed middle lines", () => {
    const old = "a\nb\nc\nd";
    const next = "a\nB\nc\nd";
    expect(diffLines(old, next)).toEqual([
      { kind: "same", text: "a" },
      { kind: "removed", text: "b" },
      { kind: "added", text: "B" },
      { kind: "same", text: "c" },
      { kind: "same", text: "d" },
    ]);
  });

  it("marks deletions and additions", () => {
    expect(diffLines("keep\ngone\nend", "keep\nnew\nend")).toEqual([
      { kind: "same", text: "keep" },
      { kind: "removed", text: "gone" },
      { kind: "added", text: "new" },
      { kind: "same", text: "end" },
    ]);
  });

  it("returns all same lines for identical text", () => {
    expect(diffLines("x\ny", "x\ny")).toEqual([
      { kind: "same", text: "x" },
      { kind: "same", text: "y" },
    ]);
  });
});

describe("groupByDay", () => {
  it("groups consecutive revisions sharing a day label", () => {
    const items = [rev("a", "1", 1), rev("b", "2", 2), rev("c", "3", 100000)];
    const groups = groupByDay(items, (t) => (t < 100 ? "Today" : "Older"));
    expect(groups.map((g) => g.label)).toEqual(["Today", "Older"]);
    expect(groups[0].items).toHaveLength(2);
  });
});
