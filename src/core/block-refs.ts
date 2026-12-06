/**
 * Block references and read-only embeds (G5) — pure functions over source snapshots.
 *
 * Wiki-link syntax: `[[Note]]`, `[[Note#Heading]]`, `[[Note#^block-id]]` and
 * `![[Note]]` (embed). The document part resolves by title (case-insensitive) or
 * by id; the anchor part resolves against headings from `buildOutline` or block
 * ids written as `^id` at the end of a line (Obsidian-compatible).
 *
 * Deliberately dependency-light: this module imports no links, views or React,
 * so it can be unit-tested in Node and reused by the UI and export paths. The
 * caller owns the document snapshots (workspace summaries + sources).
 */

import { buildOutline } from "./outline";

export interface RefTarget {
  /** Document title or id before the optional `#`. */
  doc: string;
  /** Anchor text without the leading `#` / `^`. */
  anchor: string | null;
  /** Whether the anchor names a block id (`^id`) or a heading. */
  kind: "heading" | "block" | null;
  /** True for `![[...]]` embeds. */
  embed: boolean;
}

export interface RefDoc {
  id: string;
  title: string;
  source: string;
}

export interface BlockAnchor {
  /** Id after `^`, case-sensitive in Markdown but matched case-insensitively here. */
  id: string;
  /** Human-readable label of the block the id belongs to (for backlink panels). */
  label: string;
  /** UTF-16 offset of the `^` marker in the source. */
  offset: number;
}

export interface ResolvedRef {
  docId: string;
  /** Source offset to jump to; 0 when the anchor is absent or unresolved. */
  offset: number;
  anchorFound: boolean;
  kind: RefTarget["kind"];
}

export type EmbedStatus = "ok" | "missing" | "cycle" | "empty";

export interface EmbedResult {
  status: EmbedStatus;
  docId: string | null;
  title: string;
  /** Read-only snapshot of the embedded block/document (never includes the `![[ ]]` line). */
  source: string;
  truncated: boolean;
}

