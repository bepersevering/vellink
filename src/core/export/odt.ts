/**
 * DocumentIR → ODT (OpenDocument Text).
 *
 * Like EPUB, reuses the ZIP writer. ODT body content is expressed in content.xml using
 * office:text / text:h / text:p / text:list / table:table,
 * reusing the IR traversal rather than routing back through HTML — ensuring the same
 * semantic mapping as DOCX export.
 */

import type { BlockNode, DocumentIR, InlineNode } from "../ir/types";
import { createZip, textEntry } from "./zip";
import { latexToOdfMath } from "./odf-math";
import { fitWidth, imageSize, pxToCm } from "./image-size";
import { xmlAttr } from "../text/escape";
import { isHardBreakText } from "./line-break";

/** Formulas live as separate OLE-ish subdocuments; this collects them while walking. */
interface Ctx {
  formulas: string[];
  /** Embedded pictures, written into Pictures/ and listed in the manifest. */
  images: { ext: string; data: Uint8Array }[];
  /** label → body, collected before the walk (definitions usually sit at the end). */
  footnoteDefs: Map<string, string>;
  /** How many footnotes have been emitted, used for `text:note-citation`. */
  footnoteCount: number;
  /** Local-only column widths by table order. */
  tableWidths?: ReadonlyArray<readonly number[]>;
  tableCounter: number;
  /** Column-width style definitions, collected during the body walk. */
  columnStyles: string[];
}

/** Definitions may be nested inside quotes or lists. */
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

/**
 * Rough on-screen size for a formula frame: ODF frames are laid out by the given size and
 * are not re-flowed by the reader, so guess from the source length and let the user resize.
 */
function formulaFrame(index: number, latex: string, block: boolean): string {
  const width = Math.min(14, Math.max(1.2, latex.trim().length * 0.19 + 0.7)).toFixed(2);
  const height = block ? "1.6cm" : "1.05cm";
  const anchor = block ? "as-char" : "as-char";
  return `<draw:frame draw:style-name="Formula" draw:name="Equation${index + 1}" text:anchor-type="${anchor}" svg:width="${width}cm" svg:height="${height}"><draw:object xlink:href="./Object ${index + 1}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame>`;
}

function inline(nodes: readonly InlineNode[], ctx: Ctx): string {
  let out = "";
  for (const n of nodes) {
    switch (n.type) {
      case "text":
        out += isHardBreakText(n.value) ? "<text:line-break/>" : xmlAttr(n.value);
        break;
      case "lineBreak":
        out += "<text:line-break/>";
        break;
      case "strong":
        out += `<text:span text:style-name="Bold">${inline(n.children, ctx)}</text:span>`;
        break;
      case "emphasis":
        out += `<text:span text:style-name="Italic">${inline(n.children, ctx)}</text:span>`;
        break;
      case "strikethrough":
        out += `<text:span text:style-name="Strikethrough">${inline(n.children, ctx)}</text:span>`;
        break;
      case "inlineCode":
        out += `<text:span text:style-name="Code">${xmlAttr(n.value)}</text:span>`;
        break;
      case "subscript":
        out += `<text:span text:style-name="Subscript">${xmlAttr(n.value)}</text:span>`;
        break;
      case "superscript":
        out += `<text:span text:style-name="Superscript">${xmlAttr(n.value)}</text:span>`;
        break;
      case "highlight":
        out += `<text:span text:style-name="Highlight">${xmlAttr(n.value)}</text:span>`;
        break;
      case "underline":
        out += `<text:span text:style-name="Underline">${xmlAttr(n.value)}</text:span>`;
        break;
      case "link":
        out += `<text:a xlink:href="${xmlAttr(n.url)}">${inline(n.children, ctx)}</text:a>`;
        break;
      case "wikiLink":
        out += `[[${n.embed ? "!" : ""}${xmlAttr(n.target)}]]`;
        break;
      case "footnoteRef": {
        const body = ctx.footnoteDefs.get(n.label);
        if (body === undefined) {
          out += xmlAttr(`[${n.label}]`);
          break;
        }
        ctx.footnoteCount += 1;
        const number = ctx.footnoteCount;
        const paragraphs = body
          .split("\n")
          .map((line) => `<text:p>${xmlAttr(line)}</text:p>`)
          .join("");
        out += `<text:note text:id="ftn${number}" text:note-class="footnote"><text:note-citation>${number}</text:note-citation><text:note-body>${paragraphs}</text:note-body></text:note>`;
        break;
      }
      case "inlineMath": {
        const content = latexToOdfMath(n.value);
        if (!content) {
          out += xmlAttr(`$${n.value}$`);
          break;
        }
        out += formulaFrame(ctx.formulas.push(content) - 1, n.value, false);
        break;
      }
      case "image": {
        const match = /^data:image\/(png|jpeg|gif|webp);base64,(.+)$/s.exec(n.url);
        if (!match) {
          // Remote or relative images are not embedded: an ODT that silently points at the
          // author's disk is worse than a visible placeholder.
          out += `[${xmlAttr(n.alt || n.url)}]`;
          break;
        }
        const bin = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
        const ext = match[1] === "jpeg" ? "jpg" : match[1];
        const index = ctx.images.push({ ext, data: bin }) - 1;
        // ODF frames are laid out at the stated size and never re-flowed, so measure first
        const measured = bin.length ? imageSize(bin) : null;
        const fitted = measured
          ? fitWidth(measured, Math.round((15 / 2.54) * 96))
          : { width: 480, height: 320 };
        const width = pxToCm(n.width ?? fitted.width);
        const ratio = n.width && n.height ? n.height / n.width : fitted.height / fitted.width;
        const height = pxToCm(
          n.height ?? Math.max(1, Math.round((n.width ?? fitted.width) * ratio)),
        );
        out += `<draw:frame draw:style-name="Figure" draw:name="Image${index + 1}" text:anchor-type="as-char" svg:width="${width}cm" svg:height="${height}cm"><draw:image xlink:href="Pictures/image${index + 1}.${ext}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame>`;
        break;
      }
    }
  }
  return out;
}

