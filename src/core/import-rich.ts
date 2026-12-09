/**
 * Rich-text file import: HTML / DOCX → Markdown.
 *
 * HTML goes through the same converter as clipboard paste, so copying a page and opening its
 * saved file produce identical Markdown. DOCX is a ZIP of OOXML: we read `word/document.xml`,
 * map the handful of constructs a Markdown file can express (paragraphs, headings, bold/italic/
 * highlight, line breaks, hyperlinks), then feed the resulting HTML through the same converter.
 * Unsupported constructs degrade to plain text rather than being dropped.
 */
import { htmlToMarkdown } from "./paste-html";
import { clipHtml } from "./web-clipper";
import { readZip } from "./plugin/package";

export type RichImportResult = { markdown: string; images: string[] };

const decoder = new TextDecoder();

/** Convert one `<w:r>…</w:r>` run into HTML, preserving its rPr marks. */
function runToHtml(run: string): string {
  const props = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(run)?.[1] ?? "";
  let text = "";
  for (const t of run.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)) text += t[1];
  if (!text && /<w:tab\b/.test(run)) text = "\t";
  if (!text && /<w:br\b/.test(run)) text = "<br>";
  if (!text) return "";
  // w:t content is XML-escaped already; keep entity references intact.
  let out = text;
  if (/<w:b\b/.test(props)) out = `<strong>${out}</strong>`;
  if (/<w:i\b/.test(props)) out = `<em>${out}</em>`;
  if (/<w:highlight\b/.test(props)) out = `<mark>${out}</mark>`;
  return out;
}

/** OOXML `word/document.xml` → HTML that the Markdown converter understands. */
export function ooxmlToHtml(xml: string): string {
  const body = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/.exec(xml)?.[1] ?? xml;
  const paragraphs = body.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) ?? [];
  const html = paragraphs.map((p) => {
    const style = /<w:pStyle w:val="Heading([1-6])"/.exec(p)?.[1];
    const runs = p.match(/<w:r\b[^>]*>[\s\S]*?<\/w:r>/g) ?? [];
    const inner = runs.map(runToHtml).join("");
    return style ? `<h${style}>${inner}</h${style}>` : `<p>${inner}</p>`;
  });
  return html.join("\n");
}

/** Convert an imported file's bytes to Markdown. `doc` is the host document for DOM parsing. */
export async function richFileToMarkdown(
  bytes: Uint8Array,
  fileName: string,
  doc: Document,
): Promise<RichImportResult> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".html") || lower.endsWith(".htm")) {
    const html = decoder.decode(bytes);
    // Saved web pages carry a lot of chrome; clip to the article when one is present.
    const { markdown, images } = htmlToMarkdown(html, doc);
    const clipped = clipHtml(html, { doc });
    return clipped.extracted ? { markdown: clipped.markdown, images } : { markdown, images };
  }
  if (lower.endsWith(".docx")) {
    const entries = await readZip(bytes);
    const documentEntry = entries.find((entry) => entry.name === "word/document.xml");
    if (!documentEntry) throw new Error("DOCX is missing word/document.xml");
    const html = ooxmlToHtml(decoder.decode(documentEntry.compressed));
    return htmlToMarkdown(html, doc);
  }
  throw new Error(`Unsupported import format: ${fileName}`);
}

/** Re-export for callers that only need the extension check before reading bytes. */
export function isRichImportFile(fileName: string): boolean {
  return /\.(html?|docx)$/i.test(fileName);
}
