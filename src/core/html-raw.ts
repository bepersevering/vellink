/**
 * Raw-HTML detection and sanitisation for the four constructs Typora accepts without scripting:
 * comments, colour spans, video and iframe.
 *
 * The IR stores the *original* source verbatim (round-trip is lossless). Rendering, however,
 * must never execute arbitrary HTML: only the four whitelisted shapes are emitted, with a
 * sanitised attribute set. Everything else stays inert text in the editor and is omitted from
 * exported HTML.
 */

export type HtmlRawKind = "comment" | "color" | "video" | "iframe";

export interface HtmlRaw {
  kind: HtmlRawKind;
  /** Exact source text, including delimiters. */
  raw: string;
  /** Comment body / colour span text / video source / iframe source. */
  value: string;
  /** Colour value from `style="color:…"` (colour spans only). */
  color?: string;
}

const COLOR_RE = /^<span\s+style\s*=\s*["']?color:\s*([^;"'<>]+)["']?\s*>([\s\S]*?)<\/span>$/i;
const VIDEO_RE = /^<video\s+([^>]*?)\s*>([\s\S]*?)<\/video>$/i;
const IFRAME_RE = /^<iframe\s+([^>]*?)\s*><\/iframe>$/i;
const SRC_ATTR = /\bsrc\s*=\s*["']([^"']+)["']/i;
/** Protocol whitelist: file:, javascript:, data: and protocol-relative URLs are rejected. */
const SAFE_URL = /^(?:https?:\/\/\S+|\/|\.\/|\.\.\/|#|[\w.-]+\.(?:mp4|webm|ogg|ogv|mp3|wav|m4a))$/i;

function safeUrl(value: string): boolean {
  return SAFE_URL.test(value.trim());
}

/** Classify a raw HTML slice. Unknown HTML returns null so callers can leave it as plain text. */
export function classifyHtml(raw: string): HtmlRaw | null {
  const trimmed = raw.trim();
  if (trimmed.startsWith("<!--") && trimmed.endsWith("-->")) {
    return { kind: "comment", raw, value: trimmed.slice(4, -3).trim() };
  }
  const color = COLOR_RE.exec(trimmed);
  if (color) {
    const value = color[2];
    const safeColor = /^(#[0-9a-f]{3,8}|[a-z]+|rgb\([^)]*\))$/i.exec(color[1].trim())?.[0];
    if (!safeColor) return null;
    return { kind: "color", raw, value, color: safeColor };
  }
  const video = VIDEO_RE.exec(trimmed);
  if (video) {
    const src = SRC_ATTR.exec(video[1])?.[1] ?? "";
    if (!safeUrl(src)) return null;
    return { kind: "video", raw, value: src };
  }
  const iframe = IFRAME_RE.exec(trimmed);
  if (iframe) {
    const src = SRC_ATTR.exec(iframe[1])?.[1] ?? "";
    if (!safeUrl(src)) return null;
    return { kind: "iframe", raw, value: src };
  }
  return null;
}

/** Escape a value for safe inclusion in an exported HTML attribute. */
export function htmlAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** Sanitised HTML for export. Comments are invisible; colour spans keep only the colour. */
export function renderRawHtml(raw: HtmlRaw): string {
  switch (raw.kind) {
    case "comment":
      return `<!--${raw.value.replace(/-->/g, "--&gt;")}-->`;
    case "color":
      return `<span style="color:${htmlAttr(raw.color ?? "")}">${htmlAttr(raw.value)}</span>`;
    case "video":
      return `<video src="${htmlAttr(raw.value)}" controls></video>`;
    case "iframe":
      // `allow-scripts` + `allow-same-origin` lets a same-origin frame remove its own sandbox.
      // Keep scripting for embedded players but drop same-origin so the frame stays isolated.
      return `<iframe src="${htmlAttr(raw.value)}" sandbox="allow-scripts" loading="lazy"></iframe>`;
  }
}