function blocks(nodes: readonly BlockNode[], ctx: Ctx): string {
  let out = "";
  for (const node of nodes) {
    switch (node.type) {
      case "heading":
        out += `<text:h text:outline-level="${Math.min(6, Math.max(1, node.depth))}">${inline(node.children, ctx)}</text:h>`;
        break;
      case "paragraph": {
        const centerOnly =
          node.children.length === 1 &&
          node.children[0].type === "image" &&
          node.children[0].align === "center";
        out += `<text:p${centerOnly ? ' text:style-name="Center"' : ""}>${inline(node.children, ctx)}</text:p>`;
        break;
      }
      case "code":
        out += `<text:p text:style-name="Code">${xmlAttr(node.value.replace(/\n/g, " ⏎ "))}</text:p>`;
        break;
      case "blockquote":
        out += `<text:p text:style-name="Quote">${blocks(node.children, ctx).replace(/<text:p>|<\/text:p>/g, "")}</text:p>`;
        break;
      case "list": {
        out += `<text:list>${node.children
          .map((item) => {
            const text = item.children
              .filter((b) => b.type === "paragraph")
              .map((b) => (b.type === "paragraph" ? inline(b.children, ctx) : ""))
              .join("");
            return `<text:list-item><text:p>${item.checked === undefined ? "" : item.checked ? "[x] " : "[ ] "}${text}</text:p></text:list-item>`;
          })
          .join("")}</text:list>`;
        break;
      }
      case "table": {
        const rows = node.children;
        if (!rows.length) break;
        const widths = ctx.tableWidths?.[ctx.tableCounter++];
        const colStyles = widths?.map((w) => {
          const name = `TableCol${ctx.columnStyles.length + 1}`;
          ctx.columnStyles.push(
            `<style:style style:name="${name}" style:family="table-column"><style:table-column-properties style:column-width="${pxToCm(w).toFixed(2)}cm"/></style:style>`,
          );
          return name;
        });
        out += `<table:table>${colStyles?.length ? colStyles.map((n) => `<table:table-column table:style-name="${n}"/>`).join("") : ""}${rows
          .map(
            (row) =>
              `<table:table-row>${row.children
                .map(
                  (cell) =>
                    `<table:table-cell><text:p>${inline(cell.children, ctx)}</text:p></table:table-cell>`,
                )
                .join("")}</table:table-row>`,
          )
          .join("")}</table:table>`;
        break;
      }
      case "mathBlock": {
        const content = latexToOdfMath(node.value);
        if (content) {
          out += `<text:p text:style-name="FormulaBlock">${formulaFrame(ctx.formulas.push(content) - 1, node.value, true)}</text:p>`;
        } else {
          out += `<text:p text:style-name="Code">${xmlAttr(node.value)}</text:p>`;
        }
        break;
      }
      case "thematicBreak":
        out += "<text:p>────────</text:p>";
        break;
      case "frontmatter":
      case "toc":
      case "footnoteDef":
        break;
    }
  }
  return out;
}

