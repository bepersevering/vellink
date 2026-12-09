/**
 * LaTeX / MediaWiki 导出（纯函数）。
 *
 * 两种都是文本格式，直接从 IR 映射，不经过 HTML。目标是「导出的源码能
 * 继续编辑/编译」，不是像素级还原：不认识的节点降级为文本而不是丢掉。
 */

import type { BlockNode, DocumentIR, InlineNode } from "../ir/types";
import { isHardBreakText } from "./line-break";

/** Footnote bodies collected from `footnoteDef` blocks, keyed by label. */
interface TextFootnoteCtx {
  defs: Map<string, string>;
}

type InlineCtx = TextFootnoteCtx;

/** Collect `[^label]: body` definitions wherever they sit in the IR tree. */
function collectFootnotes(nodes: readonly BlockNode[], into: Map<string, string>): void {
  for (const node of nodes) {
    if (node.type === "footnoteDef") into.set(node.label, node.text);
    if ("children" in node && Array.isArray(node.children))
      collectFootnotes(node.children as readonly BlockNode[], into);
  }
}

/* ------------------------------ LaTeX ------------------------------ */

function texEscape(text: string): string {
  return text
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

function texInline(nodes: readonly InlineNode[], ctx: InlineCtx): string {
  let out = "";
  for (const n of nodes) {
    switch (n.type) {
      case "text":
        out += isHardBreakText(n.value) ? "\\\\" : texEscape(n.value);
        break;
      case "lineBreak":
        out += "\\\\";
        break;
      case "strong":
        out += `\\textbf{${texInline(n.children, ctx)}}`;
        break;
      case "emphasis":
        out += `\\emph{${texInline(n.children, ctx)}}`;
        break;
      case "strikethrough":
        out += `\\sout{${texInline(n.children, ctx)}}`;
        break;
      case "inlineCode":
        out += `\\texttt{${texEscape(n.value)}}`;
        break;
      case "subscript":
        out += `\\textsubscript{${texEscape(n.value)}}`;
        break;
      case "superscript":
        out += `\\textsuperscript{${texEscape(n.value)}}`;
        break;
      case "highlight":
        out += `\\hl{${texEscape(n.value)}}`;
        break;
      case "underline":
        out += `\\underline{${texEscape(n.value)}}`;
        break;
      case "link":
        out += `\\href{${n.url.replace(/ /g, "%20")}}{${texInline(n.children, ctx)}}`;
        break;
      case "wikiLink":
        out += texEscape(n.embed ? `![[${n.target}]]` : n.target);
        break;
      case "image": {
        const body = `\\includegraphics{${n.url}}`;
        if (n.align === "center") out += `\\begin{center}${body}\\end{center}`;
        else if (n.align === "left") out += `\\begin{flushleft}${body}\\end{flushleft}`;
        else if (n.align === "right") out += `\\begin{flushright}${body}\\end{flushright}`;
        else out += body;
        break;
      }
      case "inlineMath":
        out += `$${n.value}$`;
        break;
      case "footnoteRef": {
        const body = ctx.defs.get(n.label);
        out +=
          body === undefined
            ? `\\footnote{[${texEscape(n.label)}: definition not found]}`
            : `\\footnote{${texEscape(body)}}`;
        break;
      }
    }
  }
  return out;
}

function texBlocks(nodes: readonly BlockNode[], ctx: InlineCtx): string {
  let out = "";
  for (const node of nodes) {
    switch (node.type) {
      case "heading": {
        const env = [
          "chapter",
          "section",
          "subsection",
          "subsubsection",
          "paragraph",
          "subparagraph",
        ][Math.min(5, Math.max(0, node.depth - 1))];
        out += `\\${env}{${texInline(node.children, ctx)}}\n`;
        break;
      }
      case "paragraph":
        out += `${texInline(node.children, ctx)}\n\n`;
        break;
      case "code":
        out += `\\begin{verbatim}\n${node.value}\n\\end{verbatim}\n\n`;
        break;
      case "mathBlock":
        out += `\\[${node.value}\\]\n\n`;
        break;
      case "blockquote":
        out += `\\begin{quote}\n${texBlocks(node.children, ctx)}\\end{quote}\n\n`;
        break;
      case "list": {
        out += `\\begin{${node.ordered ? "enumerate" : "itemize"}}\n`;
        for (const item of node.children) {
          const text = item.children
            .filter((b) => b.type === "paragraph")
            .map((b) => (b.type === "paragraph" ? texInline(b.children, ctx) : ""))
            .join("");
          const mark = item.checked === undefined ? "" : item.checked ? "[x] " : "[ ] ";
          out += `\\item ${mark}${text}\n`;
        }
        out += `\\end{${node.ordered ? "enumerate" : "itemize"}}\n\n`;
        break;
      }
      case "table": {
        const rows = node.children;
        if (!rows.length) break;
        const cols = rows[0].children.length;
        const align = (node.align ?? [])
          .map((a) => (a === "left" ? "l" : a === "right" ? "r" : a === "center" ? "c" : "l"))
          .join("");
        out += `\\begin{tabular}{${align || "l".repeat(cols)}}\n\\hline\n`;
        for (const row of rows) {
          out += `${row.children.map((c) => texInline(c.children, ctx)).join(" & ")} \\\\\n`;
        }
        out += `\\hline\n\\end{tabular}\n\n`;
        break;
      }
      case "thematicBreak":
        out += "\\hrulefill\n\n";
        break;
      case "frontmatter":
      case "toc":
      case "footnoteDef":
        break;
    }
  }
  return out;
}

/** IR → 可编译的 LaTeX 源（带中文支持的文档模板）。 */
export function renderLatex(ir: DocumentIR | readonly BlockNode[], title = "Untitled"): string {
  const nodes: readonly BlockNode[] = "children" in ir ? ir.children : ir;
  const defs = new Map<string, string>();
  collectFootnotes(nodes, defs);
  const ctx: InlineCtx = { defs };
  return `\\documentclass{article}
\\usepackage{ctex}
\\usepackage{graphicx}
\\usepackage{hyperref}
\\usepackage{xcolor}
\\usepackage[normalem]{ulem}
\\title{${texEscape(title)}}
\\begin{document}
\\maketitle
${texBlocks(nodes, ctx)}\\end{document}
`;
}

/* ------------------------------ MediaWiki ------------------------------ */

function wikiInline(nodes: readonly InlineNode[], ctx: InlineCtx): string {
  let out = "";
  for (const n of nodes) {
    switch (n.type) {
      case "text":
        out += isHardBreakText(n.value) ? "<br/>" : n.value;
        break;
      case "lineBreak":
        out += "<br/>";
        break;
      case "strong":
        out += `'''${wikiInline(n.children, ctx)}'''`;
        break;
      case "emphasis":
        out += `''${wikiInline(n.children, ctx)}''`;
        break;
      case "strikethrough":
        out += `<s>${wikiInline(n.children, ctx)}</s>`;
        break;
      case "inlineCode":
        out += `<code>${n.value}</code>`;
        break;
      case "subscript":
        out += `<sub>${n.value}</sub>`;
        break;
      case "superscript":
        out += `<sup>${n.value}</sup>`;
        break;
      case "highlight":
        out += `<span style="background:#fff2a8">${n.value}</span>`;
        break;
      case "underline":
        out += `<u>${n.value}</u>`;
        break;
      case "link":
        out += `[${n.url} ${wikiInline(n.children, ctx)}]`;
        break;
      case "wikiLink":
        out += `[[${n.embed ? "!" : ""}${n.target}]]`;
        break;
      case "image":
        out += `[[File:${n.url}|${n.align ? `${n.align}|` : ""}${n.alt}]]`;
        break;
      case "inlineMath":
        out += `<math>${n.value}</math>`;
        break;
      case "footnoteRef": {
        const body = ctx.defs.get(n.label);
        out +=
          body === undefined
            ? `<ref>[${n.label}: definition not found]</ref>`
            : `<ref>${body}</ref>`;
        break;
      }
    }
  }
  return out;
}

function wikiBlocks(nodes: readonly BlockNode[], ctx: InlineCtx): string {
  let out = "";
  for (const node of nodes) {
    switch (node.type) {
      case "heading":
        out += `${"=".repeat(Math.min(6, Math.max(1, node.depth)))} ${wikiInline(node.children, ctx)} ${"=".repeat(Math.min(6, Math.max(1, node.depth)))}\n\n`;
        break;
      case "paragraph":
        out += `${wikiInline(node.children, ctx)}\n\n`;
        break;
      case "code":
        out += `<syntaxhighlight lang="${node.lang ?? "text"}">\n${node.value}\n</syntaxhighlight>\n\n`;
        break;
      case "mathBlock":
        out += `<math display="block">${node.value}</math>\n\n`;
        break;
      case "blockquote":
        out += `<blockquote>${wikiBlocks(node.children, ctx)}</blockquote>\n\n`;
        break;
      case "list":
        for (const item of node.children) {
          const marker = node.ordered ? "#" : "*";
          const text = item.children
            .filter((b) => b.type === "paragraph")
            .map((b) => (b.type === "paragraph" ? wikiInline(b.children, ctx) : ""))
            .join("");
          out += `${marker} ${text}\n`;
        }
        out += "\n";
        break;
      case "table": {
        if (!node.children.length) break;
        out += `{| class="wikitable"\n`;
        for (const [i, row] of node.children.entries()) {
          out += i === 0 ? "|-\n! " : "|-\n| ";
          out += `${row.children.map((c) => wikiInline(c.children, ctx)).join("\n! ")}\n`;
        }
        out += "|}\n\n";
        break;
      }
      case "thematicBreak":
        out += "----\n\n";
        break;
      case "frontmatter":
      case "toc":
      case "footnoteDef":
        break;
    }
  }
  return out;
}

/** IR → MediaWiki 源码。 */
export function renderMediaWiki(ir: DocumentIR | readonly BlockNode[]): string {
  const nodes: readonly BlockNode[] = "children" in ir ? ir.children : ir;
  const defs = new Map<string, string>();
  collectFootnotes(nodes, defs);
  return wikiBlocks(nodes, { defs });
}
