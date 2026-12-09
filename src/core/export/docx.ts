/**
 * DocumentIR → DOCX (OOXML).
 *
 * Only writes the minimal structure Word needs to open the file: [Content_Types].xml / _rels/.rels /
 * word/document.xml / word/_rels/document.xml.rels / word/styles.xml.
 * Images are written as separate media entries and referenced by rId in document.xml.
 */

import type { BlockNode, DocumentIR, InlineNode } from "../ir/types";
import { createZip, textEntry, type ZipEntry } from "./zip";
import { latexToOmml } from "./omml";
import { fitWidth, imageSize, pxToEmu } from "./image-size";
import { ooxmlText } from "../text/escape";
import { isHardBreakText } from "./line-break";

/** Widest a picture may get: 6 inches, i.e. the text column of a Letter page with 1" margins. */
const MAX_IMAGE_EMU = pxToEmu(6 * 96);

interface Ctx {
  images: { id: string; data: Uint8Array; ext: string }[];
  /** Footnotes in reference order; the index + 1 is the Word footnote id. */
  footnotes: string[];
  /** label → body text, collected before the walk so a reference can be defined later. */
  footnoteDefs: Map<string, string>;
  /** Local-only column widths by table order; twips for w:tblGrid / w:tcW. */
  tableWidths?: ReadonlyArray<readonly number[]>;
  tableCounter: number;
}

