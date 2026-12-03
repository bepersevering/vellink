import { describe, expect, it } from "vitest";
import type { DocumentIR } from "../ir/types";
import { parseMarkdown } from "../parser/markdown";
import { renderDocx } from "./docx";
import { createZip, textEntry } from "./zip";

const decoder = new TextDecoder();
function decode(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

/** 最小 ZIP 读取：从 central directory 找条目名与数据区间。 */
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
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const name = decode(bytes.slice(at + 46, at + 46 + nameLen));
    const size = view.getUint32(at + 24, true);
    const local = view.getUint32(at + 42, true);
    const localNameLen = view.getUint16(local + 26, true);
    const localExtraLen = view.getUint16(local + 28, true);
    const start = local + 30 + localNameLen + localExtraLen;
    out.set(name, bytes.slice(start, start + size));
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

describe("最小 ZIP 写出器", () => {
  it("写出可被反解的条目，CRC 与大小正确", async () => {
    const zip = await createZip([textEntry("a.txt", "hello"), textEntry("dir/b.txt", "世界")]);
    expect(new DataView(zip.buffer).getUint32(0, true)).toBe(0x04034b50);
    const entries = readZip(zip);
    expect([...entries.keys()]).toEqual(["a.txt", "dir/b.txt"]);
    expect(decode(entries.get("a.txt")!)).toBe("hello");
    expect(decode(entries.get("dir/b.txt")!)).toBe("世界");
  });

  it("空包也合法", async () => {
    const zip = await createZip([]);
    expect(readZip(zip).size).toBe(0);
  });
});

describe("DOCX 生成", () => {
  async function docxOf(source: string) {
    const { ir } = parseMarkdown({ source });
    return readZip(await renderDocx(ir));
  }

  it("产出 OOXML 必需条目", async () => {
    const files = await docxOf("# 标题\n\n正文");
    expect(files.has("[Content_Types].xml")).toBe(true);
    expect(files.has("_rels/.rels")).toBe(true);
    expect(files.has("word/document.xml")).toBe(true);
    expect(files.has("word/styles.xml")).toBe(true);
  });

  it("标题映射为 Heading1 样式，正文是段落", async () => {
    const files = await docxOf("# 标题\n\n正文");
    const xml = decode(files.get("word/document.xml")!);
    expect(xml).toContain('w:pStyle w:val="Heading1"');
    expect(xml).toContain('<w:t xml:space="preserve">标题</w:t>');
    expect(xml).toContain('<w:t xml:space="preserve">正文</w:t>');
  });

  it("粗体 / 行内代码 / 链接 / 表格都产出节点", async () => {
    const files = await docxOf(
      "**粗** `码` [链接](https://e.com)\n\n| A | B |\n|---|---|\n| 1 | 2 |\n",
    );
    const xml = decode(files.get("word/document.xml")!);
    expect(xml).toContain("<w:b/>");
    expect(xml).toContain("Consolas");
    expect(xml).toContain("<w:tbl>");
    expect(xml).toContain("链接");
  });

  it("表格列宽写进 tblGrid 和 tcW", async () => {
    const { ir } = parseMarkdown({ source: "| A | B |\n|---|---|\n| 1 | 2 |\n" });
    const files = readZip(await renderDocx(ir, { tableWidths: [[100, 200]] }));
    const xml = decode(files.get("word/document.xml")!);
    expect(xml).toContain('<w:tblGrid><w:gridCol w:w="1500"/><w:gridCol w:w="3000"/></w:tblGrid>');
    expect(xml).toContain('<w:tcW w:w="1500" w:type="dxa"/>');
    expect(xml).toContain('<w:tcW w:w="3000" w:type="dxa"/>');
  });

  it("下标 / 上标 / 高亮产出 Word 原生 run 属性", async () => {
    const files = await docxOf("H~2~O, x^2^, ==重点==");
    const xml = decode(files.get("word/document.xml")!);
    expect(xml).toContain('<w:vertAlign w:val="subscript"/>');
    expect(xml).toContain('<w:vertAlign w:val="superscript"/>');
    expect(xml).toContain('<w:highlight w:val="yellow"/>');
    expect(xml).toContain("重点");
  });

  it("居中图片生成段落级居中属性", async () => {
    const files = await docxOf("![图](shot.png #center)");
    const xml = decode(files.get("word/document.xml")!);
    expect(xml).toContain('<w:jc w:val="center"/>');
  });

  it("data URI 图片写进 media 并在 rels 里引用", async () => {
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
    const files = await docxOf(`![图](data:image/png;base64,${png})`);
    const media = [...files.keys()].filter((n) => n.startsWith("word/media/"));
    expect(media).toHaveLength(1);
    const rels = decode(files.get("word/_rels/document.xml.rels")!);
    expect(rels).toContain("image");
    expect(files.get(media[0])!.length).toBeGreaterThan(0);
  });

  it("公式输出成 Word 原生 OMML，而不是美元符文本", async () => {
    const files = await docxOf("行内 $x^2$ 与块级：\n\n$$\\frac{a}{b}$$\n");
    const xml = decode(files.get("word/document.xml")!);
    // Namespace declaration is mandatory for Word to accept m:oMath
    expect(xml).toContain('xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"');
    expect(xml).toContain("<m:oMath>");
    expect(xml).toContain("<m:f>");
    // The old placeholder must be gone
    expect(xml).not.toContain("[Formula]");
    expect(xml).not.toContain("$x^2$");
  });

  it("粗体里的公式被提到段落层，不会嵌进 run", async () => {
    const files = await docxOf("**粗 $x$ 体**");
    const xml = decode(files.get("word/document.xml")!);
    // No run may contain an equation: OMML only nests under a paragraph
    expect(xml).not.toMatch(/<w:r>(?:(?!<\/w:r>)[\s\S])*<m:oMath>/);
    expect(xml).toContain("<m:oMath>");
  });

  it("块级公式独占居中段落", async () => {
    const files = await docxOf("$$a + b$$");
    const xml = decode(files.get("word/document.xml")!);
    expect(xml).toContain("<m:oMathPara>");
    expect(xml).toContain('<m:jc m:val="center"/>');
  });

  it("脚注写成 Word 原生脚注：引用 + footnotes.xml", async () => {
    const files = await docxOf("正文[^1] 与[^note]。\n\n[^1]: 第一条\n[^note]: 第二条\n");
    const xml = decode(files.get("word/document.xml")!);
    expect(xml).toContain('<w:footnoteReference w:id="1"/>');
    expect(xml).toContain('<w:footnoteReference w:id="2"/>');
    expect(xml).not.toContain("[1]");

    const notes = files.get("word/footnotes.xml");
    expect(notes).toBeTruthy();
    const notesXml = decode(notes!);
    expect(notesXml).toContain('<w:footnote w:id="1">');
    expect(notesXml).toContain("第一条");
    expect(notesXml).toContain("第二条");
    // Separator entries are required, otherwise Word shows no divider line
    expect(notesXml).toContain('w:type="separator"');

    expect(decode(files.get("word/_rels/document.xml.rels")!)).toContain("footnotes.xml");
    expect(decode(files.get("[Content_Types].xml")!)).toContain("footnotes+xml");
  });

  it("没有脚注时不产出空的 footnotes 部件", async () => {
    const files = await docxOf("只有正文");
    expect(files.has("word/footnotes.xml")).toBe(false);
    expect(decode(files.get("word/_rels/document.xml.rels")!)).not.toContain("footnotes.xml");
  });

  it("未定义的脚注标签保留可见标记", async () => {
    const files = await docxOf("正文[^ghost]");
    const xml = decode(files.get("word/document.xml")!);
    expect(xml).toContain("[ghost]");
    expect(files.has("word/footnotes.xml")).toBe(false);
  });

  it("图片按真实像素尺寸换算，不再固定成 10.6×7cm", async () => {
    // 1×1 PNG → 1 px = 9525 EMU
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
    const files = await docxOf(`![图](data:image/png;base64,${png})`);
    const xml = decode(files.get("word/document.xml")!);
    expect(xml).toContain('<wp:extent cx="9525" cy="9525"/>');
    expect(xml).not.toContain("3810000");
  });

  it("IR 里带显示尺寸时优先于图片自身像素", async () => {
    // CommonMark link targets cannot contain spaces, so the `=300x150` form never reaches
    // the parser; the attribute can still be set programmatically, and export must honour it.
    const ir = {
      children: [
        {
          type: "paragraph",
          id: "p1",
          span: { start: 0, end: 1 },
          children: [
            {
              type: "image",
              id: "i1",
              span: { start: 0, end: 1 },
              url: "a.png",
              alt: "图",
              width: 300,
              height: 150,
            },
          ],
        },
      ],
    } as unknown as DocumentIR;
    const files = readZip(await renderDocx(ir));
    const xml = decode(files.get("word/document.xml")!);
    expect(xml).toContain('<wp:extent cx="2857500" cy="1428750"/>');
  });

  it("特殊字符被转义，不会破坏 XML", async () => {
    const files = await docxOf('正文 <tag> & "引号"');
    const xml = decode(files.get("word/document.xml")!);
    expect(xml).toContain("&lt;tag&gt;");
    expect(xml).toContain("&amp;");
    expect(xml).not.toContain("<tag>");
  });
});
