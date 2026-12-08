import { describe, expect, it } from "vitest";
import { unifiedDiff } from "./diff-view";

describe("unified diff view", () => {
  it("shows all lines as context for identical text", () => {
    expect(unifiedDiff("a\nb", "a\nb")).toEqual([
      { kind: "context", text: "a" },
      { kind: "context", text: "b" },
    ]);
  });

  it("marks removals and additions", () => {
    expect(unifiedDiff("a\nb\nc", "a\nB\nc")).toContainEqual({ kind: "remove", text: "b" });
    expect(unifiedDiff("a\nb\nc", "a\nB\nc")).toContainEqual({ kind: "add", text: "B" });
  });

  it("shows insertions at the start and end", () => {
    expect(unifiedDiff("a", "x\na")).toContainEqual({ kind: "add", text: "x" });
    expect(unifiedDiff("a", "a\ny")).toContainEqual({ kind: "add", text: "y" });
  });

  it("collapses distant context", () => {
    const lines = Array.from({ length: 20 }, (_, i) => `line${i}`);
    const from = lines.join("\n");
    const to = lines
      .map((line) => (line === "line3" || line === "line16" ? "CHANGED" : line))
      .join("\n");
    const diff = unifiedDiff(from, to, 1);
    expect(diff).toContainEqual({ kind: "context", text: "…" });
    expect(diff.filter((line) => line.kind === "add")).toHaveLength(2);
  });

  it("handles empty sides", () => {
    expect(unifiedDiff("", "new")).toEqual([{ kind: "add", text: "new" }]);
    expect(unifiedDiff("old", "")).toContainEqual({ kind: "remove", text: "old" });
  });
});
