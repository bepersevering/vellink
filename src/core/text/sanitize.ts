/**
 * Minimal HTML sanitiser for untrusted (plugin-produced) markup.
 *
 * The plugin sandbox isolates *execution*, but its render result is replayed into the live
 * WebView. Passing that string to `innerHTML` verbatim turns a third-party renderer into an
 * XSS sink — from there a plugin can read credentials and call Tauri commands. This module
 * keeps only a small formatting subset, with no events, no style, no dangerous URLs and no
 * scripting elements. It is deliberately a whitelist: anything unknown is dropped, not escaped
 * into a visible tag, so a plugin cannot smuggle attributes through malformed markup.
 */

const ALLOWED_TAGS = new Set([
  "p",
  "br",
  "hr",
  "div",
  "span",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "del",
  "code",
  "pre",
  "blockquote",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "sup",
  "sub",
  "small",
]);

/** Only these attributes survive; everything else (including `on*` and `style`) is dropped. */
const ALLOWED_ATTRS = new Set(["title", "data-lang", "align"]);

/**
 * `href` is navigable, so `data:` is never allowed there — SVG data URIs can carry scripts.
 * `src` is embedded, so raster data URIs are fine but `image/svg+xml` is active content too.
 * Keeping two schemes separate is the precondition for closing the SVG-XSS vector (R-001/R-015).
 */
const SAFE_HREF_URL = /^(https?:\/\/|mailto:)/i;
const SAFE_SRC_URL = /^(https?:\/\/|data:image\/(png|jpeg|gif|webp);)/i;

const VOID_TAGS = new Set(["br", "hr"]);

/** Elements whose body must be discarded too, not emitted as visible text. */
const DANGEROUS_TAGS = new Set(["script", "style", "iframe", "object", "embed", "svg", "math"]);

/** Escape text content so markup-looking data from a plugin stays visible but inert. */
function escapeText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(value: string): string {
  return escapeText(value).replace(/'/g, "&#39;");
}

function safeUrl(value: string, attr: "href" | "src"): boolean {
  const trimmed = value.trim().replace(/[\u0000-\u001f]/g, "");
  const relative = trimmed.startsWith("./") || trimmed.startsWith("/");
  if (attr === "href") {
    return SAFE_HREF_URL.test(trimmed) || relative || trimmed.startsWith("#");
  }
  return SAFE_SRC_URL.test(trimmed) || relative;
}

/**
 * Sanitise untrusted HTML to a formatting-only subset.
 *
 * Implements a small tokenizer rather than regex-stripping tags: nested/malformed markup can
 * otherwise hide a `<script>` inside a tag name or attribute. The parser is conservative — on
 * any ambiguity it emits text rather than a tag.
 */
export function sanitizePluginHtml(input: string): string {
  if (!input) return "";
  let out = "";
  let i = 0;
  const openTags: string[] = [];

  while (i < input.length) {
    const lt = input.indexOf("<", i);
    if (lt < 0) {
      out += escapeText(input.slice(i));
      break;
    }
    if (lt > i) out += escapeText(input.slice(i, lt));

    // Comment / declaration: skip conservatively rather than guessing where it ends.
    if (input.startsWith("<!--", lt)) {
      const end = input.indexOf("-->", lt + 4);
      i = end < 0 ? input.length : end + 3;
      continue;
    }

    const gt = input.indexOf(">", lt + 1);
    if (gt < 0) {
      out += escapeText(input.slice(lt));
      break;
    }
    const raw = input.slice(lt + 1, gt).trim();
    i = gt + 1;

    const closing = raw.startsWith("/");
    const name = (closing ? raw.slice(1) : raw).split(/\s|\//)[0].toLowerCase();
    if (DANGEROUS_TAGS.has(name)) {
      // Drop the whole element including its body: script/css bodies are not readable text.
      const end = input.toLowerCase().indexOf(`</${name}`, i);
      if (end >= 0) {
        const after = input.indexOf(">", end);
        i = after < 0 ? input.length : after + 1;
      }
      continue;
    }
    if (!ALLOWED_TAGS.has(name)) {
      // Unknown or malformed: drop the token entirely, keep following text.
      continue;
    }
    if (closing) {
      const at = openTags.lastIndexOf(name);
      if (at >= 0) {
        for (let k = openTags.length - 1; k >= at; k--) out += `</${openTags[k]}>`;
        openTags.length = at;
      }
      continue;
    }

    const attrText = raw.slice(name.length);
    let attrs = "";
    const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/g;
    let match: RegExpExecArray | null;
    while ((match = attrRe.exec(attrText))) {
      const key = match[1].toLowerCase();
      const value = match[2].replace(/^["']|["']$/g, "");
      if (ALLOWED_ATTRS.has(key)) attrs += ` ${key}="${escapeAttr(value)}"`;
      else if ((key === "href" || key === "src") && safeUrl(value, key === "href" ? "href" : "src"))
        attrs += ` ${key}="${escapeAttr(value)}"`;
    }
    // `a` is not in the whitelist on purpose: injected links are the classic credential exfil.
    out += `<${name}${attrs}>`;
    if (!VOID_TAGS.has(name)) openTags.push(name);
  }

  while (openTags.length) out += `</${openTags.pop()}>`;
  return out;
}

/** Sanitize an attribute map from the sandbox (classes are checked separately). */
export function sanitizePluginAttributes(
  attrs: Record<string, string> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(attrs ?? {})) {
    const key = name.toLowerCase();
    if (ALLOWED_ATTRS.has(key)) out[key] = value;
    else if ((key === "href" || key === "src") && safeUrl(value, key === "href" ? "href" : "src"))
      out[key] = value;
  }
  return out;
}

/** Keep only simple CSS class tokens — no spaces, quotes or angle brackets. */
export function sanitizePluginClasses(classes: string[] | undefined): string[] {
  return (classes ?? []).filter((name) => /^[a-zA-Z][-a-zA-Z0-9_]*$/.test(name)).slice(0, 20);
}