function inline(nodes: readonly InlineNode[], ctx: Ctx): string {
  let out = "";
  for (const n of nodes) {
    switch (n.type) {
      case "text":
        out += isHardBreakText(n.value)
          ? "<w:r><w:br/></w:r>"
          : `<w:r><w:t xml:space="preserve">${ooxmlText(n.value)}</w:t></w:r>`;
        break;
      case "lineBreak":
        out += "<w:r><w:br/></w:r>";
        break;
      case "strong":
      case "emphasis":
      case "strikethrough": {
        const mark =
          n.type === "strong" ? "<w:b/>" : n.type === "emphasis" ? "<w:i/>" : "<w:strike/>";
        // Bold/italic flatten the child runs into one run. An equation cannot live inside
        // <w:r> (OMML only nests in a paragraph), so pull any m:oMath out and append it after.
        const equations: string[] = [];
        const flattened = inline(n.children, ctx)
          .replace(/<m:oMath>[\s\S]*?<\/m:oMath>/g, (found) => {
            equations.push(found);
            return "";
          })
          .replace(/<w:r>/g, "")
          .replace(/<\/w:r>/g, "");
        out += `<w:r>${mark}${flattened}</w:r>${equations.join("")}`;
        break;
      }
      case "inlineCode":
        out += `<w:r><w:rFonts w:ascii="Consolas" w:eastAsia="Consolas"/><w:t xml:space="preserve">${ooxmlText(n.value)}</w:t></w:r>`;
        break;
      case "subscript":
        out += `<w:r><w:rPr><w:vertAlign w:val="subscript"/></w:rPr><w:t xml:space="preserve">${ooxmlText(n.value)}</w:t></w:r>`;
        break;
      case "superscript":
        out += `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t xml:space="preserve">${ooxmlText(n.value)}</w:t></w:r>`;
        break;
      case "highlight":
        out += `<w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t xml:space="preserve">${ooxmlText(n.value)}</w:t></w:r>`;
        break;
      case "underline":
        out += `<w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">${ooxmlText(n.value)}</w:t></w:r>`;
        break;
      case "link":
        out += inline(n.children, ctx);
        break;
      case "footnoteRef": {
        const body = ctx.footnoteDefs.get(n.label);
        if (body === undefined) {
          // Undefined label: keep the marker visible rather than silently dropping it
          out += `<w:r><w:vertAlign w:val="superscript"/><w:t>[${ooxmlText(n.label)}]</w:t></w:r>`;
          break;
        }
        const id = ctx.footnotes.push(body);
        out += `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`;
        break;
      }
      case "wikiLink":
        out += `<w:r><w:t>[[${n.embed ? "!" : ""}${ooxmlText(n.target)}]]</w:t></w:r>`;
        break;
      case "inlineMath":
        // Native Word equation (OMML), not "$…$" text: the formula stays selectable and editable
        out += latexToOmml(n.value);
        break;
      case "image": {
        const id = `rId${ctx.images.length + 1}`;
        const match = /^data:image\/(png|jpeg|gif|webp);base64,(.+)$/s.exec(n.url);
        const bin = match
          ? Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0))
          : new Uint8Array();
        ctx.images.push({
          id,
          data: bin,
          ext: match ? (match[1] === "jpeg" ? "jpeg" : match[1]) : "png",
        });

        // Size the frame from the real pixel dimensions; a fixed box would squash every
        // picture into the same 10.6 × 7 cm rectangle.
        const measured = bin.length ? imageSize(bin) : null;
        let cx = 3810000;
        let cy = 2540000;
        if (n.width) {
          // Explicit `![alt](url =300x200)` wins over whatever the file says
          cx = pxToEmu(n.width);
          const ratio =
            n.height && n.width
              ? n.height / n.width
              : measured
                ? measured.height / measured.width
                : 0.75;
          cy = pxToEmu(Math.max(1, Math.round(n.width * ratio)));
        } else if (measured) {
          const fitted = fitWidth(measured, MAX_IMAGE_EMU / 9525);
          cx = pxToEmu(fitted.width);
          cy = pxToEmu(fitted.height);
        }
        out += `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${ctx.images.length}" name="image${ctx.images.length}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="image"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
        break;
      }
    }
  }
  return out;
}

function paragraph(text: string, style?: string): string {
  return `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${ooxmlText(text)}</w:t></w:r></w:p>`;
}

function blocks(nodes: readonly BlockNode[], ctx: Ctx): string {
  let out = "";
  for (const node of nodes) {
    switch (node.type) {
      case "heading": {
        const level = Math.min(6, Math.max(1, node.depth));
        out += `<w:p><w:pPr><w:pStyle w:val="Heading${level}"/></w:pPr>${inline(node.children, ctx)}</w:p>`;
        break;
      }
      case "paragraph": {
        // A paragraph holding only a center-aligned image gets real OOXML justification.
        // Left/right stay inline (wp:inline can't float) and are left as-is.
        const centerOnly =
          node.children.length === 1 &&
          node.children[0].type === "image" &&
          node.children[0].align === "center";
        const pPr = centerOnly ? '<w:pPr><w:jc w:val="center"/></w:pPr>' : "";
        out += `<w:p>${pPr}${inline(node.children, ctx)}</w:p>`;
        break;
      }
      case "code":
        for (const line of node.value.split("\n")) {
          out += `<w:p><w:pPr><w:spacing w:after="0"/></w:pPr><w:r><w:rFonts w:ascii="Consolas" w:eastAsia="Consolas"/><w:t xml:space="preserve">${ooxmlText(line)}</w:t></w:r></w:p>`;
        }
        break;
      case "blockquote":
        out += blocks(node.children, ctx);
        break;
      case "list": {
        for (const item of node.children) {
          const text = item.children
            .filter((b) => b.type === "paragraph")
            .map((b) => (b.type === "paragraph" ? inline(b.children, ctx) : ""))
            .join("");
          const marker = item.checked === undefined ? "" : item.checked ? "[x] " : "[ ] ";
          out += `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${node.ordered ? 2 : 1}"/></w:numPr></w:pPr><w:r><w:t xml:space="preserve">${marker}</w:t></w:r>${text}</w:p>`;
        }
        break;
      }
      case "table": {
        const rows = node.children;
        if (!rows.length) break;
        const widths = ctx.tableWidths?.[ctx.tableCounter++];
        // 96 dpi: 1 CSS px ≈ 15 twips (dxa). Keeps Word's grid close to the editor view.
        const twips = widths?.map((w) => Math.max(240, Math.round(w * 15)));
        out +=
          '<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single"/><w:left w:val="single"/><w:bottom w:val="single"/><w:right w:val="single"/><w:insideH w:val="single"/><w:insideV w:val="single"/></w:tblBorders></w:tblPr>';
        if (twips?.length)
          out += `<w:tblGrid>${twips.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`;
        for (const row of rows) {
          out += "<w:tr>";
          for (const [i, cell] of row.children.entries()) {
            const w = twips?.[i] ?? 2400;
            out += `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr><w:p>${inline(cell.children, ctx)}</w:p></w:tc>`;
          }
          out += "</w:tr>";
        }
        out += "</w:tbl>";
        break;
      }
      case "mathBlock": {
        // Standalone equation: centred paragraph, same OMML conversion as inline
        const omml = latexToOmml(node.value);
        if (omml) {
          out += `<w:p><m:oMathPara><m:oMathParaPr><m:jc m:val="center"/></m:oMathParaPr>${omml}</m:oMathPara></w:p>`;
        } else {
          out += paragraph(node.value);
        }
        break;
      }
      case "frontmatter":
      case "toc":
      case "footnoteDef":
        break;
      case "thematicBreak":
        out += paragraph("────────");
        break;
    }
  }
  return out;
}

