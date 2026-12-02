/**
 * Entity escaping for the export pipeline — one place, four honest semantics.
 *
 * Before A6 each exporter carried its own three-line `esc()` and they were *not* equivalent:
 *
 * | old helper | escaped | used for |
 * | --- | --- | --- |
 * | `docx.esc` | `& < > " '` | OOXML `<w:t>` text |
 * | `odt.esc` | `& < > "` | ODF text **and** `xlink:href="…"` |
 * | `epub.escapeXml` | `& < > "` | OPF text **and** attributes |
 * | `omml.esc` / `odf-math.esc` | `& < >` | MathML text and symbol-valued attributes |
 * | `html.escapeHtml` | `& < > "` | HTML text and double-quoted attributes |
 *
 * Collapsing them into one function would silently change exported documents (the easiest way to
 * "fix" a bug by introducing three new ones), so the differences are named instead:
 * `xmlText` is character data, `xmlAttr` is a double-quoted attribute, `htmlText` is HTML, and
 * `ooxmlText` preserves Word's all-five-entities convention. Call sites were matched by what they
 * actually emit, not by what the helper happened to be called.
 *
 * Every original escaped `>` unconditionally, so the otherwise-illegal XML sequence `]]>` always
 * became `]]&gt;` and the output stayed valid. No special case was added here — that is the
 * historical behaviour, preserved.
 */

interface Entities {
  quotes: boolean;
  apostrophes: boolean;
}

/** `&` must go first, or the `&` in an entity we just wrote gets escaped again. */
function replaceEntities(text: string, { quotes, apostrophes }: Entities): string {
  let out = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  if (quotes) out = out.replace(/"/g, "&quot;");
  if (apostrophes) out = out.replace(/'/g, "&apos;");
  return out;
}

/** XML/HTML character data. `"` and `'` are legal here and stay as typed. */
export function xmlText(text: string): string {
  return replaceEntities(text, { quotes: false, apostrophes: false });
}

/**
 * Value of a **double-quoted** XML attribute. `"` must be escaped; `'` may stay, since it cannot
 * terminate the attribute. The symbol-valued attributes in OMML/ODF Math pass through this
 * only when a quote is genuinely possible — see the call sites before widening its use.
 */
export function xmlAttr(text: string): string {
  return replaceEntities(text, { quotes: true, apostrophes: false });
}

/**
 * HTML text and double-quoted attribute values. Byte-identical to `xmlAttr` today, kept as a
 * separate name because HTML and XML attribute rules are not the same set in general (HTML has
 * no predefined `&apos;` in HTML4) and a call site should say which document it is writing.
 */
export function htmlText(text: string): string {
  return replaceEntities(text, { quotes: true, apostrophes: false });
}

/**
 * Text inside OOXML elements such as `<w:t>`. Word escapes all five predefined entities,
 * including quotes and apostrophes in *character data*. `docx.ts` has always done this; keep it
 * so exported files stay byte-identical and apostrophes do not suddenly appear as raw `'`.
 */
export function ooxmlText(text: string): string {
  return replaceEntities(text, { quotes: true, apostrophes: true });
}
