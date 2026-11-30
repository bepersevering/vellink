import { describe, expect, it } from "vitest";
import {
  backlinksFor,
  buildLinkIndex,
  findWikiLinks,
  outgoingFor,
  type LinkDoc,
} from "./links";

describe("findWikiLinks", () => {
  it("extracts targets with offsets after the opening brackets", () => {
    const src = "See [[Alpha]] and [[beta]] here.";
    const links = findWikiLinks(src);
    expect(links.map((l) => l.target)).toEqual(["Alpha", "beta"]);
    expect(links.map((l) => src.slice(l.offset, l.offset + l.target.length))).toEqual([
      "Alpha",
      "beta",
    ]);
  });

  it("trims whitespace and ignores escaped brackets", () => {
    const links = findWikiLinks("[[  padded  ]] \\[[escaped]] [[ok]]");
    expect(links.map((l) => l.target)).toEqual(["padded", "ok"]);
  });

  it("ignores an unclosed pair", () => {
    expect(findWikiLinks("[[never closed")).toEqual([]);
  });
});

describe("buildLinkIndex", () => {
  const docs: LinkDoc[] = [
    { id: "a.md", title: "Alpha", source: "# Alpha\n\nLinks [[Beta]] and [[Gamma]]." },
    { id: "b.md", title: "Beta", source: "# Beta\n\nBack to [[alpha]] (case-insensitive)." },
    { id: "c.md", title: "Delta", source: "# Delta\n\nNo links here." },
  ];

  it("resolves incoming links by title, case-insensitively", () => {
    const index = buildLinkIndex(docs);
    expect(backlinksFor(index, "a.md").map((l) => l.fromTitle)).toEqual(["Beta"]);
    expect(backlinksFor(index, "b.md").map((l) => l.fromTitle)).toEqual(["Alpha"]);
    expect(backlinksFor(index, "c.md")).toEqual([]);
  });

  it("records outgoing links even when unresolved", () => {
    const index = buildLinkIndex(docs);
    expect(outgoingFor(index, "a.md").map((l) => l.target)).toEqual(["Beta", "Gamma"]);
    expect(index.unresolved).toEqual(["Gamma"]);
  });

  it("does not list a document as its own backlink", () => {
    const index = buildLinkIndex([
      { id: "a.md", title: "Alpha", source: "# Alpha\n\nSelf [[Alpha]] ref." },
    ]);
    expect(backlinksFor(index, "a.md")).toEqual([]);
    expect(outgoingFor(index, "a.md")).toHaveLength(1);
  });

  it("de-duplicates multiple links from the same source document", () => {
    const index = buildLinkIndex([
      { id: "a.md", title: "Alpha", source: "[[Beta]] and [[Beta]] again" },
      { id: "b.md", title: "Beta", source: "# Beta" },
    ]);
    expect(backlinksFor(index, "b.md")).toHaveLength(1);
  });

  it("resolves a target that matches a document id", () => {
    const index = buildLinkIndex([
      { id: "a.md", title: "Alpha", source: "See [[b.md]]" },
      { id: "b.md", title: "Different title", source: "# Different title" },
    ]);
    expect(backlinksFor(index, "b.md")).toHaveLength(1);
  });

  it("returns empty arrays for unknown documents", () => {
    const index = buildLinkIndex(docs);
    expect(backlinksFor(index, "missing.md")).toEqual([]);
    expect(outgoingFor(index, "missing.md")).toEqual([]);
  });
});
