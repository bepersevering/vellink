/**
 * DocumentIR → HTML.
 *
 * Why not use an off-the-shelf markdown→HTML converter:
 * 1. The IR is the single source of truth; export must match exactly what the editor shows,
 *    without a second parsing pipeline;
 * 2. Exported files are meant to be sent to others — a single file, inlined styles, zero external dependencies.
 *
 * The styles deliberately mirror `.doc-body` font size / line height / spacing (system UI font
 * body, 1.9 line height, 20px paragraph gaps), so "opened after export" and "in the editor"
 * share the same layout rather than being two versions of the document.
 */

import { fontStack, MONO_STACK, type FontFamilyId } from "../fonts";
import type { BlockNode, DocumentIR, InlineNode } from "../ir/types";
import katex from "katex";
import { isHardBreakText } from "./line-break";
import { highlightHtml } from "../view/code-highlight";
import { headingAnchor } from "../ext-syntax";
import { sanitizeCss } from "../custom-css";
import { renderBlockExport } from "../view/block-renderers";
import { resolveImageBase } from "./image-base";
import { DEFAULT_EXPORT_PAGE, paperSizeCss, type ExportPageOptions } from "./page-options";
import { htmlText } from "../text/escape";
import { prepareMath, type MathRenderOptions } from "../math-options";
import { renderRawHtml } from "../html-raw";

/** Historical name kept for existing callers; the implementation lives in core/text/escape. */
export { htmlText as escapeHtml };

/** Math rendering: MathML output is pure markup with no font dependencies, so the exported single file is truly self-contained. */
function mathHtml(
  value: string,
  displayMode: boolean,
  options: MathRenderOptions | undefined,
): string {
  try {
    const prepared = prepareMath(value, displayMode, options);
    return katex.renderToString(prepared.source, {
      throwOnError: false,
      output: "mathml",
      displayMode,
      strict: "ignore",
      macros: prepared.macros,
    });
  } catch {
    // Fall back to readable source for extreme invalid input; never let a formula break the whole export
    return `<code>${htmlText(value)}</code>`;
  }
}

// Stacks come from the single source in core/fonts, so the editor and its exports cannot drift.
// All prefer the platform's own UI / mono font; no web fonts are shipped or referenced.
const FONT_DOC = fontStack("system");
const FONT_UI = FONT_DOC;
const FONT_MONO = MONO_STACK;

/* ------------------------------ URL ------------------------------ */

/**
 * Exported files are opened by double-clicking, so links that execute scripts on click must be blocked.
 *
 * Escaping can't stop `javascript:alert(1)` — it has neither quotes nor angle brackets, so it
 * passes straight into href. Use a protocol allowlist instead: only http(s)/mailto/tel/file,
 * plus relative paths and anchors (no scheme means an in-document relative reference, hence safe).
 * Everything else is downgraded to `#`.
 */
export function safeUrl(raw: string): string {
  const url = raw.trim();
  if (!url) return "#";
  // No "scheme:" prefix → relative path, anchor, `www.x.com`, etc.: keep as-is
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
  return /^(?:https?|mailto|tel|file):/i.test(url) ? url : "#";
}

/** Images additionally allow inline data:image/* (pasted screenshots are often in this form). */
function safeImageUrl(raw: string): string {
  return /^data:image\//i.test(raw.trim()) ? raw.trim() : safeUrl(raw);
}

/* ------------------------------ Inline ------------------------------ */

/**
 * Footnote label → display number for the *current* render pass.
 *
 * The marker should read "1", "2" … like the list at the bottom, not repeat the author's
 * label (`[^note]` would otherwise print the word "note"). Threading a map through every
 * renderInline call site would mean touching seven signatures for one lookup, so the pass
 * installs it here instead — safe because rendering is synchronous and non-reentrant.
 */
