/**
 * Web Clipper core: turn a copied page into clean Markdown.
 *
 * The browser extension (or the in-app paste path) supplies raw HTML; this module extracts the
 * article body, drops navigation/chrome, resolves relative links against the source URL, then
 * hands off to the same `htmlToMarkdown` converter used by clipboard paste. Keeping the logic
 * pure and DOM-free makes the fidelity rules testable in Node as well as in the WebView.
 */

import { htmlToMarkdown } from "./paste-html";

export interface ClipOptions {
  /** Page URL, used to resolve relative links and images. */
  url?: string;
  /** Prefer this container when several candidates exist. */
  selector?: string;
  /** DOM used by the shared HTML→Markdown converter; defaults to `document` in a browser. */
  doc?: Document;
  /** Return cleaned HTML without converting; useful in non-DOM environments. */
  htmlOnly?: boolean;
}

export interface ClipResult {
  markdown: string;
  /** Cleaned article HTML after chrome stripping and URL resolution. */
  cleanedHtml: string;
  title: string;
  /** True when a semantic container was found; false means we fell back to the whole body. */
  extracted: boolean;
}

const DROP_TAGS = ["script", "style", "nav", "footer", "aside", "form", "iframe", "noscript"];

/** Strip chrome tags and their contents with a tag-stack-free regex pass. */
export function stripChrome(html: string): string {
  let out = html;
  for (const tag of DROP_TAGS) {
    const re = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi");
    out = out.replace(re, "");
  }
  return out;
}

/** Pick the first useful container: caller selector, <article>, <main>, then the whole HTML. */
export function extractArticle(
  html: string,
  selector?: string,
): { html: string; extracted: boolean } {
  if (selector) {
    const byId = new RegExp(
      `<[^>]+id=["']${escapeRe(selector)}["'][^>]*>([\\s\\S]*?)<\\/(?:div|article|main|section)\\s*>`,
      "i",
    ).exec(html);
    if (byId?.[1]) return { html: byId[1], extracted: true };
  }
  for (const tag of ["article", "main"]) {
    const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, "i").exec(html);
    if (match?.[1]) return { html: match[1], extracted: true };
  }
  return { html: stripChrome(html), extracted: false };
}

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Resolve a URL against the page URL without throwing on malformed input. */
export function absoluteUrl(href: string, base?: string): string {
  if (!base) return href;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//") || href.startsWith("#"))
    return href;
  try {
    return new URL(href, base).toString();
  } catch {
    return href;
  }
}

/** Turn relative href/src attributes into absolute ones before conversion. */
export function absolutizeLinks(html: string, base?: string): string {
  if (!base) return html;
  return html.replace(
    /\b(href|src)=("|')([^"']+)\2/gi,
    (_all, attr: string, quote: string, value: string) =>
      `${attr}=${quote}${absoluteUrl(value, base)}${quote}`,
  );
}

/** Extract a page title from <title> or the first heading. */
export function clipTitle(html: string): string {
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  if (title) return title.replace(/<[^>]+>/g, "").trim();
  const heading = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1];
  return heading ? heading.replace(/<[^>]+>/g, "").trim() : "";
}

/** Full clip pipeline. */
export function clipHtml(html: string, options: ClipOptions = {}): ClipResult {
  const article = extractArticle(html, options.selector);
  const cleaned = absolutizeLinks(stripChrome(article.html), options.url);
  const doc = options.doc ?? (typeof document !== "undefined" ? document : undefined);
  const markdown =
    options.htmlOnly || !doc
      ? cleaned
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
      : htmlToMarkdown(cleaned, doc).markdown.trim();
  return {
    markdown,
    cleanedHtml: cleaned,
    title: clipTitle(html),
    extracted: article.extracted,
  };
}
