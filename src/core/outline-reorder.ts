/**
 * Reorder outline sections without touching the IR.
 *
 * The outline already carries each heading's source offset, so a section is simply the text from
 * one heading to the next. Moving a section is a pure source edit: the next parse rebuilds the IR,
 * the title and offsets, and the single DocumentStore transaction keeps one undo step. This also
 * means headings nested under the moved one travel with it — which is what "drag a chapter"
 * should do.
 */

import type { OutlineEntry } from "./outline";

export interface Section {
  id: string;
  start: number;
  end: number;
  text: string;
}

/** Split source into sections at outline offsets; text before the first heading is a preamble. */
export function splitSections(source: string, outline: readonly OutlineEntry[]): Section[] {
  if (outline.length === 0) return [];
  const sorted = [...outline].sort((a, b) => a.offset - b.offset);
  return sorted.map((entry, index) => ({
    id: entry.id,
    start: entry.offset,
    end: index + 1 < sorted.length ? sorted[index + 1].offset : source.length,
    text: source.slice(
      entry.offset,
      index + 1 < sorted.length ? sorted[index + 1].offset : source.length,
    ),
  }));
}

/**
 * Move the section with id `from` before the section with id `to`.
 * Returns undefined when either id is missing or they are the same (no edit needed).
 */
export function reorderSections(
  source: string,
  outline: readonly OutlineEntry[],
  from: string,
  to: string,
): string | undefined {
  if (from === to) return undefined;
  const sections = splitSections(source, outline);
  const sourceIndex = sections.findIndex((section) => section.id === from);
  const targetIndex = sections.findIndex((section) => section.id === to);
  if (sourceIndex < 0 || targetIndex < 0) return undefined;
  const preamble = source.slice(0, sections[0].start);
  // A heading drags its descendants: every following section deeper than it belongs to it.
  const depthOf = new Map(outline.map((entry) => [entry.id, entry.depth]));
  const sourceDepth = depthOf.get(from) ?? 1;
  let end = sourceIndex + 1;
  while (end < sections.length && (depthOf.get(sections[end].id) ?? 1) > sourceDepth) end++;
  const moving = sections.slice(sourceIndex, end);
  const rest = sections.filter((_, index) => index < sourceIndex || index >= end);
  const insertAt = rest.findIndex((section) => section.id === to);
  rest.splice(insertAt, 0, ...moving);
  return preamble + rest.map((section) => section.text).join("");
}
