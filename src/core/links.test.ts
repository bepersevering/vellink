import { describe, expect, it } from "vitest";
import { backlinksFor, buildLinkIndex, findWikiLinks, outgoingFor, type LinkDoc } from "./links";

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

  it("flags embeds and keeps anchored targets intact", () => {
    const links = findWikiLinks("![[Alpha#^b1]] [[Beta#Heading]]");
    expect(links.map((l) => [l.target, l.embed])).toEqual([
      ["Alpha#^b1", true],
      ["Beta#Heading", false],
    ]);
    expect(links[0].offset).toBe(3);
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

  it("resolves anchored links by their document part and keeps block-level hits", () => {
    const index = buildLinkIndex([
      { id: "a.md", title: "Alpha", source: "[[Beta#Setup]] and [[Beta#^block-1]]" },
      { id: "b.md", title: "Beta", source: "# Beta\n\n## Setup\n\nText ^block-1" },
    ]);
    expect(index.unresolved).toEqual([]);
    expect(backlinksFor(index, "b.md")).toHaveLength(1);
    const outgoing = outgoingFor(index, "a.md");
    expect(outgoing.map((l) => [l.docTarget, l.anchor])).toEqual([
      ["Beta", "Setup"],
      ["Beta", "block-1"],
    ]);
  });

  it("does not let an anchored missing note pollute the unresolved list twice", () => {
    const index = buildLinkIndex([
      { id: "a.md", title: "Alpha", source: "[[Ghost#One]] [[Ghost#^two]]" },
    ]);
    expect(index.unresolved).toEqual(["Ghost"]);
  });

  it("returns empty arrays for unknown documents", () => {
    const index = buildLinkIndex(docs);
    expect(backlinksFor(index, "missing.md")).toEqual([]);
    expect(outgoingFor(index, "missing.md")).toEqual([]);
  });
});
