/**
 * Old text → new text as a single edit, in Lezer's change coordinates.
 *
 * The editor's source projection is a whole-document string: after every keystroke the bridge
 * has "the previous markdown" and "the next markdown" and nothing else. Recovering the edit by
 * comparing a common prefix and a common suffix is linear with a very small constant (two
 * `charCodeAt` scans), which is one to two orders of magnitude cheaper than re-parsing — and it
 * is exactly what the incremental parser needs to reuse its tree fragments.
 *
 * This deliberately returns *one* change rather than a minimal diff: a keystroke that reforms a
 * whole block (typing `- ` turns a paragraph into a list, re-indenting what follows) is genuinely
 * a large edit, and pretending otherwise would only make the reused regions wrong.
 */

import type { Change } from "../parser/markdown";

/**
 * Null when the texts are identical.
 *
 * The returned change is always well-formed for Lezer: `fromA/toA` address the old text,
 * `fromB/toB` the new one, and prefix/suffix trimming guarantees both ranges are consistent.
 */
export function diffSource(previous: string, next: string): Change | null {
  if (previous === next) return null;

  const limit = Math.min(previous.length, next.length);
  let start = 0;
  while (start < limit && previous.charCodeAt(start) === next.charCodeAt(start)) start += 1;

  let endOld = previous.length;
  let endNew = next.length;
  // Never walk back past the shared prefix: on insert-only or delete-only edits the two tails
  // meet exactly at `start`.
  while (
    endOld > start &&
    endNew > start &&
    previous.charCodeAt(endOld - 1) === next.charCodeAt(endNew - 1)
  ) {
    endOld -= 1;
    endNew -= 1;
  }

  return { fromA: start, toA: endOld, fromB: start, toB: endNew };
}

/** Convenience for the parser's `changes` field. */
export function toChanges(change: Change | null): Change[] {
  return change ? [change] : [];
}
