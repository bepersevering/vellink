/**
 * Built-in diagram languages registered through the generic block-renderer extension point.
 *
 * Mermaid and PlantUML are core writing capabilities, not optional integrations — they are
 * always available with zero configuration. But they go through the same `blockRenderers`
 * contribution that plugins use, so the editor schema, serializer and export pipeline contain
 * no language-specific branches. Adding another built-in language means adding one renderer
 * here, not touching four core modules.
 *
 * Renderers are built *from* a RuntimeConfig: the PlantUML address is read at render time, so
 * changing a setting needs no re-registration, and two editors with different configs resolve
 * different contributions instead of sharing a module-level variable (A7).
 */

import { htmlText } from "../text/escape";
import { svgDataUri } from "../asset";
import { defaultRuntimeConfig, type RuntimeConfig } from "../runtime-config";
import type { ContributionRegistry } from "../plugin/contributions";
import type { BlockRenderer } from "./block-renderers";
import { renderMermaidInto, renderMermaidSvg } from "./mermaid-view";
import { plantUmlExportDataUri, renderPlantUmlInto } from "./plantuml-view";
import { flowToMermaid, seqToMermaid } from "./typora-diagram";

/** `flow` / `seq` fences use the same Mermaid engine after a pure text transform. */
function translatedMermaid(translate: (code: string) => string): BlockRenderer {
  return {
    lang: "",
    render: (host, code) => renderMermaidInto(host, translate(code)),
    exportHtml: (code) =>
      `<pre class="mermaid-source mermaid-source"><code>${htmlText(translate(code))}</code></pre>`,
    exportDataUri: async (code) => svgDataUri(await renderMermaidSvg(translate(code))),
  };
}

function createRenderers(
  config: RuntimeConfig,
): Record<"mermaid" | "flow" | "seq" | "plantuml", BlockRenderer> {
  return {
    mermaid: {
      lang: "mermaid",
      label: "Mermaid",
      render: (host, code) => renderMermaidInto(host, code),
      // The export pipeline is synchronous; keep the readable source (as before).
      exportHtml: (code) =>
        `<pre class="mermaid-source mermaid-source"><code>${htmlText(code)}</code></pre>`,
      exportDataUri: async (code) => svgDataUri(await renderMermaidSvg(code)),
    },
    flow: { ...translatedMermaid(flowToMermaid), lang: "flow", label: "Flowchart" },
    seq: { ...translatedMermaid(seqToMermaid), lang: "seq", label: "Sequence" },
    plantuml: {
      lang: "plantuml",
      label: "PlantUML",
      render: (host, code) => renderPlantUmlInto(host, code, config.plantUmlServer),
      exportHtml: (code) =>
        `<pre class="mermaid-source plantuml-source"><code>${htmlText(code)}</code></pre>`,
      exportDataUri: (code) => plantUmlExportDataUri(config.plantUmlServer, code),
    },
  };
}

/** Idempotent per contribution registry: StrictMode double-mount never duplicates contributions. */
const registered = new WeakSet<ContributionRegistry>();

export function registerBuiltinBlockRenderers(config: RuntimeConfig = defaultRuntimeConfig): void {
  if (registered.has(config.contributions)) return;
  registered.add(config.contributions);
  const renderers = createRenderers(config);
  config.contributions.register("builtin", "blockRenderers", "builtin.mermaid", renderers.mermaid);
  config.contributions.register("builtin", "blockRenderers", "builtin.flow", renderers.flow);
  config.contributions.register("builtin", "blockRenderers", "builtin.seq", renderers.seq);
  config.contributions.register(
    "builtin",
    "blockRenderers",
    "builtin.plantuml",
    renderers.plantuml,
  );
}