/**
 * RENDER STATE — DO NOT ASYNCIFY.
 *
 * footnoteNumbers / mathCounter / tableWidths (and their companions below) are module-level
 * scratch state installed at the start of a render and reset at its end. They are correct only
 * because every render path is synchronous and non-reentrant: a second render cannot interleave
 * and read another document's counters. Introducing `await`, a worker, or any re-entrant call
 * between `renderBody` setup and teardown will cross-talk numbers/footnotes across renders.
 * If async rendering is ever needed, thread this state through an explicit context object first.
 */
let footnoteNumbers: Map<string, number> | null = null;
/** Render-layer formula counter, reset at each renderBody call like footnoteNumbers. */
let mathCounter = 0;
let mathNumbering = false;
let mathOptions: MathRenderOptions | undefined;
/** Locally stored column widths, walked in document order like mathCounter. */
let tableWidths: ReadonlyArray<readonly number[]> = [];
let tableCounter = 0;

function withFootnoteNumbers<T>(numbers: Map<string, number>, run: () => T): T {
  const previous = footnoteNumbers;
  footnoteNumbers = numbers;
  try {
    return run();
  } finally {
    footnoteNumbers = previous;
  }
}

function renderInline(nodes: readonly InlineNode[], imageBase = ""): string {
  let out = "";
  for (const node of nodes) out += renderInlineNode(node, imageBase);
  return out;
}

function renderInlineNode(node: InlineNode, imageBase = ""): string {
  switch (node.type) {
    case "text": {
      // A newline inside a paragraph is just a space in the editor (HTML collapses it too); a
      // text node consisting only of newlines is a Markdown hard break ("  \n") and must become
      // <br>, otherwise the two lines merge into one
      if (isHardBreakText(node.value)) return "<br>";
      return htmlText(node.value);
    }
    case "emphasis":
      return `<em>${renderInline(node.children, imageBase)}</em>`;
    case "strong":
      return `<strong>${renderInline(node.children, imageBase)}</strong>`;
    case "strikethrough":
      return `<s>${renderInline(node.children, imageBase)}</s>`;
    case "inlineCode":
      return `<code>${htmlText(node.value)}</code>`;
    case "subscript":
      return `<sub>${htmlText(node.value)}</sub>`;
    case "superscript":
      return `<sup>${htmlText(node.value)}</sup>`;
    case "highlight":
      return `<mark>${htmlText(node.value)}</mark>`;
    case "underline":
      return `<u>${htmlText(node.value)}</u>`;
    case "link": {
      const title = node.title ? ` title="${htmlText(node.title)}"` : "";
      return `<a href="${htmlText(safeUrl(node.url))}"${title} rel="noopener">${renderInline(node.children, imageBase)}</a>`;
    }
    case "wikiLink":
      // A wiki link points to another note in the workspace, which may not travel with the
      // export: keep the readable text plus an underline, don't emit a link that would 404.
      // Embeds keep their `![[ ]]` spelling so the exported source stays recognisable.
      return node.embed
        ? `<span class="wl" data-embed>${htmlText(`![[${node.target}]]`)}</span>`
        : `<span class="wl">${htmlText(node.target)}</span>`;
    case "image": {
      const title = node.title ? ` title="${htmlText(node.title)}"` : "";
      const size =
        node.width && node.height
          ? ` width="${Number(node.width)}" height="${Number(node.height)}"`
          : "";
      const align =
        node.align === "left" || node.align === "center" || node.align === "right"
          ? ` align="${node.align}" class="img-align-${node.align}"`
          : "";
      return `<img src="${htmlText(safeImageUrl(resolveImageBase(node.url, imageBase)))}" alt="${htmlText(node.alt)}"${title}${size}${align} loading="lazy">`;
    }
    case "inlineMath":
      return mathHtml(node.value, false, mathOptions);
    case "htmlInline":
      return renderRawHtml(node);
    case "lineBreak":
      return "<br>";
    case "footnoteRef": {
      const number = footnoteNumbers?.get(node.label);
      return `<sup class="fn-ref"><a href="#fn-${htmlText(node.label)}">${number ?? htmlText(node.label)}</a></sup>`;
    }
    default:
      return "";
  }
}

