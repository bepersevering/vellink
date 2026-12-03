/**
 * Inline style detection: subscript `~x~`, superscript `^x^`, highlight `==x==`.
 *
 * Lezer markdown doesn't recognize these (GFM only knows `~~strikethrough~~`), so like math we
 * split plain-text runs once after parsing. The delimiters stay intact in the source view and
 * round-trip without loss. Pure functions, no dependency on the parser or KaTeX.
 *
 * Boundary rules:
 * - A backslash-escaped delimiter (`\~`, `\^`, `\==`) is not a boundary.
 * - Single `~` is subscript; `~~` is left to GFM strikethrough and never consumed here.
 * - Content must be non-empty and must not start/end with whitespace.
 * - A bare delimiter inside the content invalidates the opening (retry from the next one).
 */

export type InlineStyleKind = "subscript" | "superscript" | "highlight" | "underline";

export interface InlineStyleSpan {
  start: number;
  end: number;
  kind: InlineStyleKind;
  /** Content excluding the delimiters on both sides. */
  value: string;
}

function escaped(source: string, at: number): boolean {
  let slashes = 0;
  for (let i = at - 1; i >= 0 && source[i] === "\\"; i--) slashes++;
  return slashes % 2 === 1;
}

interface Delim {
  kind: InlineStyleKind;
  text: string;
}

function delimAt(source: string, i: number): Delim | null {
  if (source.startsWith("==", i)) return { kind: "highlight", text: "==" };
  if (source.startsWith("++", i)) return { kind: "underline", text: "++" };
  // A `~~` pair belongs to GFM strikethrough: neither half is a subscript boundary.
  if (source[i] === "~" && source[i - 1] !== "~" && source[i + 1] !== "~")
    return { kind: "subscript", text: "~" };
  if (source[i] === "^") return { kind: "superscript", text: "^" };
  return null;
}

function closing(source: string, at: number, delim: Delim): { end: number; value: string } | null {
  const contentStart = at + delim.text.length;
  for (let i = contentStart; i <= source.length - delim.text.length; i++) {
    const found = delimAt(source, i);
    if (!found || found.kind !== delim.kind || found.text !== delim.text) continue;
    if (escaped(source, i)) continue;
    const value = source.slice(contentStart, i);
    if (!value.trim() || /^\s|\s$/.test(value)) return null;
    // A bare same-kind delimiter inside means this opening isn't real; let the caller retry.
    // Escaped ones (\~) are legitimate content and must not invalidate the span.
    for (let j = contentStart; j < i; j++) {
      const inner = delimAt(source, j);
      if (inner && inner.kind === delim.kind && !escaped(source, j)) return null;
    }
    return { end: i + delim.text.length, value };
  }
  return null;
}

/** Find all non-overlapping inline-style spans in ascending order. */
export function findInlineStyles(source: string): InlineStyleSpan[] {
  const out: InlineStyleSpan[] = [];
  for (let i = 0; i < source.length; i++) {
    const delim = delimAt(source, i);
    if (!delim || escaped(source, i)) continue;
    if (/\s/.test(source[i + delim.text.length] ?? "")) continue;
    const found = closing(source, i, delim);
    if (!found) continue;
    out.push({ start: i, end: found.end, kind: delim.kind, value: found.value });
    i = found.end - 1;
  }
  return out;
}

export type InlineStyleChunk =
  | { kind: "text"; start: number; end: number; value: string }
  | { kind: "style"; start: number; end: number; style: InlineStyleKind; value: string };

/** Split a source slice into text / style chunks. Offsets are absolute. */
export function splitInlineStyles(source: string, from: number, to: number): InlineStyleChunk[] {
  const slice = source.slice(from, to);
  const hits = findInlineStyles(slice);
  if (!hits.length) return [{ kind: "text", start: from, end: to, value: slice }];

  const chunks: InlineStyleChunk[] = [];
  let cursor = 0;
  for (const hit of hits) {
    if (hit.start > cursor) {
      chunks.push({
        kind: "text",
        start: from + cursor,
        end: from + hit.start,
        value: slice.slice(cursor, hit.start),
      });
    }
    chunks.push({
      kind: "style",
      start: from + hit.start,
      end: from + hit.end,
      style: hit.kind,
      value: hit.value,
    });
    cursor = hit.end;
  }
  if (cursor < slice.length) {
    chunks.push({ kind: "text", start: from + cursor, end: to, value: slice.slice(cursor) });
  }
  return chunks;
}
