/**
 * Built-in diagram languages registered through the generic block-renderer extension point.
 *
 * Mermaid and PlantUML are core writing capabilities, not optional integrations — they are
 * always available with zero configuration. But they go through the same `blockRenderers`
 * contribution that plugins use, so the editor schema, serializer, serializer and export
 * pipeline contain no language-specific branches. Adding another built-in language means
 * adding one renderer here, not touching four core modules.
 */

import { svgDataUri } from "../export/diagram-images";
import { globalContributions } from "../plugin/contributions";
import type { BlockRenderer } from "./block-renderers";
import { renderMermaidInto, renderMermaidSvg } from "./mermaid-view";
import {
  DEFAULT_PLANTUML_SERVER,
  normalizePlantUmlServer,
  plantUmlExportDataUri,
  renderPlantUmlInto,
} from "./plantuml-view";

let plantUmlServer = DEFAULT_PLANTUML_SERVER;

/** Keep the built-in PlantUML renderer in sync with the settings panel. */
export function setPlantUmlServer(value: string): void {
  plantUmlServer = normalizePlantUmlServer(value);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const mermaidRenderer: BlockRenderer = {
  lang: "mermaid",
  label: "Mermaid",
  render: (host, code) => renderMermaidInto(host, code),
  // The export pipeline is synchronous; keep the readable source (as before).
  exportHtml: (code) =>
    `<pre class="mermaid-source mermaid-source"><code>${escapeHtml(code)}</code></pre>`,
  exportDataUri: async (code) => svgDataUri(await renderMermaidSvg(code)),
};

const plantUmlRenderer: BlockRenderer = {
  lang: "plantuml",
  label: "PlantUML",
  render: (host, code) => renderPlantUmlInto(host, code, plantUmlServer),
  exportHtml: (code) =>
    `<pre class="mermaid-source plantuml-source"><code>${escapeHtml(code)}</code></pre>`,
  exportDataUri: (code) => plantUmlExportDataUri(plantUmlServer, code),
};

let registered = false;

/** Idempotent: StrictMode double-mount must not register the same contribution twice. */
export function registerBuiltinBlockRenderers(): void {
  if (registered) return;
  registered = true;
  globalContributions.register("builtin", "blockRenderers", "builtin.mermaid", mermaidRenderer);
  globalContributions.register("builtin", "blockRenderers", "builtin.plantuml", plantUmlRenderer);
}
