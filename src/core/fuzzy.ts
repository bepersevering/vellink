/**
 * Subsequence ("fuzzy") matching for quick switch / file search (G6).
 *
 * Unlike substring search, `fzw` matches `f`…`z`…`w` in order. Scoring rewards contiguous
 * runs, word-boundary hits and short skipped gaps, so `readme` ranks a `README.md` above an
 * unrelated file that happens to contain the letters far apart. Everything is DOM-free and
 * allocation-light: callers match a query against hundreds of titles on every keystroke.
 */

export interface FuzzyMatch {
  /** Lower is better; `Number.POSITIVE_INFINITY` is returned as `null`. */
  score: number;
  /** Code-unit indices in the haystack that matched, in order. */
  positions: number[];
}

const WORD_BOUNDARY = /[\s\-_/.\\]/;

/**
 * Match `query` as a subsequence of `text`, case-insensitively.
 * Returns null when any query character is missing. An empty query matches at score 0.
 *
 * Scoring (lower is better):
 * - each matched char costs 1, so the base score is the query length;
 * - a contiguous run saves 0.5, a word-boundary hit saves 0.5 (both stack);
 * - each skipped char costs 0.15, so tighter matches win even when scattered chars
 *   all happen to sit after a separator.
 */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const q = query.trim().toLowerCase();
  if (!q) return { score: 0, positions: [] };
  const hay = text.toLowerCase();

  const positions: number[] = [];
  let score = 0;
  let cursor = 0;
  let previousMatched = -2;

  for (const char of q) {
    if (char === " ") continue;
    const found = hay.indexOf(char, cursor);
    if (found === -1) return null;

    score += 1;
    if (found === previousMatched + 1) score -= 0.5;
    if (found === 0 || WORD_BOUNDARY.test(hay[found - 1])) score -= 0.5;
    score += (found - cursor) * 0.15;

    positions.push(found);
    previousMatched = found;
    cursor = found + 1;
  }

  // Prefer shorter haystacks when two matches score identically.
  score += hay.length * 0.001;
  return { score, positions };
}

/** Sort candidates by best fuzzy score, keeping input order for ties. */
export function fuzzyRank<T>(
  query: string,
  items: readonly T[],
  key: (item: T) => string,
  limit = Infinity,
): Array<{ item: T; match: FuzzyMatch }> {
  const ranked: Array<{ item: T; match: FuzzyMatch; index: number }> = [];
  items.forEach((item, index) => {
    const match = fuzzyMatch(query, key(item));
    if (match) ranked.push({ item, match, index });
  });
  ranked.sort((a, b) => a.match.score - b.match.score || a.index - b.index);
  return ranked.slice(0, limit).map(({ item, match }) => ({ item, match }));
}

/**
 * Split text into highlighted / plain runs from a match's positions.
 * Adjacent matched chars are merged so callers can render runs, not single letters.
 */
export function highlightRuns(
  text: string,
  positions: readonly number[],
): Array<{ text: string; hit: boolean }> {
  if (!positions.length) return [{ text, hit: false }];
  const hits = new Set(positions);
  const runs: Array<{ text: string; hit: boolean }> = [];
  let buffer = "";
  let current = hits.has(0);
  for (let i = 0; i < text.length; i += 1) {
    const hit = hits.has(i);
    if (hit !== current) {
      if (buffer) runs.push({ text: buffer, hit: current });
      buffer = "";
      current = hit;
    }
    buffer += text[i];
  }
  if (buffer) runs.push({ text: buffer, hit: current });
  return runs;
}
