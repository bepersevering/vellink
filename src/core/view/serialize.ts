/**
 * PM → Markdown reverse serialization.
 *
 * Design principles:
 * 1. Full serialization: on every WYSIWYG change, re-serialize the entire PM doc into
 *    canonical markdown. O(n), but fast enough for typical documents; incremental step
 *    reverse-updates can wait until a performance profile shows they're needed.
 * 2. Semantic round-trip: markdown has many spellings, so we only guarantee the IR is
 *    semantically equivalent after re-parsing, not byte-for-byte identical.
 * 3. Serialization also produces fresh anchors (PM pos ↔ new source offsets), so cursor
 *    mapping is restored immediately after serialization.
 *
 * Source of pos: rather than compute PM positions by hand, collect the real positions of
 * text nodes with doc.descendants. These are ProseMirror's authoritative coordinates and
 * avoid offset errors caused by nested / leaf / empty nodes.
 */

import type { Mark, Node as PMNode } from "prosemirror-model";
import { M } from "./schema";

/** Anchor mapping a PM text node ↔ its new markdown offset after serialization. */
export interface SerializeAnchor {
  pmFrom: number;
  sourceFrom: number;
  length: number;
}

export interface SerializeResult {
  markdown: string;
  anchors: readonly SerializeAnchor[];
}

/** Output buffer: tracks the current markdown offset and line-start state, and records anchors. */
class Writer {
  private parts: string[] = [];
  private pos = 0;
  private atLineStart = true;
  readonly anchors: SerializeAnchor[] = [];
  /** Map used by emitText to look up the real pos of a PM text node. */
  private posOf: (node: PMNode) => number;
  /** Continuation prefix inserted after every newline within text (multi-line blockquotes need > on each line). */
  private linePrefix = "";
  /** A prefix ending in a space was just emitted; the next emit swallows one leading space (avoid ">  text"). */
  private swallowSpace = false;
  /** Derived child writers share the same posOf (an anchor's pmFrom must point to a real PM coordinate). */
  private constructor(posOf: (node: PMNode) => number) {
    this.posOf = posOf;
  }

  static create(posOf: (node: PMNode) => number): Writer {
    return new Writer(posOf);
  }

  /** Derive an independent writer sharing the same posOf, used for inline output in table cells. */
  child(): Writer {
    return new Writer(this.posOf);
  }

  get offset() {
    return this.pos;
  }
  get lineStart() {
    return this.atLineStart;
  }

  setLinePrefix(p: string): void {
    this.linePrefix = p;
  }

  /** Internal physical write, bypassing prefix logic (prefixes are injected uniformly by emit). */
  private raw(s: string): void {
    if (!s) return;
    this.parts.push(s);
    this.pos += s.length;
  }

  emit(s: string): void {
    if (!s) return;
    // When the prefix already ends in a space, swallow the text's first leading space to avoid ">  text" double spacing
    if (this.swallowSpace) {
      this.swallowSpace = false;
      if (s[0] === " ") s = s.slice(1);
      if (!s) return;
    }
    // Insert the continuation prefix after newlines; don't insert after a trailing newline
    // (the next emit will trigger it)
    if (this.linePrefix && this.linePrefix.endsWith(" ")) {
      let out = "";
      for (let i = 0; i < s.length; i++) {
        out += s[i];
        if (s[i] === "\n" && i < s.length - 1) {
          out += this.linePrefix;
          // Swallow the continuation text's leading space
          if (s[i + 1] === " ") i++;
          else this.swallowSpace = false;
        }
      }
      s = out;
    } else if (this.linePrefix) {
      let out = "";
      for (let i = 0; i < s.length; i++) {
        out += s[i];
        if (s[i] === "\n" && i < s.length - 1) out += this.linePrefix;
      }
      s = out;
    }
    this.raw(s);
    this.atLineStart = s.endsWith("\n");
  }

  /** Add the prefix at line start. */
  prefix(p: string): void {
    if (this.atLineStart && p) {
      this.raw(p);
      this.swallowSpace = p.endsWith(" ");
    }
  }

