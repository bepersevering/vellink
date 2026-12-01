/**
 * LaTeX → OMML (Office Math Markup) for DOCX export.
 *
 * Route: KaTeX already turns LaTeX into MathML for the HTML export, and MathML is a much
 * more regular intermediate than LaTeX source (no macros, no spacing commands, one node
 * per concept). So the pipeline is LaTeX → KaTeX → MathML → OMML, which also means the
 * DOCX formula matches what the user saw on screen, and unsupported TeX degrades the same
 * way it does in the editor.
 *
 * Hand-writing a LaTeX parser was the alternative and it is a trap: `\frac`, `\over`,
 * `\displaystyle`, `\limits`, macro definitions… Word's own converter ships as a 100KB
 * XSLT for a reason.
 *
 * Coverage: runs, fractions, sub/superscripts, radicals, n-ary operators (∑ ∫ ∏ …),
 * under/over limits, matrices, accents, spaces, delimiters. Anything unrecognised keeps its
 * children — losing a formula is worse than losing its layout.
 */

import katex from "katex";
import { childElements, localName, parseXml, textOf, type XmlElement } from "./xml-parse";

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** N-ary operators that Word renders with limits above/below rather than as superscripts. */
const NARY = new Set(["∑", "∏", "∐", "∫", "∬", "∭", "∮", "∯", "⋃", "⋂", "⋁", "⋀", "⨁", "⨂"]);

/** A plain run: `<m:r><m:t>…</m:t></m:r>`, upright when asked. */
function run(text: string, upright: boolean): string {
  if (!text) return "";
  const rPr = upright ? `<m:rPr><m:sty m:val="p"/></m:rPr>` : "";
  return `<m:r>${rPr}<m:t xml:space="preserve">${esc(text)}</m:t></m:r>`;
}

/** MathML semantics: the presentation child, not the TeX annotation. */
function unwrapSemantics(node: XmlElement): XmlElement | null {
  const presentation = childElements(node).filter(
    (child) => localName(child.name) !== "annotation" && localName(child.name) !== "annotation-xml",
  );
  return presentation[0] ?? null;
}

function convertChildren(node: XmlElement): string {
  return childElements(node).map(convert).join("");
}

