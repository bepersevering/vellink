import { describe, expect, it } from "vitest";
import { parseMarkdown } from "./parser/markdown";
import { renderHtmlDocument } from "./export/html";
import { renderLatex, renderMediaWiki } from "./export/text-formats";
import { buildPMView } from "./view/mapping";
import { serializePM } from "./view/serialize";
import type { InlineNode } from "./ir/types";

const SRC = "Water is H~2~O, energy is E=mc^2^, this is ==important==.\n";

describe("inline style full pipeline", () => {
  it("parses subscript, superscript and highlight nodes", () => {
    const { ir } = parseMarkdown({ source: SRC });
    const types: string[] = [];
    const walk = (nodes: InlineNode[]) =>
      nodes.forEach((n) => {
        types.push(n.type);
        if ("children" in n) walk(n.children);
      });
    walk((ir.children[0] as { children: InlineNode[] }).children);
    expect(types).toContain("subscript");
    expect(types).toContain("superscript");
    expect(types).toContain("highlight");
  });

  it("round-trips source → IR → PM → markdown byte-for-byte", () => {
    const { ir } = parseMarkdown({ source: SRC });
    expect(serializePM(buildPMView(ir).doc).markdown).toBe(SRC);
  });

  it("exports all three styles to HTML, LaTeX and MediaWiki", () => {
    const { ir } = parseMarkdown({ source: SRC });
    const html = renderHtmlDocument(ir, { title: "T", dark: false, fontFamily: "system" });
    expect(html).toContain("<sub>2</sub>");
    expect(html).toContain("<sup>2</sup>");
    expect(html).toContain("<mark>important</mark>");
    const latex = renderLatex(ir);
    expect(latex).toContain("\\textsubscript{2}");
    expect(latex).toContain("\\textsuperscript{2}");
    expect(latex).toContain("\\hl{important}");
    const wiki = renderMediaWiki(ir);
    expect(wiki).toContain("<sub>2</sub>");
    expect(wiki).toContain("<sup>2</sup>");
  });
});

describe("image alignment full pipeline", () => {
  const IMG_SRC = "![图](shot.png =300x200 #center)\n";

  it("round-trips source → IR → PM → markdown with align", () => {
    const { ir } = parseMarkdown({ source: IMG_SRC });
    expect(serializePM(buildPMView(ir).doc).markdown).toBe(IMG_SRC);
  });

  it("exports align class to HTML", () => {
    const { ir } = parseMarkdown({ source: IMG_SRC });
    const html = renderHtmlDocument(ir, { title: "T" });
    expect(html).toContain('class="img-align-center"');
    expect(html).toContain('align="center"');
  });
});
