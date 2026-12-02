/**
 * Reading-time estimation (pure function).
 *
 * CJK at 400 chars/min, English at 200 words/min; mixed text adds the two.
 * Anything under a minute displays as 1 minute — "0 min" is meaningless for a freshly written draft.
 *
 * `countReading()` is also used by the incremental status-bar tracker: the same counting
 * semantics power both the full-text and the delta-only paths, so the displayed number cannot
 * drift between them.
 */

export interface ReadingCounts {
  cjk: number;
  words: number;
}

const WORD = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g;

export function countReading(text: string): ReadingCounts {
  return {
    cjk: (text.match(/[\u4e00-\u9fff]/g) ?? []).length,
    words: text.match(WORD)?.length ?? 0,
  };
}

export function readingMinutesFrom(counts: ReadingCounts): number {
  const minutes = counts.cjk / 400 + counts.words / 200;
  return Math.max(1, Math.ceil(minutes));
}

export function readingMinutes(text: string): number {
  return readingMinutesFrom(countReading(text));
}
