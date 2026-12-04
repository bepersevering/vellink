import { describe, expect, it } from "vitest";
import { parseMarkdown } from "./parser/markdown";
import { buildPMView } from "./view/mapping";
import { serializePM } from "./view/serialize";
import { renderBody, renderHtmlDocument } from "./export/html";

const CASES: ReadonlyArray<{ source: string; kind: string; type: string }> = [
  { source: "<!-- note -->\n", kind: "comment", type: "htmlBlock" },
  { source: '<span style="color:red">红</span>\n', kind: "color", type: "htmlInline" },
  { source: '<video src="a.mp4"></video>\n', kind: "video", type: "htmlInline" },
  { source: '<iframe src="https://example.com"></iframe>\n', kind: "iframe", type: "htmlBlock" },
];

describe("raw HTML nodes across the IR", () => {
  it("parses all four constructs into atoms", () => {
    for (const { source, kind, type } of CASES) {
      const { ir } = parseMarkdown({ source });
      const all = JSON.stringify(ir);
      expect(all).toContain(`"kind":"${kind}"`);
      expect(all).toContain(`"type":"${type}"`);
    }
  });

  it("round-trips through PM without losing the original source", () => {
    for (const { source } of CASES) {
      const { ir } = parseMarkdown({ source });
      const doc = buildPMView(ir).doc;
      expect(serializePM(doc).markdown).toBe(source);
    }
  });

  it("re-parses serialized Markdown into the same node kind", () => {
    for (const { source, kind } of CASES) {
      const first = parseMarkdown({ source }).ir;
      const again = parseMarkdown({ source: serializePM(buildPMView(first).doc).markdown }).ir;
      expect(JSON.stringify(again)).toContain(`"kind":"${kind}"`);
    }
  });

  it("exports sanitised HTML and never emits scripts", () => {
    const source = [
      "<!-- secret -->",
      "",
      '<span style="color:red">红</span>',
      "",
      '<video src="a.mp4" onload="bad()"></video>',
      "",
      '<iframe src="https://example.com"></iframe>',
    ].join("\n");
    const { ir } = parseMarkdown({ source });
    const html = renderHtmlDocument(ir, { title: "HTML" });
    expect(html).toContain("<video");
    expect(html).toContain("<iframe");
    expect(html).toContain("sandbox=");
    expect(html).not.toContain("onload");
    expect(renderBody(ir)).toContain("<!--secret-->");
  });

  it("keeps unknown HTML as plain text rather than a node", () => {
    const { ir } = parseMarkdown({ source: "<script>alert(1)</script>\n" });
    expect(JSON.stringify(ir)).not.toContain("htmlInline");
    expect(JSON.stringify(ir)).not.toContain("htmlBlock");
  });
});
