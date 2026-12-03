/**
 * Auto-numbering for block formulas (Typora-style `(1)`, `(2)` …).
 *
 * Inline formulas are never numbered. Numbering is a render-layer concern only: the Markdown
 * source keeps the original `$$...$$`, so the IR and cursor mapping stay untouched. The pure
 * helpers here are shared by the WYSIWYG renderer and the HTML/PDF/EPUB exporter so the number
 * a reader sees on screen matches the one in the exported document.
 */

/** Assign a 1-based sequence number to each block formula in document order. */
export function numberBlockFormulas(flags: readonly boolean[]): number[] {
  let n = 0;
  return flags.map((isBlock) => (isBlock ? ++n : 0));
}

/** The visible label for a formula number; 0 means "no number" (inline or numbering off). */
export function formulaLabel(number: number): string {
  return number > 0 ? `(${number})` : "";
}
