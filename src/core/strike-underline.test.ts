import { describe, expect, it } from "vitest";
import { parseMarkdown } from "./parser/markdown";
import { renderHtmlDocument } from "./export/html";
import { renderLatex, renderMediaWiki } from "./export/text-formats";
import { buildPMView } from "./view/mapping";
import { serializePM } from "./view/serialize";
import type { InlineNode } from "./ir/types";

describe("strikethrough and underline", () => {
  const SRC = "This is ~~deleted~~ and ++underlined++ text.\n";

  it("parses ~~ as strikethrough, not emphasis, with no leaked markers", () => {
    const { ir } = parseMarkdown({ source: SRC });
    const types: string[] = [];
    const texts: string[] = [];
    const walk = (nodes: InlineNode[]) =>
      nodes.forEach((n) => {
        types.push(n.type);
        if (n.type === "text") texts.push(n.value);
        if ("children" in n) walk(n.children);
      });
    walk((ir.children[0] as { children: InlineNode[] }).children);
    expect(types).toContain("strikethrough");
    expect(types).toContain("underline");
    expect(types).not.toContain("emphasis");
    expect(texts).not.toContain("~~");
    expect(texts).not.toContain("++");
  });

  it("round-trips source → IR → PM → markdown byte-for-byte", () => {
    const { ir } = parseMarkdown({ source: SRC });
    expect(serializePM(buildPMView(ir).doc).markdown).toBe(SRC);
  });

  it("exports both styles to HTML, LaTeX and MediaWiki", () => {
    const { ir } = parseMarkdown({ source: SRC });
    const html = renderHtmlDocument(ir, { title: "T" });
    expect(html).toContain("<s>deleted</s>");
    expect(html).toContain("<u>underlined</u>");
    const latex = renderLatex(ir);
    expect(latex).toContain("\\sout{deleted}");
    expect(latex).toContain("\\underline{underlined}");
    const wiki = renderMediaWiki(ir);
    expect(wiki).toContain("<s>deleted</s>");
    expect(wiki).toContain("<u>underlined</u>");
  });

  it("supports nested inline styles inside strikethrough", () => {
    const { ir } = parseMarkdown({ source: "~~**bold delete**~~\n" });
    const html = renderHtmlDocument(ir, { title: "T" });
    expect(html).toContain("<s><strong>bold delete</strong></s>");
  });
});
