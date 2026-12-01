/**
 * Tags: frontmatter `tags:` plus inline `#tag` / `#parent/child` in the body.
 *
 * Parsing is line-based on purpose: the body scan must skip code fences, inline code and
 * the frontmatter block, which is far cheaper to do on source text than on the IR (and it
 * keeps working for documents whose IR the caller does not have).
 *
 * Tag chars are letters (CJK included), digits, `_`, `-` and `/` for hierarchy. A `#` only
 * starts a tag at the beginning of a line or after whitespace/opening punctuation, so URLs
 * (`…/x#frag`) and `##` headings never produce tags.
 */

import { readProperties } from "./frontmatter";

/** Tags that should never be treated as content structure. */
const IGNORED = new Set(["#"]);

const TAG_CHAR = "[\\p{L}\\p{N}_\\-/]";
const TAG_PATTERN = new RegExp(`(^|[\\s(（\\[【"'“”‘’，。、；：！？>|])#(${TAG_CHAR}+)`, "gu");
const INLINE_CODE = /`+[^`]*`+/g;

/** Normalize a raw tag: strip leading `#`, trailing slashes and collapse duplicates. */
export function normalizeTag(raw: string): string {
  const trimmed = raw.trim().replace(/^#+/, "").replace(/\/+$/, "");
  return trimmed.replace(/\/{2,}/g, "/");
}

/** Tags declared in frontmatter (`tags: [a, b]` or a block list). */
export function frontmatterTags(source: string): string[] {
  const out: string[] = [];
  for (const entry of readProperties(source).entries) {
    if (entry.key !== "tags" && entry.key !== "tag") continue;
    const values = Array.isArray(entry.value)
      ? entry.value
      : String(entry.value)
          .split(",")
          .map((item) => item.trim());
    for (const value of values) {
      const tag = normalizeTag(value);
      if (tag) out.push(tag);
    }
  }
  return out;
}

/** Inline `#tag` occurrences in the body, skipping frontmatter, fences and inline code. */
export function bodyTags(source: string): string[] {
  const out: string[] = [];
  // Drop the frontmatter block first: it is handled separately and may contain `#` comments.
  const start = source.startsWith("\ufeff") ? 1 : 0;
  let text = source;
  if (text.slice(start, start + 3) === "---") {
    const close = text.slice(start).search(/\n(?:---|\.\.\.)\s*(?:\n|$)/);
    if (close !== -1) {
      const closeAt = start + close;
      const endOfLine = text.indexOf("\n", closeAt + 1);
      text = text.slice(0, start) + text.slice(endOfLine === -1 ? text.length : endOfLine + 1);
    }
  }

  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!fence) fence = marker;
      else if (fence === marker) fence = null;
      continue;
    }
    if (fence) continue;

    const cleaned = line.replace(INLINE_CODE, " ");
    TAG_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TAG_PATTERN.exec(cleaned)) !== null) {
      const tag = normalizeTag(match[2]);
      if (tag && !IGNORED.has(`#${tag}`)) out.push(tag);
    }
  }
  return out;
}

/** All tags of one document: frontmatter first, then body, de-duplicated in order of appearance. */
export function collectTags(source: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of [...frontmatterTags(source), ...bodyTags(source)]) {
    if (seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out;
}

export interface TagNode {
  /** Full path, e.g. `项目/前端`. */
  tag: string;
  /** Last path segment, shown in the panel. */
  name: string;
  /** Documents carrying this tag or any of its descendants. */
  count: number;
  depth: number;
  children: TagNode[];
}

/**
 * Build the hierarchical tag list.
 *
 * `perDoc` holds one tag list per document, so a parent tag counts documents rather than
 * occurrences — collapsing `项目/前端` and `项目/后端` into `项目 (2)` reads correctly.
 */
export function buildTagTree(perDoc: string[][]): TagNode[] {
  interface Draft {
    tag: string;
    name: string;
    docs: Set<number>;
    children: Map<string, Draft>;
    depth: number;
  }
  const roots = new Map<string, Draft>();

  perDoc.forEach((tags, docIndex) => {
    for (const tag of tags) {
      const parts = tag.split("/").filter(Boolean);
      let level = roots;
      let path = "";
      parts.forEach((part, index) => {
        path = path ? `${path}/${part}` : part;
        let node = level.get(part);
        if (!node) {
          node = { tag: path, name: part, docs: new Set(), children: new Map(), depth: index };
          level.set(part, node);
        }
        node.docs.add(docIndex);
        level = node.children;
      });
    }
  });

  const toNodes = (level: Map<string, Draft>): TagNode[] =>
    [...level.values()]
      .map((draft) => ({
        tag: draft.tag,
        name: draft.name,
        count: draft.docs.size,
        depth: draft.depth,
        children: toNodes(draft.children),
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return toNodes(roots);
}

/** Documents that carry `tag` or a descendant of it. */
export function docsWithTag(perDoc: Map<string, string[]>, tag: string): Set<string> {
  const prefix = `${tag}/`;
  const out = new Set<string>();
  for (const [id, tags] of perDoc) {
    if (tags.some((value) => value === tag || value.startsWith(prefix))) out.add(id);
  }
  return out;
}
