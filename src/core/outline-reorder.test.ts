import { describe, expect, it } from "vitest";
import { buildOutline } from "./outline";
import { reorderSections, splitSections } from "./outline-reorder";

const SOURCE = `# Alpha

First chapter.

## Alpha child

Nested text.

# Beta

Second chapter.

# Gamma

Third chapter.
`;

const outlineOf = (source: string) => buildOutline(source);

describe("outline section reorder", () => {
  it("splits source into sections at heading offsets", () => {
    const sections = splitSections(SOURCE, outlineOf(SOURCE));
    expect(sections).toHaveLength(4);
    expect(sections[0].text).toContain("First chapter");
    expect(sections[1].text).toContain("Nested text");
  });

  it("moves a whole section including nested headings", () => {
    const outline = outlineOf(SOURCE);
    const alpha = outline.find((entry) => entry.label === "Alpha")!;
    const gamma = outline.find((entry) => entry.label === "Gamma")!;
    const next = reorderSections(SOURCE, outline, alpha.id, gamma.id)!;
    expect(next.indexOf("# Beta")).toBeLessThan(next.indexOf("# Alpha"));
    expect(next).toContain("## Alpha child");
    expect(next).toContain("Nested text");
  });

  it("keeps the preamble before the first heading", () => {
    const source = `---\ntitle: Test\n---\n\n# A\n\na\n\n# B\n\nb\n`;
    const outline = outlineOf(source);
    const next = reorderSections(source, outline, outline[0].id, outline[1].id)!;
    expect(next.startsWith("---\ntitle: Test\n---")).toBe(true);
  });

  it("does nothing for the same id or a missing id", () => {
    const outline = outlineOf(SOURCE);
    expect(reorderSections(SOURCE, outline, outline[0].id, outline[0].id)).toBeUndefined();
    expect(reorderSections(SOURCE, outline, "missing", outline[0].id)).toBeUndefined();
  });

  it("keeps every heading after a move", () => {
    const outline = outlineOf(SOURCE);
    const gamma = outline.find((entry) => entry.label === "Gamma")!;
    const alpha = outline.find((entry) => entry.label === "Alpha")!;
    const next = reorderSections(SOURCE, outline, gamma.id, alpha.id)!;
    const labels = outlineOf(next).map((entry) => entry.label);
    expect(labels).toHaveLength(outline.length);
    expect(labels).toEqual(expect.arrayContaining(outline.map((entry) => entry.label)));
    expect(labels[0]).toBe("Gamma");
  });
});