/* ------------------------------ Blocks ------------------------------ */

function renderBlocks(
  nodes: readonly BlockNode[],
  toc: { depth: number; text: string; anchor: string }[] = [],
  imageBase = "",
): string {
  return nodes
    .map((node) => renderBlock(node, toc, imageBase))
    .filter((html) => html.length > 0)
    .join("\n");
}

function renderBlock(
  node: BlockNode,
  toc: { depth: number; text: string; anchor: string }[] = [],
  imageBase = "",
): string {
  switch (node.type) {
    case "paragraph": {
      const inner = renderInline(node.children, imageBase);
      // An empty paragraph is a blank line in the editor: use <br> so the browser doesn't collapse it away
      return inner ? `<p>${inner}</p>` : "<p><br></p>";
    }
    case "heading": {
      const level = Math.min(6, Math.max(1, node.depth));
      const anchor = headingAnchor(inlinePlain(node.children));
      return `<h${level} id="${htmlText(anchor)}">${renderInline(node.children, imageBase)}</h${level}>`;
    }
    case "code": {
      // Mermaid source stays readable in the export; plugin renderers may supply their own
      // synchronous exportHtml hook. Inlining live images needs async work, which conflicts
      // with the synchronous pipeline shared by HTML / print / EPUB — see gap list A2.9.
      const diagramLang = (node.lang ?? "").toLowerCase();
      if (diagramLang === "mermaid") {
        return `<pre class="mermaid-source mermaid-source"><code>${htmlText(node.value)}</code></pre>`;
      }
      const pluginHtml = renderBlockExport(node.lang, node.value);
      if (pluginHtml !== null) return pluginHtml;
      const lang = node.lang ? ` class="language-${htmlText(node.lang)}"` : "";
      // Highlighting only adds spans, without changing semantics; highlightHtml already escapes all text
      // Even without a language tag, use the generic keyword set so code blocks aren't monochrome
      const body = highlightHtml(node.value, node.lang ?? "");
      return `<pre><code${lang}>${body}</code></pre>`;
    }
    case "mathBlock": {
      const num = mathNumbering ? `(${++mathCounter})` : "";
      return `<div class="math-block">${mathHtml(node.value, true, mathOptions)}${num ? `<span class="math-num">${num}</span>` : ""}</div>`;
    }
    case "htmlBlock":
      return renderRawHtml(node);
    case "frontmatter": {
      // Frontmatter card: render each `key: value` line as a definition list; don't parse complex YAML
      const rows = node.value
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"))
        .map((line) => {
          const colon = line.indexOf(":");
          const key = colon === -1 ? line : line.slice(0, colon).trim();
          const value = colon === -1 ? "" : line.slice(colon + 1).trim();
          return `<dt>${htmlText(key)}</dt><dd>${htmlText(value)}</dd>`;
        })
        .join("");
      return `<dl class="frontmatter">${rows}</dl>`;
    }
    case "footnoteDef":
      return ""; // Definitions are collected into the footnotes section at the end
    case "toc": {
      if (!toc.length) return "";
      const items = toc
        .map(
          (h) =>
            `<li class="toc-l${h.depth}"><a href="#${htmlText(headingAnchor(h.text))}">${htmlText(h.text)}</a></li>`,
        )
        .join("\n");
      return `<nav class="toc"><ul>${items}</ul></nav>`;
    }
    case "blockquote":
      return `<blockquote>\n${renderBlocks(node.children)}\n</blockquote>`;
    case "list": {
      const tag = node.ordered ? "ol" : "ul";
      const start = node.ordered && node.start && node.start !== 1 ? ` start="${node.start}"` : "";
      const items = node.children
        .map((item) => {
          const task = item.checked;
          const box =
            task === undefined ? "" : `<input type="checkbox" disabled${task ? " checked" : ""}> `;
          // Single paragraph per item: don't wrap in <p>, or list items gain phantom paragraph spacing
          const compact =
            item.children.length === 1 && item.children[0].type === "paragraph"
              ? renderInline(item.children[0].children, imageBase)
              : renderBlocks(item.children);
          const cls = task === undefined ? "" : ' class="task"';
          return `<li${cls}>${box}${compact}</li>`;
        })
        .join("\n");
      return `<${tag}${start}>\n${items}\n</${tag}>`;
    }
    case "table": {
      const rows = node.children;
      if (rows.length === 0) return "";
      const widths = tableWidths[tableCounter++];
      const alignOf = (index: number) => node.align[index] ?? null;
      const total = widths?.reduce((sum, w) => sum + w, 0) ?? 0;
      const widthOf = (index: number) =>
        widths && total > 0 ? Math.round((widths[index] / total) * 1000) / 10 : null;
      const cell = (tag: "th" | "td", index: number, children: readonly InlineNode[]) => {
        const align = alignOf(index);
        const width = widthOf(index);
        const style = [
          align ? `text-align:${align}` : "",
          width !== null && width !== undefined ? `width:${width}%` : "",
        ]
          .filter(Boolean)
          .join(";");
        return `<${tag}${style ? ` style="${style}"` : ""}>${renderInline(children)}</${tag}>`;
      };
      const head = `<thead><tr>${rows[0].children
        .map((cell_, index) => cell("th", index, cell_.children))
        .join("")}</tr></thead>`;
      const body = rows
        .slice(1)
        .map(
          (row) =>
            `<tr>${row.children
              .map((cell_, index) => cell("td", index, cell_.children))
              .join("")}</tr>`,
        )
        .join("\n");
      return `<table>${head}${body ? `\n<tbody>${body}</tbody>` : ""}</table>`;
    }
    case "thematicBreak":
      return "<hr>";
    default:
      return "";
  }
}

