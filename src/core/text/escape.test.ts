import { describe, expect, it } from "vitest";
import { htmlText, ooxmlText, xmlAttr, xmlText } from "./escape";

const SAMPLE = `& < > " ' ]]> &lt; 中文`;

/** The three-line helpers that A6 replaced, spelled out so a future "simplification" is caught. */
const legacy = {
  docx: (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;"),
  odt: (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
  math: (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
  html: (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
};

describe("entity escaping semantics", () => {
  it("xmlText escapes only the three entities legal to escape in character data", () => {
    expect(xmlText(SAMPLE)).toBe("&amp; &lt; &gt; \" ' ]]&gt; &amp;lt; 中文");
    expect(xmlText("")).toBe("");
  });

  it("xmlAttr also escapes the double quote, but leaves the apostrophe", () => {
    expect(xmlAttr(SAMPLE)).toBe(legacy.odt(SAMPLE));
    expect(xmlAttr(`x="y" z='w'`)).toBe(`x=&quot;y&quot; z='w'`);
  });

  it("htmlText matches the HTML exporter's historical output", () => {
    expect(htmlText(SAMPLE)).toBe(legacy.html(SAMPLE));
    expect(htmlText(`a & b "c" 'd'`)).toBe(`a &amp; b &quot;c&quot; 'd'`);
  });

  it("ooxmlText adds the apostrophe that DOCX has always escaped", () => {
    expect(ooxmlText(SAMPLE)).toBe(legacy.docx(SAMPLE));
    expect(ooxmlText(`'a' "b"`)).toBe(`&apos;a&apos; &quot;b&quot;`);
  });

  it("math text keeps quotes verbatim, matching OMML/ODF Math output", () => {
    expect(xmlText(`"x" 'y' & < >`)).toBe(legacy.math(`"x" 'y' & < >`));
  });

  it("escapes the ampersand first, so existing entities are not double-decoded", () => {
    expect(xmlText("&amp;")).toBe("&amp;amp;");
    expect(ooxmlText("&amp;")).toBe("&amp;amp;");
  });

  it("packages the escaping exactly as the exporters did, including ]]>", () => {
    // `>` was always escaped by every original, so `]]>` came out as `]]&gt;` and stayed valid
    // XML. The port preserves that without adding a special case for the sequence.
    for (const value of ["a]]>b", "'\"&<>", "line1\nline2", "<![CDATA[x]]>"]) {
      expect(xmlText(value)).toBe(legacy.math(value));
      expect(xmlAttr(value)).toBe(legacy.odt(value));
      expect(htmlText(value)).toBe(legacy.html(value));
      expect(ooxmlText(value)).toBe(legacy.docx(value));
    }
  });
});
