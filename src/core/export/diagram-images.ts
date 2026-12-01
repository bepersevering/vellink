/**
 * Export-time diagram inlining.
 *
 * The export renderers stay synchronous; this pure module scans an export-only copy of the
 * Markdown source and asks a resolver to turn diagram fences into base64 image data URIs.
 * The result is ordinary Markdown image syntax, so HTML / PDF / EPUB all pick it up through
 * the existing image pipeline (including its `data:image/*` safety whitelist). Markdown export
 * never calls this module, so the original source stays untouched.
 */

export type DiagramResolver = (lang: string, code: string) => Promise<string | null>;

// Re-exported for the callers that already import it from here; the implementation lives in
// asset.ts because the editor's renderers need it too, and a view must not import an export
// module just to encode an SVG.
export { svgDataUri } from "../asset";

/**
 * Replace fenced diagram blocks with image syntax.
 *
 * Unclosed fences, unknown languages and resolver failures (null) keep the original source,
 * so an unreachable diagram server never loses the user's diagram definition.
 */
export async function inlineDiagramBlocks(
  source: string,
  resolve: DiagramResolver,
): Promise<string> {
  const lines = source.split("\n");
  const out: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const opening = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[index]);
    if (!opening) {
      out.push(lines[index]);
      index += 1;
      continue;
    }
    const marker = opening[1][0];
    const minLength = opening[1].length;
    const lang = opening[2].trim().split(/\s+/)[0] ?? "";
    const closing = new RegExp(`^ {0,3}${marker}{${minLength},}\\s*$`);
    let end = index + 1;
    while (end < lines.length && !closing.test(lines[end])) end += 1;
    if (end >= lines.length) {
      // Not a closed fence — leave the rest of the document exactly as it was
      out.push(...lines.slice(index));
      break;
    }
    const code = lines.slice(index + 1, end).join("\n");
    let dataUri: string | null = null;
    try {
      dataUri = await resolve(lang, code);
    } catch {
      // A single unreachable diagram server must never break the whole export
      dataUri = null;
    }
    if (dataUri) out.push(`![Diagram](${dataUri})`);
    else out.push(...lines.slice(index, end + 1));
    index = end + 1;
  }
  return out.join("\n");
}