function convert(node: XmlElement): string {
  const name = localName(node.name);
  switch (name) {
    case "math":
    case "mrow":
    case "mstyle":
    case "mpadded":
    case "merror":
    case "mphantom":
    case "semantics": {
      const target = name === "semantics" ? unwrapSemantics(node) : null;
      return target ? convert(target) : convertChildren(node);
    }
    case "mi": {
      const text = textOf(node);
      // Single letters are variables (italic by default); multi-letter names like sin are upright
      return run(text, text.length > 1);
    }
    case "mn":
    case "mo":
    case "mtext":
    case "ms":
      return run(textOf(node), true);
    case "mspace":
      return run(" ", false);
    case "menclose":
      // Boxes/frames have no OMML equivalent worth faking; keep the content
      return convertChildren(node);
    case "mfrac": {
      const [num, den] = childElements(node);
      if (!num || !den) return convertChildren(node);
      return `<m:f><m:fPr/>${wrap("num", num)}${wrap("den", den)}</m:f>`;
    }
    case "msup":
    case "msub":
    case "msubsup": {
      const kids = childElements(node);
      if (kids.length < 2) return convertChildren(node);
      const base = kids[0];
      const baseText = textOf(base);
      // Word's n-ary form reads much better for ∑/∫ than a superscript ever will.
      if (NARY.has(baseText.trim()) && kids.length >= 2) {
        const sub = name === "msup" ? null : kids[1];
        const sup = name === "msup" ? kids[1] : name === "msub" ? null : kids[2];
        return nary(baseText.trim(), sub, sup);
      }
      if (name === "msup") {
        return `<m:sSup><m:sSupPr/>${wrap("e", base)}${wrap("sup", kids[1])}</m:sSup>`;
      }
      if (name === "msub") {
        return `<m:sSub><m:sSubPr/>${wrap("e", base)}${wrap("sub", kids[1])}</m:sSub>`;
      }
      return `<m:sSubSup><m:sSubSupPr/>${wrap("e", base)}${wrap("sub", kids[1])}${wrap("sup", kids[2])}</m:sSubSup>`;
    }
    case "munder":
    case "mover":
    case "munderover": {
      const kids = childElements(node);
      if (kids.length < 2) return convertChildren(node);
      const baseText = textOf(kids[0]).trim();
      if (NARY.has(baseText)) {
        const sub = name === "mover" ? null : kids[1];
        const sup = name === "munder" ? null : name === "munderover" ? kids[2] : kids[1];
        return nary(baseText, sub ?? null, sup ?? null);
      }
      // Accents (\hat, \bar …) are a mover whose over-script is one combining mark
      if (name === "mover" && kids.length === 2) {
        const accent = textOf(kids[1]).trim();
        if (ACCENTS[accent]) {
          return `<m:acc><m:accPr><m:chr m:val="${esc(ACCENTS[accent])}"/></m:accPr>${wrap("e", kids[0])}</m:acc>`;
        }
      }
      let body = wrap("e", kids[0]);
      if (name !== "mover") body = `<m:limLow><m:limLowPr/>${body}${wrap("lim", kids[1])}</m:limLow>`;
      if (name !== "munder") {
        const upper = name === "mover" ? kids[1] : kids[2];
        body = upper
          ? `<m:limUpp><m:limUppPr/>${body}${wrap("lim", upper)}</m:limUpp>`
          : body;
      }
      return body;
    }
    case "msqrt":
      return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${convertChildren(node)}</m:e></m:rad>`;
    case "mroot": {
      const [radicand, index] = childElements(node);
      if (!radicand || !index) return convertChildren(node);
      return `<m:rad><m:radPr/>${wrap("deg", index)}${wrap("e", radicand)}</m:rad>`;
    }
    case "mtable":
      return `<m:m>${childElements(node)
        .filter((child) => localName(child.name) === "mtr")
        .map((row) => `<m:mr>${convertChildren(row)}</m:mr>`)
        .join("")}</m:m>`;
    case "mtr":
      return `<m:mr>${convertChildren(node)}</m:mr>`;
    case "mtd":
      return `<m:e>${convertChildren(node)}</m:e>`;
    case "mfenced": {
      const open = node.attrs.open ?? "(";
      const close = node.attrs.close ?? ")";
      return `${run(open, true)}${convertChildren(node)}${run(close, true)}`;
    }
    case "annotation":
    case "annotation-xml":
      return "";
    default:
      return convertChildren(node);
  }
}

/** `<m:num>`-style wrapper that converts the wrapped element. */
function wrap(tag: string, node: XmlElement): string {
  return `<m:${tag}>${convert(node)}</m:${tag}>`;
}

function nary(chr: string, sub: XmlElement | null, sup: XmlElement | null): string {
  const pr = `<m:naryPr><m:chr m:val="${esc(chr)}"/><m:limLoc m:val="undOvr"/>${
    sub ? "" : `<m:subHide m:val="1"/>`
  }${sup ? "" : `<m:supHide m:val="1"/>`}</m:naryPr>`;
  return `<m:nary>${pr}${sub ? wrap("sub", sub) : "<m:sub/>"}${sup ? wrap("sup", sup) : "<m:sup/>"}<m:e/></m:nary>`;
}

/** Combining marks KaTeX emits for \hat, \bar, \vec … mapped to their OMML accent characters. */
const ACCENTS: Record<string, string> = {
  "\u0302": "\u0302", // hat
  "\u0303": "\u0303", // tilde
  "\u0304": "\u0305", // bar → overline
  "\u0307": "\u0307", // dot
  "\u20d7": "\u20d7", // vector arrow
  "^": "\u0302",
  "~": "\u0303",
  "¯": "\u0305",
};

/**
 * LaTeX → an `<m:oMath>` fragment.
 *
 * Returns "" when there is nothing to render; a failure inside KaTeX falls back to the raw
 * source as text so one bad formula can never abort a whole document export.
 */
export function latexToOmml(value: string): string {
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
    return `<m:oMath>${run(source, true)}</m:oMath>`;
  }
  return mathmlToOmml(markup, source);
}

/** MathML (as produced by KaTeX) → `<m:oMath>`. `fallback` is used when parsing fails. */
export function mathmlToOmml(mathml: string, fallback = ""): string {
  const root = parseXml(mathml);
  if (!root) return fallback ? `<m:oMath>${run(fallback, true)}</m:oMath>` : "";
  const math = localName(root.name) === "math" ? root : findMath(root);
  if (!math) return fallback ? `<m:oMath>${run(fallback, true)}</m:oMath>` : "";
  const body = convert(math);
  return body ? `<m:oMath>${body}</m:oMath>` : "";
}

/** KaTeX wraps MathML in a `<span class="katex">`; find the `<math>` inside. */
function findMath(node: XmlElement): XmlElement | null {
  if (localName(node.name) === "math") return node;
  for (const child of childElements(node)) {
    const found = findMath(child);
    if (found) return found;
  }
  return null;
}

/** True when the fragment contains at least one run (i.e. something Word will show). */
export function hasMathContent(omml: string): boolean {
  return omml.includes("<m:t");
}
