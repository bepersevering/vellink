/**
 * Incremental status-bar statistics (A11).
 *
 * The previous implementation did `source.replace(/\s/g, "")` and
 * `source.slice(0, cursor).split("\n")` on every keystroke: two full-document copies and two
 * full scans, plus two more regex matches in the reading-time display. On a 100k-character
 * document that is several milliseconds of pure garbage per keypress.
 *
 * `TextStats` keeps running counters and recomputes only the changed window. The window is
 * widened to word boundaries so English word counts stay exact across edit boundaries.
 */

import { countReading, readingMinutesFrom, type ReadingCounts } from "../reading-time";

export interface TextStatsSnapshot {
  chars: number;
  cjk: number;
  words: number;
  reading: number;
}

/** Same definition as `source.replace(/\s/g, "").length`, without the intermediate string. */
export function countNonWhitespace(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) if (!/\s/u.test(text[i])) count += 1;
  return count;
}

/** 1-based line number at a source offset, with no `slice` or array allocation. */
export function lineAt(text: string, offset: number): number {
  const limit = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let pos = 0;
  while (pos < limit) {
    const next = text.indexOf("\n", pos);
    if (next < 0 || next >= limit) break;
    line += 1;
    pos = next + 1;
  }
  return line;
}

const WORD_CHAR = /[A-Za-z0-9'’-]/;

/** Extend a changed range until it contains whole tokens on both sides. */
function expandWordBoundary(text: string, from: number, to: number): [number, number] {
  let start = from;
  let end = to;
  while (start > 0 && WORD_CHAR.test(text[start - 1])) start -= 1;
  while (end < text.length && WORD_CHAR.test(text[end])) end += 1;
  return [start, end];
}

function countWindow(text: string, from: number, to: number): ReadingCounts & { chars: number } {
  const slice = text.slice(from, to);
  return { chars: countNonWhitespace(slice), ...countReading(slice) };
}

export class TextStats {
  private source = "";
  private counts = { chars: 0, cjk: 0, words: 0 };
  private snapshot: TextStatsSnapshot = { chars: 0, cjk: 0, words: 0, reading: 1 };

  /** Apply a new source version. Unchanged text is never rescanned. */
  update(next: string): TextStatsSnapshot {
    if (next === this.source) return this.snapshot;

    const previous = this.source;
    let prefix = 0;
    while (prefix < previous.length && prefix < next.length && previous[prefix] === next[prefix])
      prefix += 1;
    let oldTail = 0;
    let newTail = 0;
    while (
      oldTail < previous.length - prefix &&
      newTail < next.length - prefix &&
      previous[previous.length - 1 - oldTail] === next[next.length - 1 - newTail]
    ) {
      oldTail += 1;
      newTail += 1;
    }

    const [oldFrom, oldTo] = expandWordBoundary(previous, prefix, previous.length - oldTail);
    const [newFrom, newTo] = expandWordBoundary(next, prefix, next.length - newTail);
    const removed = countWindow(previous, oldFrom, oldTo);
    const added = countWindow(next, newFrom, newTo);

    this.counts = {
      chars: this.counts.chars - removed.chars + added.chars,
      cjk: this.counts.cjk - removed.cjk + added.cjk,
      words: this.counts.words - removed.words + added.words,
    };
    this.source = next;
    this.snapshot = {
      ...this.counts,
      reading: readingMinutesFrom(this.counts),
    };
    return this.snapshot;
  }

  get current(): TextStatsSnapshot {
    return this.snapshot;
  }
}
