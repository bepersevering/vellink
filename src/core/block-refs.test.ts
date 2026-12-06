import { describe, expect, it } from "vitest";
import {
  blockAnchors,
  expandEmbed,
  insertBlockIdAt,
  matchesRefAnchor,
  newBlockId,
  parseRefTarget,
  resolveRef,
  type RefDoc,
} from "./block-refs";

const docs: RefDoc[] = [
  {
    id: "a.md",
    title: "Alpha",
    source:
      "# Alpha\n\n## Setup Guide\n\nThe setup steps live here.\n\nA numbered note ^step-1\n\n## Wrap-up\n\nEnd.\n",
  },
  {
    id: "b.md",
    title: "Beta",
    source: "# Beta\n\nSee [[Alpha#Setup Guide]] and [[Alpha#^step-1]].\n\n![[Alpha]]\n",
  },
];

describe("parseRefTarget", () => {
  it("splits document, heading and block anchors", () => {
    expect(parseRefTarget("Alpha")).toEqual({
      doc: "Alpha",
      anchor: null,
      kind: null,
      embed: false,
    });
    expect(parseRefTarget("Alpha#Setup Guide")).toEqual({
      doc: "Alpha",
      anchor: "Setup Guide",
      kind: "heading",
      embed: false,
    });
    expect(parseRefTarget("Alpha#^step-1", true)).toEqual({
      doc: "Alpha",
      anchor: "step-1",
      kind: "block",
      embed: true,
    });
  });

  it("rejects empty documents and empty anchors", () => {
    expect(parseRefTarget("  ")).toBeNull();
    expect(parseRefTarget("#Heading")).toBeNull();
    expect(parseRefTarget("Alpha#")).toEqual({
      doc: "Alpha",
      anchor: null,
      kind: null,
      embed: false,
    });
  });
});

describe("blockAnchors", () => {
  it("finds inline and standalone ids with exact offsets", () => {
    const anchors = blockAnchors(docs[0].source);
    expect(anchors).toHaveLength(1);
    expect(anchors[0].id).toBe("step-1");
    expect(docs[0].source.slice(anchors[0].offset, anchors[0].offset + 7)).toBe("^step-1");
    expect(anchors[0].label).toBe("A numbered note");
  });

  it("does not mistake a superscript or a caret in prose for a block id", () => {
    expect(blockAnchors("x^2^ and a ^ b\n")).toEqual([]);
  });

  it("uses the preceding heading as the label of a standalone id", () => {
    const anchors = blockAnchors("## Heading here\n\nSome text\n^my-id\n");
    expect(anchors).toHaveLength(1);
    expect(anchors[0].label).toBe("Some text");
  });
});

describe("resolveRef", () => {
  it("resolves by title, id and heading anchor", () => {
    const found = resolveRef(parseRefTarget("alpha#setup guide")!, docs);
    expect(found).toMatchObject({ docId: "a.md", anchorFound: true, kind: "heading" });
    expect(docs[0].source.slice(found!.offset)).toMatch(/^## Setup Guide/);
  });

  it("resolves a block id and reports an unknown anchor without losing the note", () => {
    const block = resolveRef(parseRefTarget("Alpha#^STEP-1")!, docs);
    expect(block?.anchorFound).toBe(true);
    expect(docs[0].source.slice(block!.offset)).toMatch(/^\^step-1/);
    const missing = resolveRef(parseRefTarget("Alpha#nowhere")!, docs);
    expect(missing).toMatchObject({ docId: "a.md", anchorFound: false });
  });

  it("returns null for an unknown document", () => {
    expect(resolveRef(parseRefTarget("Missing#x")!, docs)).toBeNull();
  });
});

describe("expandEmbed", () => {
  it("returns a read-only snapshot of the whole note", () => {
    const result = expandEmbed(parseRefTarget("Alpha", true)!, docs, "b.md");
    expect(result.status).toBe("ok");
    expect(result.docId).toBe("a.md");
    expect(result.source).toContain("# Alpha");
    expect(result.source).not.toContain("![[Alpha]]");
  });

  it("slices a heading section up to the next heading", () => {
    const result = expandEmbed(parseRefTarget("Alpha#Setup Guide", true)!, docs, "b.md");
    expect(result.status).toBe("ok");
    expect(result.source).toContain("The setup steps live here.");
    expect(result.source).not.toContain("## Wrap-up");
  });

  it("degrades self and mutual cycles instead of recursing", () => {
    const self = expandEmbed(parseRefTarget("Beta", true)!, docs, "b.md");
    expect(self.status).toBe("cycle");
    const mutual = expandEmbed(parseRefTarget("Beta", true)!, docs, "a.md", ["a.md", "b.md"]);
    expect(mutual.status).toBe("cycle");
  });

  it("reports missing targets and truncates oversized snapshots", () => {
    expect(expandEmbed(parseRefTarget("Ghost", true)!, docs, "b.md").status).toBe("missing");
    const long: RefDoc[] = [{ id: "long.md", title: "Long", source: "x".repeat(5000) }];
    const result = expandEmbed(parseRefTarget("Long", true)!, long, "b.md", ["b.md"], 100);
    expect(result.status).toBe("ok");
    expect(result.truncated).toBe(true);
    expect(result.source).toHaveLength(100);
  });
});

describe("matchesRefAnchor", () => {
  it("matches raw block ids and their readable labels", () => {
    expect(matchesRefAnchor("step-1", "^step-1")).toBe(true);
    expect(matchesRefAnchor("step-1", "A numbered note", docs, "a.md")).toBe(true);
    expect(matchesRefAnchor("step-1", "other")).toBe(false);
    expect(matchesRefAnchor(null, "")).toBe(true);
  });
});

describe("newBlockId", () => {
  it("matches the ^id grammar and is deterministic with injected inputs", () => {
    const id = newBlockId(1_700_000_000_000, 0.5);
    expect(id).toMatch(/^b[\da-z]+$/);
    expect(id).toBe(newBlockId(1_700_000_000_000, 0.5));
  });

  it("varies with time so repeated inserts do not collide", () => {
    expect(newBlockId(1, 0.5)).not.toBe(newBlockId(2, 0.5));
  });
});

describe("insertBlockIdAt", () => {
  it("appends ^id at the end of the line holding the caret", () => {
    const source = "first line\nsecond line\nthird line";
    const result = insertBlockIdAt(source, 14, "b123")!;
    expect(result.source).toBe("first line\nsecond line ^b123\nthird line");
    expect(result.source.slice(result.caret - 4, result.caret)).toBe("b123");
  });

  it("trims trailing whitespace before the marker", () => {
    expect(insertBlockIdAt("a line   ", 2, "x")!.source).toBe("a line ^x");
  });

  it("refuses blank lines and lines that already carry a block id", () => {
    expect(insertBlockIdAt("\n   \n", 2, "x")).toBeNull();
    expect(insertBlockIdAt("text ^already", 3, "x")).toBeNull();
  });

  it("clamps an out-of-range offset", () => {
    expect(insertBlockIdAt("text", 999, "x")!.source).toBe("text ^x");
    expect(insertBlockIdAt("text", -1, "x")!.source).toBe("text ^x");
  });
});
