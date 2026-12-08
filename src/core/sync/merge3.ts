/**
 * Three-way line merge (diff3) for Markdown documents.
 *
 * Given a common ancestor and two independently edited versions, merge everything that does not
 * overlap. Overlapping edits are not guessed at: they are emitted with standard conflict markers
 * and reported structurally so the UI can offer a real choice instead of "local or remote, all
 * or nothing". The implementation is pure and DOM-free.
 *
 * Algorithm: compute a line-level diff from base to each side using an LCS table, turn the diff
 * into edits described by base line ranges, then walk base in order applying non-overlapping
 * edits from either side. Two edits conflict when their base ranges overlap (touching at an edge
 * is fine, since that is just two insertions at the same seam).
 */

export interface MergeConflict {
  /** Base line range (start inclusive, end exclusive) covered by both edits. */
  start: number;
  end: number;
  base: string[];
  local: string[];
  remote: string[];
}

export interface MergeResult {
  merged: string;
  conflicts: MergeConflict[];
  /** True when both sides ended up identical to the base, or to each other. */
  clean: boolean;
}

interface Edit {
  /** Base line range replaced by `lines`. Insertions have start === end. */
  start: number;
  end: number;
  lines: string[];
}

function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  // A trailing newline is a property of the document, not a line; keep it out of the arrays.
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function joinLines(lines: string[], trailingNewline: boolean): string {
  return lines.join("\n") + (trailingNewline && lines.length ? "\n" : "");
}

/**
 * LCS-based line diff. Returns edits in base coordinates.
 *
 * The table is O(n*m); a library sync runs on individual Markdown files (hundreds of lines), not
 * on concatenated corpora. For very large inputs callers can fall back to a whole-file conflict.
 */
export function lineEdits(base: string[], side: string[]): Edit[] {
  const n = base.length;
  const m = side.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] =
        base[i] === side[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const edits: Edit[] = [];
  let i = 0;
  let j = 0;
  let pending: Edit | undefined;
  const flush = () => {
    if (pending) edits.push(pending);
    pending = undefined;
  };
  while (i < n || j < m) {
    if (i < n && j < m && base[i] === side[j]) {
      flush();
      i++;
      j++;
    } else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) {
      // Insertion on the side.
      if (!pending) pending = { start: i, end: i, lines: [] };
      pending.lines.push(side[j]);
      j++;
    } else {
      // Deletion from base.
      if (!pending) pending = { start: i, end: i, lines: [] };
      pending.end = i + 1;
      i++;
    }
  }
  flush();
  return edits;
}

function sameLines(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((line, i) => line === b[i]);
}

function rangesOverlap(a: Edit, b: Edit): boolean {
  // Two insertions at the same seam are compatible only when they insert the same lines.
  // Otherwise both sides appended different text: that is a real conflict, not a clean merge.
  if (a.start === a.end && b.start === b.end && a.start === b.start)
    return !sameLines(a.lines, b.lines);
  return a.start < b.end && b.start < a.end;
}

function markerBlock(conflict: MergeConflict, markerSize: number): string[] {
  const marker = "<".repeat(markerSize);
  const other = ">".repeat(markerSize);
  return [`${marker} local`, ...conflict.local, "=======", ...conflict.remote, `${other} remote`];
}

/**
 * Merge `local` and `remote` against `base`.
 *
 * `markerSize` controls conflict marker width (3 is git's default). A size <= 0 emits the
 * local side only; the structural `conflicts` list still reports what was dropped.
 */
export function mergeThreeWay(
  baseText: string,
  localText: string,
  remoteText: string,
  markerSize = 7,
): MergeResult {
  const base = splitLines(baseText);
  const local = splitLines(localText);
  const remote = splitLines(remoteText);

  if (sameLines(local, remote)) return { merged: localText, conflicts: [], clean: true };
  if (sameLines(base, local)) return { merged: remoteText, conflicts: [], clean: true };
  if (sameLines(base, remote)) return { merged: localText, conflicts: [], clean: true };

  const localEdits = lineEdits(base, local);
  const remoteEdits = lineEdits(base, remote);
  const conflicts: MergeConflict[] = [];
  const accepted: Edit[] = [];
  const usedRemote = new Set<number>();

  for (const le of localEdits) {
    const overlaps = remoteEdits
      .map((re, idx) => ({ re, idx }))
      .filter(({ re }) => rangesOverlap(le, re));
    if (overlaps.length === 0) {
      accepted.push(le);
      continue;
    }
    // Multiple edits on one side inside a single hunk: merge them into one conflict block.
    const first = Math.min(le.start, ...overlaps.map(({ re }) => re.start));
    const last = Math.max(le.end, ...overlaps.map(({ re }) => re.end));
    const group = localEdits.filter((e) => e.start <= last && first <= e.end);
    for (const { idx } of overlaps) usedRemote.add(idx);
    accepted.push({
      start: first,
      end: last,
      lines:
        markerSize > 0
          ? markerBlock(
              {
                start: first,
                end: last,
                base: base.slice(first, last),
                local: group.flatMap((e) => e.lines),
                remote: overlaps.flatMap(({ re }) => re.lines),
              },
              markerSize,
            )
          : group.flatMap((e) => e.lines),
    });
    conflicts.push({
      start: first,
      end: last,
      base: base.slice(first, last),
      local: group.flatMap((e) => e.lines),
      remote: overlaps.flatMap(({ re }) => re.lines),
    });
  }
  for (let idx = 0; idx < remoteEdits.length; idx++) {
    if (!usedRemote.has(idx)) accepted.push(remoteEdits[idx]);
  }

  // Stable order: sort by base position, then apply. Two non-overlapping insertions at the same
  // seam are ordered deterministically (local first) so the result is reproducible.
  accepted.sort((a, b) => a.start - b.start || a.end - b.end);
  const result: string[] = [];
  let cursor = 0;
  for (const edit of accepted) {
    if (edit.start < cursor) continue; // folded into an earlier conflict block
    result.push(...base.slice(cursor, edit.start), ...edit.lines);
    cursor = Math.max(cursor, edit.end);
  }
  result.push(...base.slice(cursor));

  const trailing =
    (localText.endsWith("\n") && local.length > 0) ||
    (remoteText.endsWith("\n") && remote.length > 0);
  return { merged: joinLines(result, trailing), conflicts, clean: conflicts.length === 0 };
}
