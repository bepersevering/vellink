/**
 * Copy Markdown source to the clipboard — plain text that stays Markdown when
 * pasted elsewhere, unlike copying out of the rendered WYSIWYG view.
 *
 * The text selection logic is a pure function so it can be unit-tested; the
 * actual clipboard write is isolated in `copyText` because it needs a browser
 * (or WebView2) and can be denied by permissions.
 */

export interface SourceRange {
  from: number;
  to: number;
}

/**
 * Slice to copy: an explicit non-empty selection wins, otherwise the full source.
 * Ranges are clamped to the document and collapsed ranges are ignored.
 */
export function copySlice(source: string, selection: SourceRange | null): string {
  if (!selection) return source;
  const from = Math.max(0, Math.min(selection.from, source.length));
  const to = Math.max(from, Math.min(selection.to, source.length));
  return to > from ? source.slice(from, to) : source;
}

/** Write text to the clipboard. Returns false when the API is absent or denied. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
