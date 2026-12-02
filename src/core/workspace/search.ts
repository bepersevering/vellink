/**
 * LibrarySearch: title + body hits over the shared document list.
 *
 * Searches source only (the single source of truth), with the same rules as the editor's find:
 * Chinese substrings, case-insensitive English, no tokenisation. Returns source offsets so the
 * caller can hand them straight to the editor's seek.
 */

import { findMatches } from "../find";
import type { NoteMatch, SearchOptions, WorkspaceState } from "./state";

/** 截一段命中上下文：换行压成空格，两端按需加省略号。 */
function snippetAround(source: string, from: number, to: number, radius = 26): string {
  const start = Math.max(0, from - radius);
  const end = Math.min(source.length, to + radius);
  const body = source
    .slice(start, end)
    .replace(/\s+/g, " ")
    // 片段多半从某个标题刚结束的位置开始，开头的 ### 只是噪音
    .replace(/^…?#{1,6}\s*/, "")
    .trim();
  return `${start > 0 ? "…" : ""}${body}${end < source.length ? "…" : ""}`;
}

/** 文档开头的一句正文（跳过标题行）：标题命中时列表里不重复显示标题。 */
function leadSentence(source: string, max = 64): string {
  const body = source
    .split("\n")
    .filter((line) => !/^\s*#{1,6}\s/.test(line))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return body.length > max ? `${body.slice(0, max)}…` : body;
}

export class LibrarySearch {
  constructor(private readonly state: WorkspaceState) {}

  search(query: string, options: SearchOptions = {}): NoteMatch[] {
    const q = query.trim();
    if (!q) return [];
    const limit = options.limit ?? 10;
    const perDoc = options.perDoc ?? 2;
    const needle = q.toLowerCase();

    const titleHits: NoteMatch[] = [];
    const bodyHits: NoteMatch[] = [];

    for (const doc of this.state.docs) {
      if (doc.title.toLowerCase().includes(needle)) {
        // 跳到标题本身，而不是文档第一个字符（那里通常只是 `# `）
        const at = doc.source.toLowerCase().indexOf(doc.title.toLowerCase());
        titleHits.push({
          id: doc.id,
          title: doc.title,
          offset: Math.max(0, at),
          length: at >= 0 ? doc.title.length : 0,
          snippet: leadSentence(doc.source),
          inTitle: true,
        });
      }
      const { matches } = findMatches(doc.source, q, { limit: perDoc });
      for (const match of matches) {
        bodyHits.push({
          id: doc.id,
          title: doc.title,
          offset: match.from,
          length: match.to - match.from,
          snippet: snippetAround(doc.source, match.from, match.to),
          inTitle: false,
        });
      }
    }

    // 标题命中排在正文命中之前——那通常是「用户要找的就是这篇」
    return [...titleHits, ...bodyHits].slice(0, limit);
  }
}
