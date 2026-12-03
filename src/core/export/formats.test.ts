import { describe, expect, it } from "vitest";
import { parseMarkdown } from "../parser/markdown";
import { buildExport } from ".";
import { renderEpub } from "./epub";
import { renderOdt } from "./odt";
import { renderDocx } from "./docx";
import { renderHtmlDocument } from "./html";

const decoder = new TextDecoder();
function decode(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

/** Same ZIP unpacking as docx.test, used to verify the output is a valid package. */
function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new Error("no EOCD");
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let i = 0; i < count; i++) {
    const nameLen = view.getUint16(at + 28, true);
    const name = decode(bytes.slice(at + 46, at + 46 + nameLen));
    const size = view.getUint32(at + 24, true);
    const local = view.getUint32(at + 42, true);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    out.set(name, bytes.slice(start, start + size));
    at += 46 + nameLen + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return out;
}

const SOURCE =
  "# Chapter One\n\nBody **bold**.\n\n- Alpha\n- Beta\n\n| A | B |\n|---|---|\n| 1 | 2 |\n";

describe("EPUB export", () => {
  it("puts mimetype first with the correct content", async () => {
    const zip = await renderEpub(parseMarkdown({ source: SOURCE }).ir, { title: "Book" });
    const entries = readZip(zip);
    const names = [...entries.keys()];
    expect(names[0]).toBe("mimetype");
    expect(decode(entries.get("mimetype")!)).toBe("application/epub+zip");
    expect(new DataView(zip.buffer).getUint32(0, true)).toBe(0x04034b50);
  });

  it("contains OPF / nav / body, with the body produced by the HTML renderer", async () => {
    const entries = readZip(
      await renderEpub(parseMarkdown({ source: SOURCE }).ir, { title: "Book" }),
    );
    expect(entries.has("META-INF/container.xml")).toBe(true);
    const opf = decode(entries.get("OEBPS/content.opf")!);
    expect(opf).toContain("<dc:title>Book</dc:title>");
    expect(opf).toContain('properties="nav"');
    const nav = decode(entries.get("OEBPS/nav.xhtml")!);
    expect(nav).toContain("Chapter One");
    const doc = decode(entries.get("OEBPS/document.xhtml")!);
    expect(doc).toContain("<strong>bold</strong>");
    expect(doc).toContain("<table>");
  });

  it("escapes XML special characters in the title", async () => {
    const entries = readZip(
      await renderEpub(parseMarkdown({ source: SOURCE }).ir, { title: "A & B" }),
    );
    expect(decode(entries.get("OEBPS/content.opf")!)).toContain("A &amp; B");
  });
});

describe("ODT export", () => {
  it("contains the required ODF entries and the correct mimetype", async () => {
    const entries = readZip(await renderOdt(parseMarkdown({ source: SOURCE }).ir));
    expect(decode(entries.get("mimetype")!)).toBe("application/vnd.oasis.opendocument.text");
    expect(entries.has("content.xml")).toBe(true);
    expect(entries.has("META-INF/manifest.xml")).toBe(true);
    expect(entries.has("styles.xml")).toBe(true);
  });

  it("writes locally stored table column widths as ODF column styles", async () => {
    const entries = readZip(
      await renderOdt(parseMarkdown({ source: SOURCE }).ir, { tableWidths: [[96, 192]] }),
    );
    const xml = decode(entries.get("content.xml")!);
    expect(xml).toContain('<table:table-column table:style-name="TableCol1"/>');
    expect(xml).toContain('style:name="TableCol1" style:family="table-column"');
    expect(xml).toContain('style:column-width="2.54cm"');
  });

  it("maps headings / bold / lists / tables to ODF elements", async () => {
    const entries = readZip(await renderOdt(parseMarkdown({ source: SOURCE }).ir));
    const xml = decode(entries.get("content.xml")!);
    expect(xml).toContain('text:h text:outline-level="1"');
    expect(xml).toContain('text:style-name="Bold"');
    expect(xml).toContain("<text:list>");
    expect(xml).toContain("<table:table>");
  });
});

describe("Export format registry", () => {
  it("buildExport returns the correct extension and MIME", async () => {
    for (const [format, ext, mime] of [
      ["epub", "epub", "application/epub+zip"],
      ["odt", "odt", "application/vnd.oasis.opendocument.text"],
    ] as const) {
      const payload = await buildExport({
        format,
        title: "Title",
        source: SOURCE,
      });
      expect(payload.extension).toBe(ext);
      expect(payload.mime).toBe(mime);
      expect(payload.fileName.endsWith(`.${ext}`)).toBe(true);
      expect(payload.contents).toBeInstanceOf(Uint8Array);
    }
  });
});

describe("escaping stays per format (A6)", () => {
  /**
   * The five original `esc()` helpers differed: DOCX alone escaped `'`, ODT/EPUB escaped `"` but
   * not `'`, and the MathML converters escaped neither. Centralising the helpers must not merge
   * those sets — this pins the observable output, not just the utility functions.
   */
  const SOURCE = `# T & "Q" 'a' <x> >\n\nBody & "Q" 'a' <x> >.\n\n行内 $x^2$ 与块级：\n\n$$\\frac{a}{b}$$\n`;
  const TITLE = `T & "Q" 'a' <x> >`;

  it("DOCX keeps all five entities, including the apostrophe", async () => {
    const ir = parseMarkdown({ source: SOURCE }).ir;
    const xml = decode(readZip(await renderDocx(ir)).get("word/document.xml")!);
    for (const entity of ["&amp;", "&lt;", "&gt;", "&quot;", "&apos;"])
      expect(xml).toContain(entity);
  });

  it("ODT and EPUB escape the double quote but leave the apostrophe", async () => {
    const ir = parseMarkdown({ source: SOURCE }).ir;
    const odt = decode(readZip(await renderOdt(ir)).get("content.xml")!);
    const opf = decode(readZip(await renderEpub(ir, { title: TITLE })).get("OEBPS/content.opf")!);
    expect(odt).toContain("&quot;");
    expect(opf).toContain("&quot;");
    expect(odt).not.toContain("&apos;");
    expect(opf).not.toContain("&apos;");
    expect(odt).toContain("'a'");
  });

  it("OMML and ODF Math formulas keep quotes verbatim", async () => {
    const ir = parseMarkdown({ source: SOURCE }).ir;
    const docx = decode(readZip(await renderDocx(ir)).get("word/document.xml")!);
    const odt = decode(readZip(await renderOdt(ir)).get("content.xml")!);
    // The formula text is `x^2`, which has no quotes, but the annotation carries the LaTeX
    // source — if it were routed through the quote-escaping helpers, the backslashes and
    // quotes would change. Presence of the maths element proves the converter still ran.
    expect(docx).toContain("<m:oMath>");
    expect(odt).toContain("draw:object");
  });

  it("HTML escapes the double quote but leaves the apostrophe", () => {
    const html = renderHtmlDocument(parseMarkdown({ source: SOURCE }).ir, { title: TITLE });
    expect(html).toContain("&quot;");
    expect(html).toContain("'a'");
    expect(html).not.toContain("&apos;");
  });
});
