/**
 * Unified-diff rendering for sync conflicts.
 *
 * Read-only presentation helper — it never changes documents. Reuses the line diff from the
 * merge kernel so what the user sees matches what the merge will actually do.
 */

import { lineEdits } from "./merge3";

export interface DiffLine {
  kind: "context" | "add" | "remove";
  text: string;
}

function splitLines(text: string): string[] {
  if (!text) return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Build a unified diff from `from` to `to`, with N context lines around each change. */
export function unifiedDiff(from: string, to: string, contextLines = 3): DiffLine[] {
  const before = splitLines(from);
  const after = splitLines(to);
  const edits = lineEdits(before, after);
  if (edits.length === 0) return before.map((text) => ({ kind: "context", text }));

  const deletions = new Map<number, number>();
  const insertions = new Map<number, string[]>();
  for (const edit of edits) {
    if (edit.end > edit.start) deletions.set(edit.start, edit.end - edit.start);
    if (edit.lines.length) insertions.set(edit.start, edit.lines);
  }

  const anchor = new Set<number>();
  for (const edit of edits) {
    const from = Math.max(0, Math.min(edit.start, before.length - 1));
    const to = Math.min(before.length - 1, Math.max(edit.end - 1, 0));
    for (let i = from - contextLines; i <= to + contextLines; i++)
      if (i >= 0 && i < before.length) anchor.add(i);
  }

  const out: DiffLine[] = [];
  let previous = -1;
  for (let i = 0; i < before.length; i++) {
    if (!anchor.has(i)) continue;
    if (previous >= 0 && i > previous + 1) out.push({ kind: "context", text: "…" });
    const deleted = deletions.get(i) ?? 0;
    if (deleted) {
      for (let k = 0; k < deleted; k++) out.push({ kind: "remove", text: before[i + k] });
    }
    const inserted = insertions.get(i);
    if (inserted) for (const line of inserted) out.push({ kind: "add", text: line });
    if (!deleted) out.push({ kind: "context", text: before[i] });
    previous = i + Math.max(0, deleted - 1);
    if (deleted > 1) i += deleted - 1;
  }
  // Insertion at the very end has no anchor line.
  const tail = insertions.get(before.length);
  if (tail) for (const line of tail) out.push({ kind: "add", text: line });
  return out;
}