/** Footnote definitions, including ones nested inside quotes or lists. */
function collectFootnoteDefs(nodes: readonly BlockNode[], into: Map<string, string>): void {
  for (const node of nodes) {
    if (node.type === "footnoteDef") {
      into.set(node.label, node.text);
    } else if (node.type === "blockquote") {
      collectFootnoteDefs(node.children, into);
    } else if (node.type === "list") {
      for (const item of node.children) collectFootnoteDefs(item.children, into);
    }
  }
}

/** Multi-line footnote bodies become runs separated by <w:br/>, not literal newlines. */
function footnoteRuns(text: string): string {
  return text
    .split("\n")
    .map(
      (line, index) =>
        `${index ? "<w:r><w:br/></w:r>" : ""}<w:r><w:t xml:space="preserve">${ooxmlText(line)}</w:t></w:r>`,
    )
    .join("");
}

function footnotesXml(bodies: readonly string[]): string {
  const separator = (id: number, type: string, tag: string) =>
    `<w:footnote w:type="${type}" w:id="${id}"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:${tag}/></w:r></w:p></w:footnote>`;
  const items = bodies
    .map(
      (text, index) =>
        `<w:footnote w:id="${index + 1}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>${footnoteRuns(text)}</w:p></w:footnote>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${separator(-1, "separator", "separator")}${separator(0, "continuationSeparator", "continuationSeparator")}${items}</w:footnotes>`;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Default Extension="jpeg" ContentType="image/jpeg"/>
<Default Extension="gif" ContentType="image/gif"/>
<Default Extension="webp" ContentType="image/webp"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>
</Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="18"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>
${[1, 2, 3, 4, 5, 6]
  .map(
    (n) =>
      `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="${Math.max(24, 40 - n * 2)}"/></w:rPr></w:style>`,
  )
  .join("\n")}
</w:styles>`;

/** Generate the DOCX binary. */
export async function renderDocx(
  ir: DocumentIR | readonly BlockNode[],
  options: { tableWidths?: ReadonlyArray<readonly number[]> } = {},
): Promise<Uint8Array> {
  const nodes: readonly BlockNode[] = "children" in ir ? ir.children : ir;
  const footnoteDefs = new Map<string, string>();
  collectFootnoteDefs(nodes, footnoteDefs);
  const ctx: Ctx = {
    images: [],
    footnotes: [],
    footnoteDefs,
    tableWidths: options.tableWidths,
    tableCounter: 0,
  };
  const body = blocks(nodes, ctx);

  const rels =
    ctx.images
      .map(
        (img) =>
          `<Relationship Id="${img.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${img.id.slice(3)}.${img.ext}"/>`,
      )
      .join("") +
    // Non-numeric id so it can never collide with the image rIds above
    (ctx.footnotes.length
      ? `<Relationship Id="rIdFootnotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>`
      : "");
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
<w:body>${body}<w:sectPr/></w:body></w:document>`;

  const entries: ZipEntry[] = [
    textEntry("[Content_Types].xml", CONTENT_TYPES),
    textEntry("_rels/.rels", ROOT_RELS),
    textEntry("word/document.xml", document),
    textEntry(
      "word/_rels/document.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`,
    ),
    textEntry("word/styles.xml", STYLES),
    ...ctx.images.map((img) => ({
      name: `word/media/image${img.id.slice(3)}.${img.ext}`,
      data: img.data,
    })),
    // Only emit the part when something actually references it: an empty footnotes
    // document is legal but pointless, and Word flags unlinked parts on repair.
    ...(ctx.footnotes.length ? [textEntry("word/footnotes.xml", footnotesXml(ctx.footnotes))] : []),
  ];
  return createZip(entries);
}