  /** Emit a PM text node's content (possibly escaped) and record an anchor. */
  emitText(node: PMNode, output: string): void {
    const pmFrom = this.posOf(node);
    const sourceFrom = this.pos;
    this.emit(output);
    // Use the actually written length (including injected continuation prefixes) so the
    // anchor covers the real output range. Escaped regions / prefix characters cause slight
    // PM-side interpolation drift, an acceptable degradation (see docs).
    this.anchors.push({ pmFrom, sourceFrom, length: this.pos - sourceFrom });
  }

  toString(): string {
    return this.parts.join("");
  }
}

/**
 * Inline escaping: escape only characters that would actually break the structure.
 *
 * Backslashes, backticks and asterisks are always escaped (a lone `*` can still open
 * emphasis between words, e.g. `2*3*4`). Underscores are escaped only outside words:
 * CommonMark forbids intraword `_` emphasis, so `snake_case` can stay readable instead of
 * turning every save into `snake\_case`.
 */
function escapeInline(text: string): string {
  return text.replace(
    /([\\`*])|_/g,
    (_marker, always: string | undefined, offset: number, whole: string) => {
      if (always) return `\\${always}`;
      const before = whole[offset - 1] ?? "";
      const after = whole[offset + 1] ?? "";
      const intraword = /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after);
      return intraword ? "_" : "\\_";
    },
  );
}

/** Code fence: if the content contains a longer backtick run, lengthen the fence to avoid premature closing. */
function fenceFor(value: string): string {
  const runs = value.match(/`{3,}/g);
  const longest = runs ? Math.max(...runs.map((r) => r.length)) : 0;
  return "`".repeat(Math.max(3, longest + 1));
}

/** Whether a set of marks contains a given type. */
const hasMark = (marks: readonly Mark[], type: Mark["type"]) => marks.some((m) => m.type === type);

/** Inline content → markdown. Group consecutive identical marks to avoid wrapping every text fragment separately. */
function inlineToMarkdown(parent: PMNode, w: Writer, inTableCell = false): void {
  interface Span {
    nodes: PMNode[];
    marks: readonly Mark[];
    key: string;
  }
  const spans: Span[] = [];

  parent.forEach((node) => {
    const key =
      node.type.name +
      "|" +
      node.marks.map((m) => `${m.type.name}:${JSON.stringify(m.attrs)}`).join(",");
    const last = spans[spans.length - 1];
    if (last && last.key === key) last.nodes.push(node);
    else spans.push({ nodes: [node], marks: node.marks, key });
  });

  for (const span of spans) {
    const strong = hasMark(span.marks, M.strong);
    const em = hasMark(span.marks, M.em);
    const code = hasMark(span.marks, M.code);
    const sub = hasMark(span.marks, M.subscript);
    const sup = hasMark(span.marks, M.superscript);
    const highlight = hasMark(span.marks, M.highlight);
    const strike = hasMark(span.marks, M.strikethrough);
    const underline = hasMark(span.marks, M.underline);
    const link = span.marks.find((m) => m.type === M.link);
    const wiki = span.marks.find((m) => m.type === M.wikiLink);

    if (wiki) w.emit(wiki.attrs.embed ? "![[" : "[[");
    else if (link) w.emit("[");
    if (strong) w.emit("**");
    if (em) w.emit("*");
    if (sub) w.emit("~");
    if (sup) w.emit("^");
    if (highlight) w.emit("==");
    if (strike) w.emit("~~");
    if (underline) w.emit("++");
    if (code) w.emit("`");

    for (const node of span.nodes) {
      if (node.type.name === "hardBreak") {
        // GFM rows cannot contain a literal newline; <br> is the only lossless representation.
        w.emit(inTableCell ? "<br>" : "  \n");
      } else if (node.type.name === "footnoteRef") {
        w.emit(`[^${String(node.attrs.label ?? "")}]`);
      } else if (node.type.name === "inlineMath") {
        // Same as images: an atom has no textContent, so reconstruct `$...$` from attrs
        w.emit(`$${String(node.attrs.value ?? "")}$`);
      } else if (node.type.name === "htmlInline") {
        w.emit(String(node.attrs.raw ?? ""));
      } else if (node.type.name === "image") {
        // An atom has no textContent, so reconstruct from attrs or any edit will swallow the image
        const src = String(node.attrs.src ?? "");
        const alt = String(node.attrs.alt ?? "").replace(/[\[\]\\]/g, "\\$&");
        const title = node.attrs.title ? ` "${String(node.attrs.title).replace(/"/g, '\\"')}"` : "";
        const size = node.attrs.width
          ? ` =${String(node.attrs.width)}x${String(node.attrs.height ?? "")}`
          : "";
        const align = node.attrs.align ? ` #${String(node.attrs.align)}` : "";
        w.emit(`![${alt}](${src}${size}${align}${title})`);
      } else if (node.isText) {
        w.emitText(node, code ? (node.text ?? "") : escapeInline(node.text ?? ""));
      } else {
        // Inline containers shouldn't exist in theory (strong/em are marks); fall back so no text is lost
        w.emit(escapeInline(node.textContent));
      }
    }

    if (code) w.emit("`");
    if (underline) w.emit("++");
    if (strike) w.emit("~~");
    if (highlight) w.emit("==");
    if (sup) w.emit("^");
    if (sub) w.emit("~");
    if (em) w.emit("*");
    if (strong) w.emit("**");
    if (wiki) w.emit("]]");
    else if (link) {
      const href = String(link.attrs.href ?? "");
      const title = link.attrs.title ? ` "${String(link.attrs.title).replace(/"/g, '\\"')}"` : "";
      w.emit(`](${href}${title})`);
    }
  }
}

/** A sequence of blocks → markdown, with a blank line between blocks. */
function blocksToMarkdown(blocks: readonly PMNode[], w: Writer, prefix: string): void {
  blocks.forEach((block, i) => {
    if (i > 0) w.emit(prefix.trimEnd() + "\n");
    blockToMarkdown(block, w, prefix);
  });
}

/** Single block → markdown. */
function blockToMarkdown(node: PMNode, w: Writer, prefix: string): void {
  switch (node.type.name) {
    case "paragraph":
      w.prefix(prefix);
      if (node.content.size > 0) {
        inlineToMarkdown(node, w);
        w.emit("\n");
      } else {
        // Empty paragraph: keep only the prefix line to avoid block collapse
        if (prefix) w.emit("\n");
      }
      break;

    case "heading":
      w.prefix(prefix);
      w.emit("#".repeat(Number(node.attrs.level) || 1) + " ");
      inlineToMarkdown(node, w);
      w.emit("\n");
      break;

    case "extensionBlock": {
      w.prefix(prefix);
      w.emit("```");
      w.emit(String(node.attrs.lang ?? ""));
      w.emit("\n");
      w.emit(String(node.attrs.code ?? ""));
      w.emit("\n```\n");
      break;
    }
    case "codeBlock": {
      w.prefix(prefix);
      const value = node.textContent;
      const fence = fenceFor(value);
      const lang = node.attrs.lang ? String(node.attrs.lang) : "";
      w.emit(`${fence}${lang}\n`);
      // The whole code block body is one anchor, located via its first text node's PM pos
      const textNode = node.firstChild;
      if (textNode && textNode.isText) w.emitText(textNode, value);
      else w.emit(value);
      if (value && !value.endsWith("\n")) w.emit("\n");
      w.emit(`${fence}\n`);
      break;
    }

    case "horizontalRule":
      w.prefix(prefix);
      w.emit("---\n");
      break;

    case "mathBlock":
      w.prefix(prefix);
      w.emit(`$$${String(node.attrs.value ?? "")}$$\n`);
      break;
    case "htmlBlock":
      w.prefix(prefix);
      w.emit(`${String(node.attrs.raw ?? "")}\n`);
      break;
    case "frontmatter": {
      w.prefix(prefix);
      const yaml = String(node.attrs.value ?? "");
      w.emit(`---\n${yaml}${yaml.endsWith("\n") ? "" : "\n"}---\n`);
      break;
    }
    case "toc":
      w.prefix(prefix);
      w.emit("[TOC]\n");
      break;
    case "footnoteDef":
      w.prefix(prefix);
      w.emit(`[^${String(node.attrs.label ?? "")}]: ${String(node.attrs.text ?? "")}\n`);
      break;

    case "blockquote": {
      const quotePrefix = prefix + "> ";
      w.setLinePrefix(quotePrefix);
      const children: PMNode[] = [];
      node.forEach((c) => children.push(c));
      blocksToMarkdown(children, w, quotePrefix);
      w.setLinePrefix("");
      break;
    }

    case "bulletList":
    case "orderedList": {
      const ordered = node.type.name === "orderedList";
      const start = ordered ? Number(node.attrs.start) || 1 : 1;
      let idx = 0;
      node.forEach((item) => {
        const marker = ordered ? `${start + idx}. ` : "- ";
        const checked = item.attrs.checked;
        const task = checked === null || checked === undefined ? "" : checked ? "[x] " : "[ ] ";
        const firstPrefix = prefix + marker + task;
        const restPrefix = prefix + " ".repeat(marker.length + task.length);

        const blocks: PMNode[] = [];
        item.forEach((c) => blocks.push(c));
        blocks.forEach((block, i) => {
          if (i > 0) w.emit(restPrefix.trimEnd() + "\n");
          blockToMarkdown(block, w, i === 0 ? firstPrefix : restPrefix);
        });
        idx++;
      });
      break;
    }

    case "listItem": {
      const blocks: PMNode[] = [];
      node.forEach((c) => blocks.push(c));
      blocksToMarkdown(blocks, w, prefix);
      break;
    }

    case "table": {
      const align = (node.attrs.align ?? []) as Array<"left" | "center" | "right" | null>;
      const rows: PMNode[] = [];
      node.forEach((row) => rows.push(row));
      if (!rows.length) break;

      /**
       * Emit one table row: render each cell once, get its text and anchors, then shift
       * the anchors by the actual write position. Anchors include the offsets of the
       * "| " and " | " delimiters, so cursor mapping is precise.
       */
      const emitTableRow = (row: PMNode): string[] => {
        const texts: string[] = [];
        w.prefix(prefix);
        w.emit("| ");
        let idx = 0;
        row.forEach((cell) => {
          const tmp = w.child();
          inlineToMarkdown(cell, tmp, true);
          const base = w.offset;
          for (const a of tmp.anchors) w.anchors.push({ ...a, sourceFrom: base + a.sourceFrom });
          const text = tmp.toString();
          texts.push(text);
          w.emit(text);
          if (idx < row.childCount - 1) w.emit(" | ");
          idx++;
        });
        w.emit(" |\n");
        return texts;
      };

      const header = emitTableRow(rows[0]);

      // Alignment delimiter row
      w.prefix(prefix);
      const delim = header.map((_, i) => {
        const a = align[i];
        if (a === "left") return ":---";
        if (a === "center") return ":---:";
        if (a === "right") return "---:";
        return "---";
      });
      w.emit("| " + delim.join(" | ") + " |\n");

      rows.slice(1).forEach(emitTableRow);
      break;
    }

    default:
      w.prefix(prefix);
      w.emit(escapeInline(node.textContent) + "\n");
  }
}

/**
 * Serialize one top-level block in isolation.
 *
 * Positions are collected relative to the block, and the anchors are therefore relative too —
 * the caller shifts them into document coordinates. Every top-level block serializes with an
 * empty prefix (blockquote/list prefixes only exist *inside* a block), which is what makes
 * per-block caching possible: the block's bytes depend on nothing but the block.
 */
function serializeBlockEntry(block: PMNode): { markdown: string; anchors: SerializeAnchor[] } {
  const posOfRel = new Map<PMNode, number>();
  block.descendants((node, pos) => {
    if (node.isText) posOfRel.set(node, pos);
  });
  const w = Writer.create((node) => posOfRel.get(node) ?? 0);
  blockToMarkdown(block, w, "");
  return { markdown: w.toString(), anchors: w.anchors };
}

/**
 * Incremental reverse serialization: per-block cache, assembled per keystroke.
 *
 * The piece-table insight, applied at block granularity: on every WYSIWYG change, ProseMirror
 * rebuilds only the edited path of the document — every untouched top-level block is the *same
 * object* it was before (structural sharing). So a `WeakMap` keyed on the node object is a
 * correct cache with no invalidation logic: an edit re-serializes exactly the blocks whose
 * objects are new, and everything else is re-used verbatim. Like the parser's block reuse
 * (R1), correctness rests on identity, not on comparing content.
 *
 * Assembly re-derives the two coordinate systems per block:
 * - **source offsets**: unchanged blocks keep their bytes, but their absolute offsets shift when
 *   an earlier block changes length, so each block's relative anchors are shifted by the
 *   running source position;
 * - **PM offsets**: same story — an earlier block that grew shifts every later block's PM
 *   positions, so anchors are shifted by the running `nodeSize` sum.
 *
 * Rebuilding the shifted anchor array is O(total anchors) per keystroke, which is the honest
 * cost of an absolute-coordinate API — microseconds against the milliseconds the cache saves.
 * The full path (`serializePM`) is kept unchanged as the reference implementation: the equality
 * tests compare the two byte-for-byte, markdown *and* anchors.
 *
 * Like the parser side, deliberately not persisted, not shared across documents: a cache is
 * per-ViewBridge state.
 */
export class SerializeCache {
  private blocks = new WeakMap<PMNode, { markdown: string; anchors: SerializeAnchor[] }>();
  /** Blocks built vs reused by the most recent `serialize` — what the bench asserts on. */
  built = 0;
  reused = 0;

  serialize(doc: PMNode): SerializeResult {
    const parts: string[] = [];
    const anchors: SerializeAnchor[] = [];
    let sourcePos = 0;
    let pmPos = 0;
    let first = true;
    this.built = 0;
    this.reused = 0;

    doc.forEach((block) => {
      // One blank line between blocks, exactly what the full writer emits as its separator
      if (!first) {
        parts.push("\n");
        sourcePos += 1;
      }
      first = false;

      let entry = this.blocks.get(block);
      if (entry) {
        this.reused += 1;
      } else {
        entry = serializeBlockEntry(block);
        this.blocks.set(block, entry);
        this.built += 1;
      }
      parts.push(entry.markdown);
      // pmPos is the block's own start (its open token). `block.descendants` positions are
      // relative to the block's *content* start — one past the open token — hence the +1.
      for (const a of entry.anchors)
        anchors.push({
          pmFrom: pmPos + 1 + a.pmFrom,
          sourceFrom: sourcePos + a.sourceFrom,
          length: a.length,
        });
      sourcePos += entry.markdown.length;
      pmPos += block.nodeSize;
    });

    let markdown = parts.join("");
    if (markdown && !markdown.endsWith("\n")) markdown += "\n";
    return { markdown, anchors };
  }
}

/**
 * Serialize a ProseMirror document to canonical markdown and produce fresh anchors.
 */
export function serializePM(doc: PMNode): SerializeResult {
  // Collect the real PM positions of all text nodes in one pass (authoritative coordinates)
  const posMap = new Map<PMNode, number>();
  doc.descendants((node, pos) => {
    if (node.isText) posMap.set(node, pos);
  });
  const w = Writer.create((node) => posMap.get(node) ?? 0);

  const blocks: PMNode[] = [];
  doc.forEach((block) => blocks.push(block));
  blocksToMarkdown(blocks, w, "");

  let markdown = w.toString();
  if (markdown && !markdown.endsWith("\n")) markdown += "\n";

  return { markdown, anchors: w.anchors };
}