/** Render just the body fragment (the print sheet injects it straight into the DOM; no <html> shell needed). */
export interface BodyOptions {
  /**
   * Insert a generated contents page before the body (PDF only).
   *
   * Word/ODT readers get real navigation from their own outline, but a printed PDF loses
   * the sidebar — hence a contents page. It is deliberately opt-in: HTML readers have the
   * document's own `[TOC]` if the author wanted one, and silently adding a page would
   * change layouts nobody asked to change.
   */
  autoToc?: boolean;
  /** Heading for that page, already localised by the caller. */
  tocTitle?: string;
  /** Number block formulas (1), (2) … in document order; inline formulas are never numbered. */
  numberMath?: boolean;
  /** KaTeX presentation switches shared with the editor (displaylines / physics). */
  mathOptions?: MathRenderOptions;
  /** Local-only column widths by table order; exported as percentages, never into Markdown. */
  tableWidths?: ReadonlyArray<readonly number[]>;
}

export function renderBody(
  ir: DocumentIR | readonly BlockNode[],
  imageBase = "",
  options: BodyOptions = {},
): string {
  const blocks: readonly BlockNode[] = "children" in ir ? ir.children : ir;
  mathCounter = 0;
  mathNumbering = options.numberMath === true;
  mathOptions = options.mathOptions;
  tableWidths = options.tableWidths ?? [];
  tableCounter = 0;
  // [TOC] needs every heading in the document: scan first, then add anchors to heading nodes for in-page links
  const toc = blocks
    .filter((b): b is Extract<BlockNode, { type: "heading" }> => b.type === "heading")
    .map((h) => ({
      depth: h.depth,
      text: inlinePlain(h.children),
      anchor: headingAnchor(inlinePlain(h.children)),
    }));
  const defs = blocks.filter(
    (b): b is Extract<BlockNode, { type: "footnoteDef" }> => b.type === "footnoteDef",
  );
  // Number by definition order: the <ol> below numbers itself the same way, so markers and
  // list entries always agree even when the author used words instead of digits.
  const numbers = new Map(defs.map((def, index) => [def.label, index + 1]));
  const body = defs.length
    ? withFootnoteNumbers(numbers, () => renderBlocks(blocks, toc, imageBase))
    : renderBlocks(blocks, toc, imageBase);

  // A single heading is not a table of contents, it is a title
  const wantsToc =
    options.autoToc && toc.length >= 2 && !blocks.some((block) => block.type === "toc");
  const tocPage = wantsToc
    ? `<nav class="toc toc-page"><div class="toc-title">${htmlText(options.tocTitle ?? "Contents")}</div><ul>${toc
        .map(
          (h) =>
            `<li class="toc-l${Math.min(6, Math.max(1, h.depth))}"><a href="#${htmlText(h.anchor)}">${htmlText(h.text)}</a></li>`,
        )
        .join("")}</ul></nav>\n`
    : "";

  if (!defs.length) return tocPage + body;
  // The <ol> supplies the number; printing the label here too would read "1. 1. …"
  const items = defs
    .map((d) => `<li id="fn-${htmlText(d.label)}">${htmlText(d.text)}</li>`)
    .join("\n");
  return `${tocPage}${body}\n<section class="footnotes"><ol>${items}</ol></section>`;
}

