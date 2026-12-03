import { describe, expect, it } from "vitest";
import { parseHTML } from "linkedom";
import { createZip, textEntry } from "./export/zip";
import { isRichImportFile, ooxmlToHtml, richFileToMarkdown } from "./import-rich";

const doc = () =>
  parseHTML("<!doctype html><html><body></body></html>").document as unknown as Document;
const enc = new TextEncoder();

describe("rich text import", () => {
  it("detects supported file names", () => {
    expect(isRichImportFile("page.html")).toBe(true);
    expect(isRichImportFile("report.docx")).toBe(true);
    expect(isRichImportFile("notes.md")).toBe(false);
  });

  it("converts an HTML file to Markdown", async () => {
    const bytes = enc.encode("<h1>Title</h1><p>Hello <strong>world</strong>.</p>");
    const result = await richFileToMarkdown(bytes, "page.html", doc());
    expect(result.markdown).toContain("# Title");
    expect(result.markdown).toContain("**world**");
  });

  it("maps OOXML paragraphs, headings and inline marks to HTML", () => {
    const xml =
      '<?xml version="1.0"?><w:document><w:body>' +
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title</w:t></w:r></w:p>' +
      "<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>bold</w:t></w:r><w:r><w:t> text</w:t></w:r></w:p>" +
      "</w:body></w:document>";
    const html = ooxmlToHtml(xml);
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain("<strong>bold</strong> text");
  });

  it("converts a DOCX archive to Markdown", async () => {
    const xml =
      "<w:document><w:body><w:p><w:r><w:t>Hello DOCX</w:t></w:r></w:p></w:body></w:document>";
    const zip = await createZip([textEntry("word/document.xml", xml)]);
    const result = await richFileToMarkdown(zip, "report.docx", doc());
    expect(result.markdown).toContain("Hello DOCX");
  });

  it("rejects unsupported formats", async () => {
    await expect(richFileToMarkdown(enc.encode("x"), "notes.md", doc())).rejects.toThrow(
      /Unsupported/,
    );
  });
});
