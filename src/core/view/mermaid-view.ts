/**
 * Mermaid rendering primitive (built-in block renderer).
 *
 * The mermaid package is imported dynamically only when a diagram is rendered (so the main
 * bundle stays small). This module only fills one placeholder DOM node; the generic
 * extension-block layer owns state transitions and the source fallback on failure.
 */

/** Render Mermaid source to an SVG string (also used by export). */
export async function renderMermaidSvg(code: string): Promise<string> {
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "default",
    fontFamily: "var(--font-ui)",
  });
  const { svg } = await mermaid.render(
    `vellink-mermaid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    code,
  );
  // Mermaid emits inline `max-width: <natural>px` plus width="100%" with no height. The app's
  // global `svg { width: 17px; height: 17px }` icon rule then shrinks it to 17×17 (inline style
  // beats any stylesheet), so the diagram looks broken. Strip the inline constraint and give
  // the root an explicit aspect ratio; the host CSS owns the final width from here on.
  return normalizeSvg(svg);
}

/** Make a Mermaid SVG render at container width without fighting the app's icon SVG rule. */
export function normalizeSvg(svg: string): string {
  const viewBox = /viewBox\s*=\s*"([^"]+)"/i.exec(svg)?.[1];
  const parts =
    viewBox
      ?.trim()
      .split(/[\s,]+/)
      .map(Number) ?? [];
  const valid = parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0;
  return svg
    .replace(/<svg\b([^>]*)>/i, (_match, attrs: string) => {
      const stripped = attrs
        .replace(/\sstyle\s*=\s*"[^"]*"/gi, "")
        .replace(/\swidth\s*=\s*"[^"]*"/gi, "")
        .replace(/\sheight\s*=\s*"[^"]*"/gi, "");
      // viewBox is "min-x min-y width height" → aspect = width / height (never height / width).
      const ratio = valid ? parts[2] / parts[3] : 1;
      return `<svg${stripped} width="100%" height="auto" style="aspect-ratio:${ratio.toFixed(4)};display:block;max-width:100%">`;
    })
    .trim();
}

/** Render a Mermaid diagram into one extension placeholder; throws on syntax errors. */
export async function renderMermaidInto(host: HTMLElement, code: string): Promise<void> {
  host.innerHTML = await renderMermaidSvg(code);
}
