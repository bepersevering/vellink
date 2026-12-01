import { describe, expect, it } from "vitest";
import { localName, parseXml, textOf } from "./xml-parse";
import { latexToOmml, mathmlToOmml } from "./omml";

describe("XML reader", () => {
  it("parses elements, attributes and text", () => {
    const root = parseXml('<math><mi>x</mi><mo stretchy="false">+</mo><mn>1</mn></math>')!;
    expect(root.name).toBe("math");
    expect(root.children).toHaveLength(3);
    const mo = root.children[1];
    expect(typeof mo === "string" ? null : mo.attrs.stretchy).toBe("false");
  });

  it("handles self-closing tags, declarations and comments", () => {
    const root = parseXml('<?xml version="1.0"?><!-- note --><a><b/><c>x<!-- inner -->y</c></a>')!;
    expect(root.name).toBe("a");
    const c = root.children[1];
    expect(typeof c === "string" ? "" : textOf(c)).toBe("xy");
  });

  it("decodes entities and numeric references", () => {
    const root = parseXml("<t>a &amp; b &lt;c&gt; &#65; &#x42; &nbsp;</t>")!;
    expect(textOf(root)).toBe("a & b <c> A B \u00a0");
  });

  it("strips namespace prefixes on demand", () => {
    expect(localName("math:mi")).toBe("mi");
    expect(localName("mi")).toBe("mi");
  });

  it("returns null for input without an element", () => {
    expect(parseXml("")).toBeNull();
    expect(parseXml("   ")).toBeNull();
  });

  it("survives unclosed tags without throwing", () => {
    const root = parseXml("<a><b>text");
    expect(root?.name).toBe("a");
  });
});

describe("LaTeX → OMML", () => {
  it("wraps the result in m:oMath with runs", () => {
    const omml = latexToOmml("x + 1");
    expect(omml.startsWith("<m:oMath>")).toBe(true);
    expect(omml).toContain('<m:t xml:space="preserve">x</m:t>');
    expect(omml).toContain('<m:t xml:space="preserve">1</m:t>');
  });

  it("maps fractions to m:f", () => {
    const omml = latexToOmml("\\frac{a}{b}");
    expect(omml).toContain("<m:f>");
    expect(omml).toMatch(/<m:num>.*<m:t xml:space="preserve">a<\/m:t>.*<\/m:num>/s);
    expect(omml).toMatch(/<m:den>.*<m:t xml:space="preserve">b<\/m:t>.*<\/m:den>/s);
  });

  it("maps superscripts and subscripts", () => {
    expect(latexToOmml("x^{2}")).toContain("<m:sSup>");
    expect(latexToOmml("a_{i}")).toContain("<m:sSub>");
    expect(latexToOmml("a_{i}^{2}")).toContain("<m:sSubSup>");
  });

  it("maps roots, with and without an index", () => {
    const sqrt = latexToOmml("\\sqrt{x}");
    expect(sqrt).toContain("<m:rad>");
    expect(sqrt).toContain('<m:degHide m:val="1"/>');
    expect(latexToOmml("\\sqrt[3]{x}")).not.toContain("<m:degHide");
  });

  it("turns the summation sign with limits into an n-ary operator", () => {
    const omml = latexToOmml("\\sum_{i=1}^{n} i");
    expect(omml).toContain("<m:nary>");
    expect(omml).toContain('<m:chr m:val="∑"/>');
    expect(omml).toContain("<m:sub>");
    expect(omml).toContain("<m:sup>");
  });

  it("keeps multi-letter names upright and single letters italic", () => {
    const omml = latexToOmml("\\sin x");
    // "sin" gets an explicit upright run property, "x" does not
    expect(omml).toMatch(
      /<m:r><m:rPr><m:sty m:val="p"\/><\/m:rPr><m:t xml:space="preserve">sin<\/m:t>/,
    );
    expect(omml).toContain('<m:r><m:t xml:space="preserve">x</m:t></m:r>');
  });

  it("escapes XML metacharacters coming from the formula", () => {
    const omml = latexToOmml("a < b \\& c");
    expect(omml).not.toContain('<m:t xml:space="preserve">a < b');
    expect(omml).toContain("&lt;");
  });

  it("falls back to source text instead of throwing on garbage", () => {
    const omml = latexToOmml("\\frac{");
    expect(omml.startsWith("<m:oMath>")).toBe(true);
    expect(omml.length).toBeGreaterThan(10);
  });

  it("returns an empty string for empty input", () => {
    expect(latexToOmml("   ")).toBe("");
  });

  it("accepts raw MathML that is not wrapped in a katex span", () => {
    const omml = mathmlToOmml("<math><mi>y</mi></math>");
    expect(omml).toBe('<m:oMath><m:r><m:t xml:space="preserve">y</m:t></m:r></m:oMath>');
  });
});
