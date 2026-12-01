/**
 * LaTeX → ODF Math for ODT export.
 *
 * Good news: an ODF formula is a MathML document. The namespace and element names are the
 * W3C ones, so the MathML KaTeX already produces can be re-emitted with a `math:` prefix
 * instead of being converted a second time. That keeps ODT and DOCX on the same source of
 * truth (LaTeX), the same intermediate (MathML) and therefore the same rendering decisions.
 *
 * Two differences from plain MathML:
 * - the root must be `math:math`, and every element carries the prefix;
 * - ODF ignores most presentation attributes, and unknown ones can fail strict validators,
 *   so only `math:width` (mspace) survives.
 *
 * The result is written to `Object N/content.xml`; the body references it through
 * `<draw:object>` (see odt.ts).
 */

import katex from "katex";
import { childElements, localName, parseXml, type XmlElement } from "./xml-parse";

const MATHML_NS = "http://www.w3.org/1998/Math/MathML";

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Elements ODF knows about; anything else is unwrapped into its children. */
const KNOWN = new Set([
  "mi",
  "mn",
  "mo",
  "mtext",
  "mspace",
  "mrow",
  "mfrac",
  "msqrt",
  "mroot",
  "mstyle",
  "merror",
  "mtable",
  "mtr",
  "mtd",
  "msub",
  "msup",
  "msubsup",
  "munder",
  "mover",
  "munderover",
  "mfenced",
  "menclose",
  "mphantom",
  "mpadded",
  "maction",
]);

function attributes(node: XmlElement): string {
  if (localName(node.name) === "mspace") {
    const width = node.attrs.width;
    if (width) return ` math:width="${esc(width)}"`;
  }
  return "";
}

function convertChildren(node: XmlElement): string {
  // Text nodes matter: <math:mi>x</math:mi> carries the character, not an element
  return node.children
    .map((child) => (typeof child === "string" ? esc(child) : toNode(child)))
    .join("");
}

function toNode(node: XmlElement): string {
  const name = localName(node.name);
  // The TeX annotation and the semantics wrapper add nothing to the rendering
  if (name === "annotation" || name === "annotation-xml") return "";
  if (name === "semantics") {
    const presentation = childElements(node).filter(
      (child) =>
        localName(child.name) !== "annotation" && localName(child.name) !== "annotation-xml",
    );
    return presentation.map(toNode).join("");
  }
  if (name === "math" || name === "mrow") {
    return `<math:mrow>${convertChildren(node)}</math:mrow>`;
  }
  if (!KNOWN.has(name)) return convertChildren(node);
  return `<math:${name}${attributes(node)}>${convertChildren(node)}</math:${name}>`;
}

/** MathML (KaTeX output) → a complete `<math:math>` document for `Object N/content.xml`. */
export function mathmlToOdfMath(mathml: string): string {
  const root = parseXml(mathml);
  const math = root ? findMath(root) : null;
  if (!math) return "";
  const body = childElements(math)
    .filter(
      (child) =>
        localName(child.name) !== "annotation" && localName(child.name) !== "annotation-xml",
    )
    .map(toNode)
    .join("");
  if (!body) return "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<math:math xmlns:math="${MATHML_NS}"><math:semantics>${body}</math:semantics></math:math>`;
}

function findMath(node: XmlElement): XmlElement | null {
  if (localName(node.name) === "math") return node;
  for (const child of childElements(node)) {
    const found = findMath(child);
    if (found) return found;
  }
  return null;
}

/** LaTeX → an ODF formula document, or "" when the formula cannot be rendered. */
export function latexToOdfMath(value: string): string {
  const source = value.trim();
  if (!source) return "";
  let markup: string;
  try {
    markup = katex.renderToString(source, {
      throwOnError: false,
      output: "mathml",
      displayMode: false,
      strict: "ignore",
    });
  } catch {
    return "";
  }
  return mathmlToOdfMath(markup);
}
