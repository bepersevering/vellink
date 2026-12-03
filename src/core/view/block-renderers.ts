/**
 * Generic bridge between the editor and plugin-provided block renderers.
 *
 * The core knows nothing about any specific diagram language: a plugin declares a
 * `blockRenderers` contribution with a `lang` and a render function, and this module
 * maps fenced code blocks of that language to a ProseMirror atom and fills it in the
 * view layer. All plugin-specific code, settings and strings stay inside the plugin.
 */

import type { Contribution } from "../plugin/contributions";
import { BreakerSet, auditBreaker, withDeadline } from "../plugin/guard";
import { defaultRuntimeConfig, type RuntimeConfig } from "../runtime-config";
import { canSandbox, replay, sandboxRender, sandboxValue } from "../plugin/worker-sandbox";

/** Renderers get two seconds; commands get five (see plugin/runtime.ts). */
const RENDER_TIMEOUT_MS = 2_000;
const EXPORT_TIMEOUT_MS = 5_000;
/** Third-party renderers are sandboxed; first-party built-ins keep their real DOM. */
const breakers = new BreakerSet(3, 30_000);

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
export function findBlockRendererEntry(
  lang: string | null | undefined,
  config: RuntimeConfig = defaultRuntimeConfig,
): Contribution<BlockRenderer | RendererDescriptor> | null {
  if (!lang) return null;
  const wanted = lang.toLowerCase();
  for (const entry of config.contributions.list<BlockRenderer | RendererDescriptor>(
    "blockRenderers",
  )) {
    const value = entry.value as Partial<BlockRenderer> & RendererDescriptor;
    const candidate = value.lang ?? value.type;
    if (candidate?.toLowerCase() !== wanted || typeof value.render !== "function") continue;
    return entry as Contribution<BlockRenderer | RendererDescriptor>;
  }
  return null;
}

export function findBlockRenderer(
  lang: string | null | undefined,
  config: RuntimeConfig = defaultRuntimeConfig,
): BlockRenderer | null {
  return (findBlockRendererEntry(lang, config)?.value as BlockRenderer | undefined) ?? null;
}

/** All active renderers (used by the editor to fill every placeholder after a settings change). */
export function listBlockRenderers(config: RuntimeConfig = defaultRuntimeConfig): BlockRenderer[] {
  const out: BlockRenderer[] = [];
  for (const entry of config.contributions.list<BlockRenderer | RendererDescriptor>(
    "blockRenderers",
  )) {
    const value = entry.value as Partial<BlockRenderer>;
    if (typeof value.render === "function") out.push(value as BlockRenderer);
  }
  return out;
}

/** Render an exported code block through a plugin hook, or return null to keep the default source block. */
export function renderBlockExport(
  lang: string | null | undefined,
  code: string,
  config: RuntimeConfig = defaultRuntimeConfig,
): string | null {
  const renderer = findBlockRenderer(lang, config);
  if (!renderer?.exportHtml) return null;
  // The HTML renderer is synchronous by contract, so a deadline cannot be applied here. The
  // breaker still stops a renderer that keeps throwing; the async paths use real timeouts.
  const breaker = breakers.get(`export:${lang}`);
  if (!breaker.allow()) {
    auditBreaker(`export:${lang}`, breaker.state, "call blocked while circuit open");
    return null;
  }
  try {
    const html = renderer.exportHtml(code) ?? null;
    breaker.recordSuccess();
    return html;
  } catch (error) {
    breaker.recordFailure();
    auditBreaker(`export:${lang}`, breaker.state, String(error));
    return null;
  }
}

/** Resolve a diagram data URI for export; any renderer failure falls back to source. */
export async function resolveDiagramDataUri(
  lang: string,
  code: string,
  config: RuntimeConfig = defaultRuntimeConfig,
): Promise<string | null> {
  const entry = findBlockRendererEntry(lang, config);
  const renderer = entry?.value as BlockRenderer | undefined;
  if (!renderer?.exportDataUri) return null;
  const breaker = breakers.get(`dataUri:${lang}`);
  if (!breaker.allow()) {
    auditBreaker(`dataUri:${lang}`, breaker.state, "call blocked while circuit open");
    return null;
  }
  try {
    const value =
      entry!.pluginId === "builtin" || !canSandbox()
        ? await withDeadline("builtin", "exportDataUri", EXPORT_TIMEOUT_MS, () =>
            renderer.exportDataUri!(code),
          )
        : await sandboxValue({
            pluginId: entry!.pluginId,
            source: renderer.exportDataUri.toString(),
            code,
            ms: EXPORT_TIMEOUT_MS,
          });
    breaker.recordSuccess();
    return value ?? null;
  } catch (error) {
    breaker.recordFailure();
    auditBreaker(`dataUri:${lang}`, breaker.state, String(error));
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
export async function renderExtensionBlocks(
  host: HTMLElement,
  config: RuntimeConfig = defaultRuntimeConfig,
): Promise<void> {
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
      const entry = findBlockRendererEntry(lang, config);
      const renderer = entry?.value as BlockRenderer | undefined;
      if (!renderer) {
        el.textContent = code;
        el.classList.add("extension-error");
        el.setAttribute("data-extension-state", "failed");
        continue;
      }
      const breaker = breakers.get(`render:${lang}`);
      if (!breaker.allow()) {
        auditBreaker(`render:${lang}`, breaker.state, "call blocked while circuit open");
        el.textContent = code;
        el.classList.add("extension-error");
        el.setAttribute("data-extension-state", "failed");
        continue;
      }
      el.setAttribute("data-extension-state", "loading");
      try {
        if (entry!.pluginId === "builtin") {
          // First-party renderers are trusted and already own their failure path: Mermaid renders
          // locally, PlantUML waits on an <img> whose onload/onerror plus the browser's own network
          // timeout decide success. A JS deadline cannot interrupt a sync loop anyway (it would
          // freeze the timer too) and only cut off slow networks — so it has no place here.
          // This used to be a 2s withDeadline shared with plugins; it marked PlantUML as failed
          // on any network slower than 2s while the image kept loading in the background.
          await renderer.render(el, code);
        } else if (canSandbox()) {
          // A synchronous infinite loop in this worker is stopped by terminate(); on the main
          // thread no timer could ever interrupt it.
          const captured = await sandboxRender({
            pluginId: entry!.pluginId,
            source: renderer.render.toString(),
            code,
            ms: RENDER_TIMEOUT_MS,
          });
          replay(el, captured, code);
        } else {
          // Untrusted plugin without Worker isolation: keep a deadline as the last line of
          // defence. It cannot stop a sync loop, but it does bound a hung async renderer.
          await withDeadline(entry!.pluginId, "render", RENDER_TIMEOUT_MS, () =>
            renderer.render(el, code),
          );
        }
        breaker.recordSuccess();
        el.setAttribute("data-extension-state", "ready");
      } catch (error) {
        breaker.recordFailure();
        auditBreaker(`render:${lang}`, breaker.state, String(error));
        el.textContent = code;
        el.classList.add("extension-error");
        el.setAttribute("data-extension-state", "failed");
      }
    }
  } finally {
    rendering = false;
  }
}