/** Parse the inside of `[[ ]]` into a document part and an optional anchor. */
export function parseRefTarget(raw: string, embed = false): RefTarget | null {
  const text = raw.trim();
  if (!text) return null;
  const hash = text.indexOf("#");
  const doc = (hash < 0 ? text : text.slice(0, hash)).trim();
  if (!doc) return null;
  const rawAnchor = hash < 0 ? "" : text.slice(hash + 1).trim();
  if (!rawAnchor) return { doc, anchor: null, kind: null, embed };
  const block = rawAnchor.startsWith("^");
  const anchor = (block ? rawAnchor.slice(1) : rawAnchor.replace(/^#+/, "")).trim();
  if (!anchor) return { doc, anchor: null, kind: null, embed };
  return { doc, anchor, kind: block ? "block" : "heading", embed };
}

const BLOCK_ID = /(?:^|\s)\^([\p{L}\p{N}_-]+)\s*$/u;

/** Strip the leading Markdown marker of a line so a block id can show a readable label. */
function stripMarkup(line: string): string {
  return line
    .replace(/^\s{0,3}#{1,6}\s+/, "")
    .replace(/^\s*>\s?/, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/^\s*\[[ xX]\]\s*/, "")
    .replace(/^\s*\|/, "")
    .replace(/[*_`~]/g, "")
    .trim();
}

/** Find `^id` markers and the block they belong to, with exact source offsets. */
export function blockAnchors(source: string): BlockAnchor[] {
  const out: BlockAnchor[] = [];
  const pending: string[] = [];
  let offset = 0;
  for (const line of source.split("\n")) {
    const match = BLOCK_ID.exec(line);
    if (match) {
      const id = match[1];
      const caret = line.lastIndexOf(`^${id}`);
      const ownLine = line.slice(0, caret).trim() === "";
      const label = (ownLine ? pending : [line.slice(0, caret)])
        .map(stripMarkup)
        .filter(Boolean)
        .join(" ")
        .slice(0, 80);
      out.push({ id, label, offset: offset + caret });
      pending.length = 0;
    } else if (!line.trim()) {
      pending.length = 0;
    } else {
      pending.push(line);
    }
    offset += line.length + 1;
  }
  return out;
}

/** Heading comparison ignores markup and case, matching how titles are resolved. */
function headingKey(value: string): string {
  return stripMarkup(value).replace(/\s+/g, " ").toLowerCase();
}

/** Resolve a parsed target to a document and, when present, an anchor offset. */
export function resolveRef(target: RefTarget, docs: readonly RefDoc[]): ResolvedRef | null {
  const doc =
    docs.find((item) => item.id === target.doc) ??
    docs.find((item) => item.title.toLowerCase() === target.doc.toLowerCase());
  if (!doc) return null;
  if (!target.anchor) return { docId: doc.id, offset: 0, anchorFound: true, kind: null };
  if (target.kind === "block") {
    const hit = blockAnchors(doc.source).find(
      (item) => item.id.toLowerCase() === (target.anchor ?? "").toLowerCase(),
    );
    return { docId: doc.id, offset: hit?.offset ?? 0, anchorFound: Boolean(hit), kind: "block" };
  }
  const key = headingKey(target.anchor);
  const hit = buildOutline(doc.source).find((entry) => headingKey(entry.label) === key);
  return { docId: doc.id, offset: hit?.offset ?? 0, anchorFound: Boolean(hit), kind: "heading" };
}

/**
 * Read-only embed expansion. `chain` carries the documents already on the stack,
 * so `A → B → A` degrades to a cycle marker instead of recursing forever. A
 * cross-note cycle is reported even when the first hop is legal.
 */
export function expandEmbed(
  target: RefTarget,
  docs: readonly RefDoc[],
  fromId: string,
  chain: readonly string[] = [fromId],
  limit = 4000,
): EmbedResult {
  const resolved = resolveRef(target, docs);
  if (!resolved)
    return { status: "missing", docId: null, title: target.doc, source: "", truncated: false };
  const doc = docs.find((item) => item.id === resolved.docId)!;
  if (chain.includes(resolved.docId)) {
    return { status: "cycle", docId: doc.id, title: doc.title, source: "", truncated: false };
  }

  let start = resolved.offset;
  let end = doc.source.length;
  if (target.kind === "heading" && resolved.anchorFound) {
    const next = buildOutline(doc.source)
      .filter((entry) => entry.offset > start)
      .sort((a, b) => a.offset - b.offset)[0];
    if (next) end = next.offset;
  } else if (target.kind === "block" && resolved.anchorFound) {
    const gap = doc.source.indexOf("\n\n", start);
    if (gap >= 0) end = gap;
  }
  const raw = doc.source
    .slice(start, end)
    .replace(/\n\^\S+\s*$/, "")
    .trim();
  if (!raw)
    return { status: "empty", docId: doc.id, title: doc.title, source: "", truncated: false };
  const truncated = raw.length > limit;
  return {
    status: "ok",
    docId: doc.id,
    title: doc.title,
    source: truncated ? raw.slice(0, limit) : raw,
    truncated,
  };
}

/**
 * Generate a fresh block id for insertion. Uses a short timestamp + random suffix so ids are
 * unique across documents without coordination, and match the `^id` syntax (letters/digits/_-).
 * `now` / `random` are injectable for deterministic tests.
 */
export function newBlockId(now = Date.now(), random = Math.random()): string {
  const stamp = now.toString(36);
  const salt = Math.floor(random * 0xffffff)
    .toString(36)
    .padStart(5, "0");
  return `b${stamp}${salt}`;
}

/**
 * Append ` ^id` at the end of the line holding `offset` (Obsidian-style block id).
 * Returns null for a blank line or when the line already carries a block id, so the command
 * never produces a duplicate marker. `caret` sits just after the inserted id.
 */
export function insertBlockIdAt(
  source: string,
  offset: number,
  id: string,
): { source: string; caret: number } | null {
  const at = Math.max(0, Math.min(offset, source.length));
  const lineStart = source.lastIndexOf("\n", at - 1) + 1;
  const nextBreak = source.indexOf("\n", at);
  const lineEnd = nextBreak < 0 ? source.length : nextBreak;
  const line = source.slice(lineStart, lineEnd);
  if (!line.trim() || BLOCK_ID.test(line)) return null;
  const trimmedEnd = lineStart + line.replace(/\s+$/, "").length;
  const insertion = ` ^${id}`;
  const next = source.slice(0, trimmedEnd) + insertion + source.slice(lineEnd);
  return { source: next, caret: trimmedEnd + insertion.length };
}

/** Anchor badges in backlink/outgoing panels: match by id (block) or label (heading). */
export function matchesRefAnchor(
  anchor: string | null,
  query: string,
  docs: readonly RefDoc[] = [],
  targetDocId?: string,
): boolean {
  if (!anchor) return !query;
  const needle = query.replace(/^\^/, "").toLowerCase();
  if (anchor.toLowerCase() === needle) return true;
  // A human-readable heading label can be used as a query as well as the raw `^id`.
  if (!docs.length || !targetDocId) return false;
  const doc = docs.find((item) => item.id === targetDocId);
  if (!doc) return false;
  return blockAnchors(doc.source).some(
    (item) =>
      item.id.toLowerCase() === anchor.toLowerCase() &&
      headingKey(item.label) === headingKey(needle),
  );
}
