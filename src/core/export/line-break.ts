/**
 * Shared hard-break detection for exporters.
 *
 * Markdown encodes a hard break in two ways in our IR:
 * 1. `<br>` inside a table cell becomes an explicit `lineBreak` node;
 * 2. elsewhere the parser keeps the literal `"  \n"` as a text node, so the Markdown round-trip
 *    stays byte-faithful.
 *
 * Exporters that emit XML/TeX must translate both into their own break syntax; leaving the
 * whitespace-only text node as-is makes the two lines collapse into one in the output.
 */

import type { InlineNode } from "../ir/types";

/** True when a text node represents a hard line break rather than ordinary whitespace. */
export function isHardBreakText(value: string): boolean {
  return value.trim() === "" && value.includes("\n");
}

/** True for either IR representation of a forced line break. */
export function isHardBreak(node: InlineNode): boolean {
  return node.type === "lineBreak" || (node.type === "text" && isHardBreakText(node.value));
}
