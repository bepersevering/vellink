/**
 * Library-wide search and replace (G3).
 *
 * Reuses the in-document matcher (core/find) so literal / regex / whole-word / case rules
 * behave identically in both places, and adds what only a library view needs: which document
 * a hit belongs to, a one-line context for the result list, `tag:` filtering, and a per
 * document replace plan that the caller applies through each document's own undo stack.
 */

import { findMatches, replaceMatches, type FindMatch, type FindOptions } from "./find";
import { docsWithTag } from "./tags";

export interface LibraryDoc {
  id: string;
  title: string;
  source: string;
}

export interface LibraryQuery {
  /** Search text, with any `tag:` filter removed. */
  text: string;
  /** Tag filter from `tag:xxx` / `#xxx` prefix, if present. */
  tag: string | null;
}

/** `tag:项目`、`#项目` 前缀都当作标签筛选；其余部分当查询串。 */
export function parseQuery(raw: string): LibraryQuery {
  const trimmed = raw.trim();
  const tagged = /^(?:tag:|#)([^\s]+)\s*(.*)$/i.exec(trimmed);
  if (tagged) return { text: tagged[2] ?? "", tag: tagged[1] || null };
  return { text: trimmed, tag: null };
}

export interface HitPreview {
  start: number;
  end: number;
  /** 1-based line number in the document. */
  line: number;
  /** Text before / after the match on the same line, already trimmed for display. */
  before: string;
  after: string;
  match: string;
}

export interface DocHits {
  id: string;
  title: string;
  /** How many matches this document has (may exceed `hits.length` when capped). */
  count: number;
  hits: HitPreview[];
}

export interface LibraryResult {
  docs: DocHits[];
  total: number;
  /** Some documents were not fully listed because of the per-document cap. */
  capped: boolean;
  error: "regex" | null;
  /** Documents skipped because of a tag filter. */
  filtered: number;
}

const CONTEXT = 48;
/** Previews shown per document (the count is always exact). */
const PER_DOC = 30;
/** Hard stop while counting matches in one document. */
const COUNT_LIMIT = 2000;
const MAX_DOCS = 60;

/** Line number (1-based) and single-line context for one match. */
function preview(source: string, match: FindMatch): HitPreview {
  const lineStart = source.lastIndexOf("\n", match.from - 1) + 1;
  const lineEndRaw = source.indexOf("\n", match.to);
  const lineEnd = lineEndRaw === -1 ? source.length : lineEndRaw;

  let before = source.slice(lineStart, match.from);
  let after = source.slice(match.to, lineEnd);
  if (before.length > CONTEXT) before = `…${before.slice(-CONTEXT)}`;
  if (after.length > CONTEXT) after = `${after.slice(0, CONTEXT)}…`;

  let line = 1;
  for (let i = 0; i < lineStart; i++) if (source.charCodeAt(i) === 10) line++;

  return {
    start: match.from,
    end: match.to,
    line,
    before: before.replace(/\t/g, " "),
    after: after.replace(/\t/g, " "),
    match: match.text,
  };
}

export interface SearchLibraryOptions extends FindOptions {
  /** Per-document tag lists, used by `tag:` filters. */
  tagIndex?: Map<string, string[]>;
}

export function searchLibrary(
  docs: readonly LibraryDoc[],
  raw: string,
  options: SearchLibraryOptions = {},
): LibraryResult {
  const query = parseQuery(raw);
  // A tag-only query is a valid filter: list the matching documents.
  const tagOnly = !query.text && Boolean(query.tag);
  const empty: LibraryResult = { docs: [], total: 0, capped: false, error: null, filtered: 0 };
  if (!query.text && !query.tag) return empty;

  const allowed = query.tag && options.tagIndex ? docsWithTag(options.tagIndex, query.tag) : null;
  const results: DocHits[] = [];
  let total = 0;
  let capped = false;
  let filtered = 0;

  for (const doc of docs) {
    if (allowed && !allowed.has(doc.id)) {
      filtered += 1;
      continue;
    }
    if (tagOnly) {
      total += 1;
      if (results.length < MAX_DOCS) {
        results.push({ id: doc.id, title: doc.title, count: 0, hits: [] });
      } else {
        capped = true;
      }
      continue;
    }

    // Count with a high cap so the badge is exact, but only build previews for the first page.
    const found = findMatches(doc.source, query.text, { ...options, limit: COUNT_LIMIT });
    if (found.error) return { ...empty, error: found.error };
    if (found.matches.length === 0 && !found.truncated) continue;

    const count = found.matches.length;
    total += count;
    if (found.truncated || count > PER_DOC) capped = true;
    if (results.length < MAX_DOCS) {
      results.push({
        id: doc.id,
        title: doc.title,
        count,
        hits: found.matches.slice(0, PER_DOC).map((match) => preview(doc.source, match)),
      });
    } else {
      capped = true;
    }
  }

  return { docs: results, total, capped, error: null, filtered };
}

export interface ReplacePlan {
  id: string;
  source: string;
  count: number;
}

/**
 * Build the new source for every document that contains matches.
 *
 * Nothing is written here: the caller applies each plan through the document's own store, so
 * every document keeps an independent, undoable step.
 */
export function replaceInLibrary(
  docs: readonly LibraryDoc[],
  raw: string,
  replacement: string,
  options: SearchLibraryOptions = {},
): ReplacePlan[] {
  const query = parseQuery(raw);
  if (!query.text) return [];
  const allowed = query.tag && options.tagIndex ? docsWithTag(options.tagIndex, query.tag) : null;

  const plans: ReplacePlan[] = [];
  for (const doc of docs) {
    if (allowed && !allowed.has(doc.id)) continue;
    const found = findMatches(doc.source, query.text, { ...options, limit: COUNT_LIMIT });
    if (found.matches.length === 0) continue;
    plans.push({
      id: doc.id,
      source: replaceMatches(doc.source, found.matches, replacement),
      count: found.matches.length,
    });
  }
  return plans;
}
