/**
 * Generic bridge between the editor and plugin-provided block renderers.
 *
 * The core knows nothing about any specific diagram language: a plugin declares a
 * `blockRenderers` contribution with a `lang` and a render function, and this module
 * maps fenced code blocks of that language to a ProseMirror atom and fills it in the
 * view layer. All plugin-specific code, settings and strings stay inside the plugin.
 */

import { globalContributions } from "../plugin/contributions";

export interface BlockRenderer {
  /** Fence language, e.g. "plantuml". Compared case-insensitively. */
  lang: string;
  label?: string;
  /** Fill the pending placeholder DOM with the rendered result. */
  render(host: HTMLElement, code: string): Promise<void> | void;
  /** Optional synchronous export rendering; null/undefined falls back to plain source. */
  exportHtml?(code: string): string | null | undefined;
  /** Optional async data URI for export; used to inline diagrams as images. */
  exportDataUri?(code: string): Promise<string | null>;
}

interface RendererDescriptor {
  type?: string;
  lang?: string;
}

let rendering = false;

/** Resolve a renderer by fence language; manifest descriptors without `render` are skipped. */
export function findBlockRenderer(lang: string | null | undefined): BlockRenderer | null {
  if (!lang) return null;
  const wanted = lang.toLowerCase();
  for (const entry of globalContributions.list<BlockRenderer | RendererDescriptor>(
    "blockRenderers",
  )) {
    const value = entry.value as Partial<BlockRenderer> & RendererDescriptor;
    const candidate = value.lang ?? value.type;
    if (candidate?.toLowerCase() !== wanted || typeof value.render !== "function") continue;
    return value as BlockRenderer;
  }
  return null;
}

/** All active renderers (used by the editor to fill every placeholder after a settings change). */
export function listBlockRenderers(): BlockRenderer[] {
  const out: BlockRenderer[] = [];
  for (const entry of globalContributions.list<BlockRenderer | RendererDescriptor>(
    "blockRenderers",
  )) {
    const value = entry.value as Partial<BlockRenderer>;
    if (typeof value.render === "function") out.push(value as BlockRenderer);
  }
  return out;
}

/** Render an exported code block through a plugin hook, or return null to keep the default source block. */
export function renderBlockExport(lang: string | null | undefined, code: string): string | null {
  const renderer = findBlockRenderer(lang);
  if (!renderer?.exportHtml) return null;
  return renderer.exportHtml(code) ?? null;
}

/** Resolve a diagram data URI for export; any renderer failure falls back to source. */
export async function resolveDiagramDataUri(lang: string, code: string): Promise<string | null> {
  const renderer = findBlockRenderer(lang);
  if (!renderer?.exportDataUri) return null;
  try {
    return (await renderer.exportDataUri(code)) ?? null;
  } catch {
    return null;
  }
}

/** Mark all placeholders pending again (called when plugin settings change). */
export function resetExtensionBlocks(host: HTMLElement): void {
  for (const el of host.querySelectorAll<HTMLElement>("div[data-extension-block]")) {
    el.classList.remove("extension-error");
    el.setAttribute("data-extension-state", "pending");
  }
}

/** Fill pending placeholders in a container; failure always leaves readable source behind. */
export async function renderExtensionBlocks(host: HTMLElement): Promise<void> {
  if (rendering) return;
  const nodes = Array.from(
    host.querySelectorAll<HTMLElement>('div[data-extension-block][data-extension-state="pending"]'),
  );
  if (!nodes.length) return;
  rendering = true;
  try {
    for (const el of nodes) {
      const lang = el.getAttribute("data-extension-block") ?? "";
      const code = el.getAttribute("data-extension-code") ?? "";
      const renderer = findBlockRenderer(lang);
      if (!renderer) {
        el.textContent = code;
        el.classList.add("extension-error");
        el.setAttribute("data-extension-state", "failed");
        continue;
      }
      el.setAttribute("data-extension-state", "loading");
      try {
        await renderer.render(el, code);
        el.setAttribute("data-extension-state", "ready");
      } catch {
        el.textContent = code;
        el.classList.add("extension-error");
        el.setAttribute("data-extension-state", "failed");
      }
    }
  } finally {
    rendering = false;
  }
}
