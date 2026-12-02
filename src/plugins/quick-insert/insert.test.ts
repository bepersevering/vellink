import { describe, expect, it } from "vitest";
import {
  appendBlocks,
  codeFence,
  formatDate,
  formatDateTime,
  journalHeading,
  TABLE_TEMPLATE,
  TASKS_TEMPLATE,
} from "./insert";

describe("quick-insert text helpers", () => {
  it("formats local dates with zero padding", () => {
    const now = new Date(2026, 0, 2, 3, 4);
    expect(formatDate(now)).toBe("2026-01-02");
    expect(formatDateTime(now)).toBe("2026-01-02 03:04");
    expect(journalHeading(now)).toBe("## 2026-01-02");
  });

  it("appends blocks with one blank line and a trailing newline", () => {
    expect(appendBlocks("", [TASKS_TEMPLATE])).toBe(`${TASKS_TEMPLATE}\n`);
    expect(appendBlocks("# Old\n\n\n", ["A", "B"])).toBe("# Old\n\nA\n\nB\n");
  });

  it("keeps meaningful trailing spaces on the last written line", () => {
    expect(appendBlocks("previous  \n", ["next"])).toBe("previous  \n\nnext\n");
  });

  it("returns the source unchanged when there is nothing to add", () => {
    expect(appendBlocks("keep\n", [])).toBe("keep\n");
  });

  it("builds code fences without letting the language escape the fence", () => {
    expect(codeFence("ts")).toBe("```ts\n\n```");
    expect(codeFence("a`b\nc")).toBe("```abc\n\n```");
    expect(TABLE_TEMPLATE.split("\n")).toHaveLength(3);
  });
});