const MIMETYPE = "application/vnd.oasis.opendocument.text";

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

function manifestFor(formulas: number, images: readonly { ext: string }[]): string {
  // Each formula is a subdocument directory; both the folder and its content.xml need an entry
  const objects = Array.from(
    { length: formulas },
    (_, i) =>
      `<manifest:file-entry manifest:full-path="Object ${i + 1}/" manifest:media-type=""/>` +
      `<manifest:file-entry manifest:full-path="Object ${i + 1}/content.xml" manifest:media-type="text/xml"/>`,
  ).join("");
  const pictures = images.length
    ? `<manifest:file-entry manifest:full-path="Pictures/" manifest:media-type=""/>` +
      images
        .map(
          (image, i) =>
            `<manifest:file-entry manifest:full-path="Pictures/image${i + 1}.${image.ext}" manifest:media-type="${MIME_BY_EXT[image.ext] ?? "image/png"}"/>`,
        )
        .join("")
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">
<manifest:file-entry manifest:full-path="/" manifest:media-type="${MIMETYPE}"/>
<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>
<manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>
${objects}${pictures}</manifest:manifest>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"><office:styles>
<style:style xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" style:name="Code" style:family="paragraph"/>
<style:style xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" style:name="Quote" style:family="paragraph"/>
</office:styles></office:document-styles>`;

/** Generate the ODT binary. */
export async function renderOdt(
  ir: DocumentIR | readonly BlockNode[],
  options: { tableWidths?: ReadonlyArray<readonly number[]> } = {},
): Promise<Uint8Array> {
  const nodes: readonly BlockNode[] = "children" in ir ? ir.children : ir;
  const footnoteDefs = new Map<string, string>();
  collectFootnoteDefs(nodes, footnoteDefs);
  const ctx: Ctx = {
    formulas: [],
    images: [],
    footnoteDefs,
    footnoteCount: 0,
    tableWidths: options.tableWidths,
    tableCounter: 0,
    columnStyles: [],
  };
  const body = blocks(nodes, ctx);
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink">
<office:automatic-styles>
<style:style style:name="Center" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="center"/></style:style>
<style:style style:name="Bold" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>
<style:style style:name="Italic" style:family="text"><style:text-properties fo:font-style="italic"/></style:style>
<style:style style:name="Code" style:family="text"><style:text-properties style:font-name="Liberation Mono"/></style:style>
<style:style style:name="Subscript" style:family="text"><style:text-properties style:text-position="sub 58%"/></style:style>
<style:style style:name="Superscript" style:family="text"><style:text-properties style:text-position="super 58%"/></style:style>
<style:style style:name="Highlight" style:family="text"><style:text-properties fo:background-color="#ffff00"/></style:style>
<style:style style:name="Strikethrough" style:family="text"><style:text-properties style:text-line-through-style="solid"/></style:style>
<style:style style:name="Underline" style:family="text"><style:text-properties style:text-underline-style="solid"/></style:style>
<style:style style:name="FormulaBlock" style:family="paragraph"><style:paragraph-properties fo:text-align="center"/></style:style>
<style:style style:name="Formula" style:family="graphic"><style:graphic-properties style:vertical-pos="middle" style:vertical-rel="text"/></style:style>
<style:style style:name="Figure" style:family="graphic"><style:graphic-properties style:vertical-pos="middle" style:vertical-rel="text"/></style:style>
${ctx.columnStyles.join("\n")}
</office:automatic-styles>
<office:body><office:text>${body}</office:text></office:body>
</office:document-content>`;
  return createZip([
    textEntry("mimetype", MIMETYPE),
    textEntry("META-INF/manifest.xml", manifestFor(ctx.formulas.length, ctx.images)),
    textEntry("content.xml", content),
    textEntry("styles.xml", STYLES),
    textEntry(
      "meta.xml",
      `<?xml version="1.0" encoding="UTF-8"?><office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"><office:meta/></office:document-meta>`,
    ),
    ...ctx.formulas.map((formula, i) => textEntry(`Object ${i + 1}/content.xml`, formula)),
    ...ctx.images.map((image, i) => ({
      name: `Pictures/image${i + 1}.${image.ext}`,
      data: image.data,
    })),
  ]);
}
