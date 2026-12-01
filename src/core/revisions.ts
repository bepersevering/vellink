/**
 * Document revision history — pure logic (E7).
 *
 * A revision is an immutable snapshot of a document's full source at a point
 * in time. Snapshots are deduplicated against the previous one so idle typing
 * and undo/redo don't flood history, and the list is capped per document.
 *
 * Nothing here touches storage or React: the same rules run in Node tests,
 * the browser and the desktop bridge.
 */

export interface Revision {
  /** Stable id, e.g. `${docId}:${timestamp}:${seq}`. */
  id: string;
  docId: string;
  /** Full Markdown source at snapshot time. */
  source: string;
  createdAt: number;
  /** Manual snapshots (named by the user) are never auto-pruned first. */
  manual: boolean;
  label?: string;
}

export const REVISION_LIMIT = 50;
/** Don't store snapshots for changes smaller than this many characters. */
export const MIN_REVISION_DELTA = 8;

/** Count characters, used for the "+N / -N" summary in the UI. */
export function sourceStats(source: string): { chars: number; lines: number } {
  let lines = 1;
  for (const ch of source) if (ch === "\n") lines += 1;
  return { chars: source.length, lines };
}

/**
 * Decide whether a new snapshot is worth keeping.
 * Skip identical content and trivial edits (unless explicitly manual).
 */
export function shouldSnapshot(
  previous: Revision | undefined,
  source: string,
  manual: boolean,
): boolean {
  if (!previous) return true;
  if (previous.source === source) return false;
  if (manual) return true;
  if (Math.abs(source.length - previous.source.length) >= MIN_REVISION_DELTA) return true;
  // Same length but substantially different text (e.g. a rewritten sentence)
  // still deserves a snapshot. Count differing positions up to the threshold.
  let diff = 0;
  const shorter = Math.min(previous.source.length, source.length);
  for (let i = 0; i < shorter; i += 1) {
    if (previous.source[i] !== source[i]) {
      diff += 1;
      if (diff >= MIN_REVISION_DELTA) return true;
    }
  }
  return false;
}

/** Create a snapshot with a collision-safe id. */
export function createRevision(
  docId: string,
  source: string,
  now: number,
  seq: number,
  manual = false,
  label?: string,
): Revision {
  return {
    id: `${docId}:${now}:${seq}`,
    docId,
    source,
    createdAt: now,
    manual,
    ...(label ? { label } : {}),
  };
}

/**
 * Append a snapshot and cap the history. Newest first in the returned list;
 * manual snapshots are kept preferentially over automatic ones when pruning.
 */
export function appendRevision(
  history: readonly Revision[],
  revision: Revision,
  limit = REVISION_LIMIT,
): Revision[] {
  const all = [revision, ...history];
  if (all.length <= limit) return all;
  // Prune oldest automatic revisions first, never touch manual ones.
  const keep: Revision[] = [];
  for (const rev of all) {
    if (rev.manual || rev.id === revision.id) {
      keep.push(rev);
      continue;
    }
    const automatic = keep.filter((r) => !r.manual);
    if (automatic.length < limit) keep.push(rev);
  }
  return keep.slice(0, limit);
}

/** Filter revisions for a document, newest first. */
export function revisionsFor(all: readonly Revision[], docId: string): Revision[] {
  return all.filter((r) => r.docId === docId).sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Character delta between two snapshots, for the version list.
 * Positive means the newer revision added text.
 */
export function deltaBetween(older: string, newer: string): number {
  return newer.length - older.length;
}

export interface DiffLine {
  kind: "same" | "added" | "removed";
  text: string;
}

/**
 * Line-level diff for the preview pane.
 *
 * Uses a common prefix/suffix trim — not a full LCS. That is intentional:
 * the goal is to show "what this version had that the current one doesn't"
 * for the common case (a paragraph deleted or rewritten), not to produce a
 * patch file. It is O(n) and pauses nothing while typing.
 */
export function diffLines(oldSource: string, newSource: string): DiffLine[] {
  const oldLines = oldSource.split("\n");
  const newLines = newSource.split("\n");
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  )
    prefix += 1;

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  )
    suffix += 1;

  const out: DiffLine[] = [];
  for (let i = 0; i < prefix; i += 1) out.push({ kind: "same", text: oldLines[i] });
  for (let i = prefix; i < oldLines.length - suffix; i += 1) {
    out.push({ kind: "removed", text: oldLines[i] });
  }
  for (let i = prefix; i < newLines.length - suffix; i += 1) {
    out.push({ kind: "added", text: newLines[i] });
  }
  for (let i = newLines.length - suffix; i < newLines.length; i += 1) {
    out.push({ kind: "same", text: newLines[i] });
  }
  return out;
}

/** Group revisions by local calendar day label (provided by caller for i18n). */
export function groupByDay(
  revisions: readonly Revision[],
  dayLabel: (timestamp: number) => string,
): Array<{ label: string; items: Revision[] }> {
  const groups: Array<{ label: string; items: Revision[] }> = [];
  for (const rev of revisions) {
    const label = dayLabel(rev.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(rev);
    else groups.push({ label, items: [rev] });
  }
  return groups;
}