/** Plain text of inline nodes (used for heading anchors and TOC labels). */
function inlinePlain(nodes: readonly InlineNode[]): string {
  let out = "";
  for (const node of nodes) {
    if (node.type === "text") out += node.value;
    else if ("children" in node) out += inlinePlain(node.children as InlineNode[]);
    else if (node.type === "inlineMath") out += `$${node.value}$`;
  }
  return out;
}

/* ------------------------------ Styles ------------------------------ */

/**
 * Export stylesheet.
 *
 * `root` is the root selector: `body` for a standalone file, `.print-sheet` for the in-app
 * print panel — the same layout rules apply in both places, so "exported look" and
 * "printed look" never diverge.
 */
export function docCss(
  root: string,
  options: {
    dark?: boolean;
    fontFamily?: FontFamilyId;
    printDark?: boolean;
    page?: ExportPageOptions;
    /** Already-sanitized user CSS; appended last so it wins. */
    extraCss?: string;
    /** True for the in-app print sheet, where header/footer strips repeat on every page. */
    printStrips?: boolean;
    /** Force the dark palette regardless of the OS preference (used by dark PNG export). */
    forceDark?: boolean;
  } = {},
): string {
  const dark = options.dark !== false;
  const page = options.page ?? DEFAULT_EXPORT_PAGE;
  const bodyFont = options.fontFamily ? fontStack(options.fontFamily) : FONT_DOC;
  return `__R__ {
  font-family: ${bodyFont};
  font-size: 16px;
  line-height: 1.9;
  color: #373734;
  background: #fff;
  max-width: 46rem;
  margin: 0 auto;
  padding: 56px 28px 96px;
  -webkit-font-smoothing: antialiased;
  overflow-wrap: break-word;
}
__R__ p { margin: 0 0 20px; }
__R__ h1, __R__ h2, __R__ h3, __R__ h4, __R__ h5, __R__ h6 {
  font-family: ${bodyFont};
  font-weight: 600;
  letter-spacing: -0.01em;
  line-height: 1.35;
  margin: 40px 0 16px;
}
__R__ h1 { font-size: 34px; margin-top: 0; margin-bottom: 12px; }
__R__ h2 { font-size: 22px; }
__R__ h3 { font-size: 18px; margin-top: 30px; margin-bottom: 12px; }
__R__ h4 { font-size: 16px; margin-top: 26px; margin-bottom: 10px; }
__R__ h5, __R__ h6 { font-size: 15px; margin-top: 22px; margin-bottom: 8px; color: #6a6a66; }
__R__ > :first-child { margin-top: 0; }
__R__ a { color: #4554a8; text-decoration: none; border-bottom: 1px solid rgba(69, 84, 168, 0.3); }
__R__ strong { font-weight: 600; color: #2d2d2b; }
__R__ em { font-style: italic; }
__R__ sub { font-size: 0.72em; vertical-align: sub; }
__R__ sup { font-size: 0.72em; vertical-align: super; }
__R__ mark { background: #fff2a8; color: inherit; padding: 0 2px; border-radius: 2px; }
__R__ s { text-decoration: line-through; }
__R__ u { text-decoration: underline; }
__R__ code {
  font-family: ${FONT_MONO};
  font-size: 0.86em;
  background: #ececea;
  color: #4554a8;
  padding: 2px 6px;
  border-radius: 4px;
}
__R__ pre {
  font-family: ${FONT_MONO};
  font-size: 12.5px;
  line-height: 1.7;
  background: #f7f7f5;
  border: 1px solid #e8e8e4;
  border-radius: 9px;
  padding: 16px 18px;
  margin: 22px 0;
  overflow-x: auto;
  color: #4a4a55;
}
__R__ pre code { background: none; padding: 0; color: inherit; font-size: inherit; }
__R__ pre .cm { color: #9a9a95; }
__R__ pre .kw { color: #8250df; }
__R__ pre .st { color: #22863a; }
__R__ pre .nu { color: #b8860b; }
__R__ blockquote {
  border-left: 3px solid #5b6ec9;
  padding: 2px 0 2px 20px;
  margin: 24px 0;
  color: #7a7a75;
  font-style: italic;
}
__R__ blockquote > :last-child { margin-bottom: 0; }
__R__ ul, __R__ ol { margin: 0 0 20px; padding-left: 26px; }
__R__ li { margin-bottom: 8px; }
__R__ li > ul, __R__ li > ol { margin: 8px 0 0; }
__R__ li.task { list-style: none; margin-left: -22px; }
__R__ li.task input { margin-right: 8px; vertical-align: 1px; }
__R__ li.task > p { display: inline; }
__R__ .footnotes {
  margin-top: 48px;
  padding-top: 18px;
  border-top: 1px solid #e8e8e4;
  font-family: ${FONT_UI};
  font-size: 12px;
  color: #6a6a66;
}
__R__ .footnotes li { margin-bottom: 6px; }
__R__ .fn-ref a { text-decoration: none; }

__R__ .frontmatter {
  margin: 0 0 28px;
  padding: 14px 18px;
  background: #f7f7f5;
  border: 1px solid #e8e8e4;
  border-radius: 9px;
  font-family: ${FONT_UI};
  font-size: 13px;
}
__R__ .frontmatter dt {
  display: inline-block;
  min-width: 76px;
  font-weight: 600;
  color: #6a6a66;
}
__R__ .frontmatter dd { display: inline; margin: 0 0 4px; }
__R__ .toc {
  margin: 0 0 28px;
  padding: 14px 18px;
  background: #f7f7f5;
  border: 1px solid #e8e8e4;
  border-radius: 9px;
  font-family: ${FONT_UI};
  font-size: 13px;
}
__R__ .toc ul { margin: 0; padding-left: 20px; }
__R__ .toc li { margin-bottom: 4px; }
__R__ .toc .toc-l2 { padding-left: 14px; }
__R__ .toc .toc-l3 { padding-left: 28px; }
/* Generated contents page (PDF): its own page, no bullet clutter */
__R__ .toc-page { break-after: page; page-break-after: always; margin-bottom: 28px; }
__R__ .toc-page .toc-title { font-size: 1.4em; font-weight: 600; margin-bottom: 18px; }
__R__ .toc-page ul { list-style: none; padding-left: 0; }
__R__ .toc-page li { margin-bottom: 7px; }
__R__ .toc-page a { color: inherit; text-decoration: none; }

__R__ .math-block {
  margin: 24px 0;
  overflow-x: auto;
  position: relative;
}
__R__ .math-num {
  position: absolute;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 0.85em;
  color: var(--doc-muted, #7a7a75);
}
__R__ .katex-display { margin: 0; }

__R__ table {
  border-collapse: collapse;
  width: 100%;
  font-family: ${FONT_UI};
  font-size: 13px;
  margin: 22px 0;
}
__R__ th, __R__ td { border: 1px solid #e8e8e4; padding: 9px 12px; text-align: left; }
__R__ th { background: #f7f7f5; font-weight: 500; color: #7a7a75; }
__R__ hr { border: 0; border-top: 1px solid #e8e8e4; margin: 36px 0; }
__R__ img { max-width: 100%; height: auto; border-radius: 6px; }
__R__ img.img-align-left, __R__ img.img-align-right { max-width: 50%; }
__R__ img.img-align-left { float: left; margin: 4px 16px 8px 0; }
__R__ img.img-align-right { float: right; margin: 4px 0 8px 16px; }
__R__ img.img-align-center { display: block; margin: 8px auto; }
__R__::after { content: ""; display: table; clear: both; }
__R__ .wl { color: #8a6fc9; border-bottom: 1px dashed rgba(138, 111, 201, 0.45); }
${
  dark || options.forceDark
    ? `${options.forceDark ? "" : "@media screen and (prefers-color-scheme: dark) {"}
  html { background: #15171a; }
  __R__ { color: #dcdcd8; background: #15171a; }
  __R__ strong { color: #f0f0ec; }
  __R__ mark { background: #6b5a12; color: #f5f0d0; }
  __R__ code { background: #23262b; color: #a7b4ee; }
  __R__ pre { background: #1b1e22; border-color: #2a2e34; color: #b6babf; }
  __R__ blockquote { border-left-color: #5b6ec9; color: #9a9a95; }
  __R__ th { background: #1e2126; color: #9a9a95; }
  __R__ th, __R__ td { border-color: #2a2e34; }
  __R__ hr { border-top-color: #2a2e34; }
  __R__ h5, __R__ h6 { color: #9a9a95; }
  __R__ a { color: #a7b4ee; border-bottom-color: rgba(167, 180, 238, 0.35); }
  __R__ .wl { color: #b9a6f0; border-bottom-color: rgba(185, 166, 240, 0.4); }
${options.forceDark ? "" : "}"}
`
    : ""
}@media print {
  @page { size: ${paperSizeCss(page.paper)}; margin: ${page.marginMm}mm; }
  /* Printouts are white paper only: never carry the screen's dark preference onto paper */
  __R__ {
    max-width: none;
    padding: 0;
    font-size: 11.5pt;
    line-height: 1.75;
    color: #000;
    background: #fff;
  }
  __R__ p { margin-bottom: 0.85em; }
  __R__ h1 { font-size: 22pt; page-break-after: avoid; }
  __R__ h2 { font-size: 15pt; page-break-after: avoid; }
  __R__ h3, __R__ h4 { page-break-after: avoid; }
  __R__ pre, __R__ blockquote, __R__ table, __R__ img { page-break-inside: avoid; }
  __R__ pre { background: #f6f6f4; border-color: #dcdcd8; }
  __R__ blockquote { color: #444; border-left-color: #999; }
  __R__ a { color: #000; border-bottom: none; }
  __R__ code { background: #f0f0ee; color: #222; }
  __R__ th { background: #f4f4f2; color: #333; }
  __R__ th, __R__ td { border-color: #bbb; }
  __R__ .wl { color: #333; border-bottom: 1px dashed #aaa; }
  ${
    options.printStrips
      ? `/* Fixed elements repeat on every printed page in Chrome/WebKit. */
  __R__ { padding-top: 14mm; padding-bottom: 14mm; }
  __R__ .print-page-head, __R__ .print-page-foot {
    position: fixed;
    left: 0;
    right: 0;
    z-index: 2;
    font-size: 9pt;
    line-height: 1.4;
    color: #555;
    background: #fff;
  }
  __R__ .print-page-head { top: 0; padding-bottom: 6px; border-bottom: 1px solid #bbb; }
  __R__ .print-page-foot { bottom: 0; padding-top: 6px; border-top: 1px solid #bbb; }`
      : `  __R__ .print-page-head, __R__ .print-page-foot { font-size: 9pt; color: #555; }`
  }
}
${
  options.printDark
    ? `@media print {
  html, body { background: #15171a !important; }
  __R__ {
    color: #dcdcd8;
    background: #15171a;
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  __R__ strong, __R__ h1, __R__ h2, __R__ h3, __R__ h4, __R__ h5, __R__ h6 { color: #f0f0ec; }
  __R__ mark { background: #6b5a12; color: #f5f0d0; }
  __R__ code { background: #23262b; color: #a7b4ee; }
  __R__ pre { background: #1b1e22; border-color: #2a2e34; color: #b6babf; }
  __R__ blockquote { color: #9a9a95; border-left-color: #5b6ec9; }
  __R__ th { background: #1e2126; color: #9a9a95; }
  __R__ th, __R__ td { border-color: #2a2e34; }
  __R__ hr { border-top-color: #2a2e34; }
  __R__ a { color: #a7b4ee; border-bottom: none; }
  __R__ .frontmatter, __R__ .toc { background: #1e2126; border-color: #2a2e34; }
  __R__ .print-page-head, __R__ .print-page-foot { color: #9a9a95; border-color: #2a2e34; background: #15171a; }
  __R__ .wl { color: #b9a6f0; border-bottom-color: rgba(185, 166, 240, 0.4); }
}
`
    : ""
}${
    options.extraCss
      ? `/* User custom styles (print/export) */
${sanitizeCss(options.extraCss)}
`
      : ""
  }`.replaceAll("__R__", root);
}

/* ------------------------------ Full document ------------------------------ */

export interface HtmlDocumentOptions {
  /** Title used for <title> and the file name. */
  title: string;
  /** <html lang>; defaults to zh-CN. */
  lang?: string;
  /** Whether to include OS dark/light styles (yes for standalone files, no for the print panel). */
  dark?: boolean;
  /** Body font preset; defaults to the system stack when omitted. */
  fontFamily?: FontFamilyId;
  /** User custom CSS, sanitized and inlined at the end of the document. */
  extraCss?: string;
  /** Root for relative image paths, for static-blog scenarios. */
  imageBase?: string;
  /** Number block formulas (1), (2) … in document order. */
  numberMath?: boolean;
  /** KaTeX presentation switches shared with the editor (displaylines / physics). */
  mathOptions?: MathRenderOptions;
  /** Local-only column widths by table order. */
  tableWidths?: ReadonlyArray<readonly number[]>;
  /** Emit semantic HTML without the inlined stylesheet. */
  unstyled?: boolean;
  /** Keep the dark palette when the exported file is printed. */
  printDark?: boolean;
  /** Page size, margins and header/footer print setup. */
  page?: ExportPageOptions;
  /** Force the dark screen palette (PNG export with dark background). */
  forceDark?: boolean;
}

/**
 * Generate a standalone HTML file you can send directly to someone: no external links, no scripts, no remote fonts.
 */
export function renderHtmlDocument(ir: DocumentIR, options: HtmlDocumentOptions): string {
  const title = htmlText(options.title || "Untitled");
  const lang = htmlText(options.lang || "zh-CN");
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Vellink">
<title>${title}</title>
${
  options.unstyled
    ? ""
    : `<style>
${docCss("body", {
  dark: options.dark !== false,
  fontFamily: options.fontFamily,
  printDark: options.printDark,
  page: options.page,
  forceDark: options.forceDark,
})}
${
  options.extraCss
    ? `
/* User custom styles */
${sanitizeCss(options.extraCss)}`
    : ""
}
</style>`
}
</head>
<body>
${renderBody(ir, options.imageBase, {
  numberMath: options.numberMath,
  mathOptions: options.mathOptions,
  tableWidths: options.tableWidths,
})}
</body>
</html>
`;
}
