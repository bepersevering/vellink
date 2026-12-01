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
    theme: "neutral",
    fontFamily: "var(--font-ui)",
  });
  const { svg } = await mermaid.render(
    `vellink-mermaid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    code,
  );
  return svg;
}

/** Render a Mermaid diagram into one extension placeholder; throws on syntax errors. */
export async function renderMermaidInto(host: HTMLElement, code: string): Promise<void> {
  host.innerHTML = await renderMermaidSvg(code);
}
