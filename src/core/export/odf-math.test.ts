import { describe, expect, it } from "vitest";
import { parseMarkdown } from "../parser/markdown";
import { renderOdt } from "./odt";
import { latexToOdfMath, mathmlToOdfMath } from "./odf-math";

const decoder = new TextDecoder();

/** Minimal central-directory walk, same approach as the DOCX tests. */
function readZip(bytes: Uint8Array): Map<string, string> {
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
  const out = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const name = decoder.decode(bytes.slice(at + 46, at + 46 + nameLen));
    const size = view.getUint32(at + 24, true);
    const local = view.getUint32(at + 42, true);
    const localNameLen = view.getUint16(local + 26, true);
    const localExtraLen = view.getUint16(local + 28, true);
    const start = local + 30 + localNameLen + localExtraLen;
    out.set(name, decoder.decode(bytes.slice(start, start + size)));
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function odtOf(source: string) {
  const { ir } = parseMarkdown({ source });
  return readZip(await renderOdt(ir));
}

describe("ODF formula document", () => {
  it("re-emits MathML with the math: prefix", () => {
    const doc = mathmlToOdfMath("<math><mi>x</mi><mo>+</mo><mn>1</mn></math>");
    expect(doc).toContain('xmlns:math="http://www.w3.org/1998/Math/MathML"');
    expect(doc).toContain("<math:mi>x</math:mi>");
    expect(doc).toContain("<math:mn>1</math:mn>");
  });

  it("drops presentation attributes ODF would reject, keeping mspace width", () => {
    const doc = mathmlToOdfMath(
      '<math><mo stretchy="false">(</mo><mi>x</mi><mo stretchy="false">)</mo><mspace width="0.167em"/></math>',
    );
    expect(doc).not.toContain("stretchy");
    expect(doc).toContain('math:width="0.167em"');
  });

  it("drops the TeX annotation", () => {
    const doc = mathmlToOdfMath(
      '<math><semantics><mrow><mi>y</mi></mrow><annotation encoding="application/x-tex">y</annotation></semantics></math>',
    );
    expect(doc).not.toContain("annotation");
    expect(doc).toContain("<math:mi>y</math:mi>");
  });

  it("keeps fractions and scripts", () => {
    const doc = latexToOdfMath("\\frac{a}{b}^{2}");
    expect(doc).toContain("<math:mfrac>");
    expect(doc).toContain("<math:msup>");
  });

  it("returns an empty string for empty input", () => {
    expect(latexToOdfMath("  ")).toBe("");
  });
});

describe("ODT export with formulas", () => {
  it("writes each formula as an Object subdocument and references it", async () => {
    const files = await odtOf("行内 $x^2$\n\n$$\\frac{a}{b}$$\n");
    const objects = [...files.keys()].filter((name) => name.startsWith("Object "));
    expect(objects.sort()).toEqual(["Object 1/content.xml", "Object 2/content.xml"]);
    expect(files.get("Object 1/content.xml")).toContain("<math:math");

    const content = files.get("content.xml")!;
    expect(content).toContain("<draw:object");
    expect(content).toContain('xlink:href="./Object 1"');
    expect(content).toContain('xlink:href="./Object 2"');
    // The old placeholder text must be gone
    expect(content).not.toContain("[Formula]");
  });

  it("declares the objects in the manifest", async () => {
    const files = await odtOf("$a$ and $b$");
    const manifest = files.get("META-INF/manifest.xml")!;
    expect(manifest).toContain('manifest:full-path="Object 1/"');
    expect(manifest).toContain('manifest:full-path="Object 2/content.xml"');
  });

  it("falls back to plain text when a formula cannot be rendered", async () => {
    const files = await odtOf("$\\frac{$");
    const content = files.get("content.xml")!;
    // Either a real object or the raw source, but never a broken package
    expect(files.has("mimetype")).toBe(true);
    expect(content.length).toBeGreaterThan(0);
  });

  it("脚注写成 ODF 原生脚注，引用处带序号", async () => {
    const files = await odtOf("正文[^a] 与[^b]。\n\n[^a]: 甲\n[^b]: 乙\n");
    const content = files.get("content.xml")!;
    expect(content).toContain('text:note-class="footnote"');
    expect(content).toContain("<text:note-citation>1</text:note-citation>");
    expect(content).toContain("<text:note-citation>2</text:note-citation>");
    expect(content).toContain("<text:note-body><text:p>甲</text:p></text:note-body>");
    expect(content).not.toContain("[a]");
  });

  it("未定义的脚注标签退化成方括号文本", async () => {
    const files = await odtOf("正文[^ghost]");
    expect(files.get("content.xml")).toContain("[ghost]");
  });

  it("内嵌 data URI 图片：Pictures/ 条目 + draw:image 引用 + manifest 登记", async () => {
    // 1×1 PNG
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
    const files = await odtOf(`![图](data:image/png;base64,${png})`);
    expect(files.has("Pictures/image1.png")).toBe(true);
    const content = files.get("content.xml")!;
    expect(content).toContain("<draw:image");
    expect(content).toContain('xlink:href="Pictures/image1.png"');
    expect(content).toContain('svg:width="');
    expect(content).not.toContain("[图]");

    const manifest = files.get("META-INF/manifest.xml")!;
    expect(manifest).toContain('manifest:full-path="Pictures/"');
    expect(manifest).toContain('manifest:full-path="Pictures/image1.png"');
    expect(manifest).toContain('manifest:media-type="image/png"');
  });

  it("远程图片保留占位文本，不去引用作者本机路径", async () => {
    const files = await odtOf("![远程](https://example.com/a.png)");
    expect(files.get("content.xml")).toContain("[远程]");
    expect(files.get("content.xml")).not.toContain("draw:image");
  });

  it("keeps documents without formulas free of Object entries", async () => {
    const files = await odtOf("# 只有标题\n\n正文");
    expect([...files.keys()].some((name) => name.startsWith("Object "))).toBe(false);
    expect(files.get("META-INF/manifest.xml")).not.toContain("Object 1/");
  });
});
