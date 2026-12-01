/**
 * Minimal XML reader for MathML produced by KaTeX.
 *
 * Why not DOMParser: DOCX/ODT export runs in two environments (the WebView and plain Node
 * unit tests), and neither guarantees a DOM. Pulling a full parser in as a runtime
 * dependency just to walk a tree we already know the shape of is a poor trade.
 *
 * Supported: elements, attributes, self-closing tags, text, comments, the XML declaration,
 * character/entity references, and CDATA (treated as text). Not supported — and never
 * produced by KaTeX: DTDs, processing instructions inside the body, namespace resolution.
 * Namespace prefixes are kept verbatim in `name` (e.g. "math:mi" stays "math:mi"), so
 * callers can match on whichever form their input uses.
 */

export interface XmlElement {
  /** Tag name as written, namespace prefix included. */
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}

export type XmlNode = XmlElement | string;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};

function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body.startsWith("#")) {
      const code =
        body[1] === "x" || body[1] === "X"
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[body] ?? whole;
  });
}

/** Strip the namespace prefix: "math:mi" → "mi". */
export function localName(name: string): string {
  const colon = name.indexOf(":");
  return colon === -1 ? name : name.slice(colon + 1);
}

/**
 * Parse a document (or fragment) and return its root element.
 * Returns null when the input has no element at all.
 */
export function parseXml(source: string): XmlElement | null {
  let i = 0;
  const len = source.length;

  const skipSpace = () => {
    while (i < len && /\s/.test(source[i])) i += 1;
  };

  /** Skip <?xml …?>, <!DOCTYPE …>, <!-- … --> and anything else that is not an element. */
  const skipProlog = () => {
    for (;;) {
      skipSpace();
      if (source.startsWith("<?", i)) {
        const end = source.indexOf("?>", i);
        i = end === -1 ? len : end + 2;
      } else if (source.startsWith("<!--", i)) {
        const end = source.indexOf("-->", i);
        i = end === -1 ? len : end + 3;
      } else if (source.startsWith("<!", i)) {
        // DOCTYPE, possibly with an internal subset
        const end = source.indexOf(">", i);
        i = end === -1 ? len : end + 1;
      } else {
        return;
      }
    }
  };

  const readName = (): string => {
    const start = i;
    while (i < len && /[^\s/>=]/.test(source[i])) i += 1;
    return source.slice(start, i);
  };

  const readAttrs = (): Record<string, string> => {
    const attrs: Record<string, string> = {};
    for (;;) {
      skipSpace();
      if (i >= len || source[i] === ">" || source[i] === "/") return attrs;
      const name = readName();
      if (!name) {
        i += 1;
        continue;
      }
      skipSpace();
      if (source[i] !== "=") {
        attrs[name] = "";
        continue;
      }
      i += 1; // =
      skipSpace();
      const quote = source[i];
      if (quote === '"' || quote === "'") {
        i += 1;
        const start = i;
        while (i < len && source[i] !== quote) i += 1;
        attrs[name] = decodeEntities(source.slice(start, i));
        i += 1; // closing quote
      } else {
        const start = i;
        while (i < len && !/[\s>]/.test(source[i])) i += 1;
        attrs[name] = decodeEntities(source.slice(start, i));
      }
    }
  };

  const parseElement = (): XmlElement | null => {
    if (source[i] !== "<") return null;
    i += 1;
    const name = readName();
    if (!name) return null;
    const attrs = readAttrs();
    if (source.startsWith("/>", i)) {
      i += 2;
      return { name, attrs, children: [] };
    }
    if (source[i] !== ">") return null;
    i += 1;

    const children: XmlNode[] = [];
    for (;;) {
      if (i >= len) break;
      if (source.startsWith("</", i)) {
        const end = source.indexOf(">", i);
        i = end === -1 ? len : end + 1;
        break;
      }
      if (source.startsWith("<!--", i)) {
        const end = source.indexOf("-->", i);
        i = end === -1 ? len : end + 3;
        continue;
      }
      if (source.startsWith("<![CDATA[", i)) {
        const start = i + 9;
        const end = source.indexOf("]]>", start);
        children.push(source.slice(start, end === -1 ? len : end));
        i = end === -1 ? len : end + 3;
        continue;
      }
      if (source[i] === "<") {
        const child = parseElement();
        if (!child) break;
        children.push(child);
        continue;
      }
      const start = i;
      while (i < len && source[i] !== "<") i += 1;
      const text = decodeEntities(source.slice(start, i));
      if (text) children.push(text);
    }
    return { name, attrs, children };
  };

  skipProlog();
  if (i >= len || source[i] !== "<") return null;
  return parseElement();
}

/** Direct child elements (skipping text nodes). */
export function childElements(node: XmlElement): XmlElement[] {
  return node.children.filter((child): child is XmlElement => typeof child !== "string");
}

/** First direct child element with this local name. */
export function findChild(node: XmlElement, name: string): XmlElement | null {
  for (const child of node.children) {
    if (typeof child !== "string" && localName(child.name) === name) return child;
  }
  return null;
}

/** Concatenated text of every descendant (used for `<m:t>`, `<mi>`, `<mo>` leaves). */
export function textOf(node: XmlElement): string {
  let out = "";
  for (const child of node.children) {
    out += typeof child === "string" ? child : textOf(child);
  }
  return out;
}
