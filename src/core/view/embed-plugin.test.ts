import { describe, expect, it } from "vitest";
import type { Node as PMNode } from "prosemirror-model";
import { embedMarkRanges } from "./embed-plugin";

/**
 * Minimal PM-shaped doc: embedMarkRanges only needs `descendants`, `isText`, `marks` and
 * `nodeSize`. Avoid importing vellinkSchema here — it is already at the fan-in ceiling.
 */
function docWithEmbeds(entries: Array<{ target: string; embed: boolean }>): PMNode {
  const children = entries.map(
    (entry) =>
      ({
        isText: true,
        nodeSize: entry.target.length,
        marks: [
          { type: { name: "wikiLink" }, attrs: { target: entry.target, embed: entry.embed } },
        ],
      }) as unknown as PMNode,
  );
  const size = children.reduce((sum, child) => sum + child.nodeSize, 0);
  return {
    content: { size },
    descendants(fn: (node: PMNode, pos: number) => void) {
      let pos = 0;
      for (const child of children) {
        fn(child, pos);
        pos += child.nodeSize;
      }
    },
  } as unknown as PMNode;
}

describe("embedMarkRanges", () => {
  it("finds embeds but not plain wiki links", () => {
    const doc = docWithEmbeds([
      { target: "Embed", embed: true },
      { target: "Plain", embed: false },
      { target: "Second#Head", embed: true },
    ]);
    const ranges = embedMarkRanges(doc);
    expect(ranges.map((r) => r.target)).toEqual(["Embed", "Second#Head"]);
    for (const range of ranges) {
      expect(range.to - range.from).toBe(range.target.length);
      expect(range.to).toBeLessThanOrEqual(doc.content.size);
    }
  });

  it("reports nothing when no embed is present", () => {
    expect(embedMarkRanges(docWithEmbeds([{ target: "Plain", embed: false }]))).toEqual([]);
  });
});
