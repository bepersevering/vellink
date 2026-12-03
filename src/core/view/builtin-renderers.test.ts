import { parseHTML } from "linkedom";
import { describe, expect, it, vi } from "vitest";
import { createRegistry } from "../command/registry";
import { EventBus } from "../event/bus";
import { ContributionRegistry } from "../plugin/contributions";
import { createRuntimeConfig, type RuntimeConfig } from "../runtime-config";
import { createMemoryCredentialStore } from "../vfs/credentials";
import { DEFAULT_PLANTUML_SERVER } from "./plantuml-view";
import { registerBuiltinBlockRenderers } from "./builtin-renderers";
import {
  findBlockRenderer,
  listBlockRenderers,
  renderBlockExport,
  renderExtensionBlocks,
  resetExtensionBlocks,
} from "./block-renderers";

function config(): RuntimeConfig {
  return createRuntimeConfig({
    commandRegistry: createRegistry(),
    eventBus: new EventBus(),
    contributions: new ContributionRegistry(),
    getStore: () => null,
    notify: () => undefined,
    credentialStore: createMemoryCredentialStore(),
  });
}

const runtime = config();
registerBuiltinBlockRenderers(runtime);

describe("built-in block renderers", () => {
  it("registers all diagram languages through the generic contribution point", () => {
    expect(findBlockRenderer("MERMAID", runtime)?.lang).toBe("mermaid");
    expect(findBlockRenderer("plantuml", runtime)?.lang).toBe("plantuml");
    expect(findBlockRenderer("FLOW", runtime)?.lang).toBe("flow");
    expect(findBlockRenderer("seq", runtime)?.lang).toBe("seq");
    expect(
      listBlockRenderers(runtime)
        .map((renderer) => renderer.lang)
        .sort(),
    ).toEqual(["flow", "mermaid", "plantuml", "seq"]);
  });

  it("transpiles flow / seq fences before handing them to Mermaid", () => {
    const flow = renderBlockExport("flow", "st=>start: Begin\nst->e", runtime) ?? "";
    expect(flow).toContain("st([&quot;Begin&quot;])");
    expect(flow).not.toContain("=>start");

    const seq = renderBlockExport("seq", "Alice->Bob: Hi", runtime) ?? "";
    expect(seq).toContain("Alice-&gt;&gt;Bob: Hi");
  });

  it("keeps readable source in export through the renderer hook", () => {
    expect(renderBlockExport("mermaid", "graph TD; A-->B;", runtime)).toContain("mermaid-source");
    const plantuml = renderBlockExport("plantuml", "A -> B < C", runtime);
    expect(plantuml).toContain("plantuml-source");
    expect(plantuml).toContain("A -&gt; B &lt; C");
    expect(renderBlockExport("unknown-lang", "plain", runtime)).toBeNull();
  });

  it("fetches PlantUML as a PNG data URI for export", async () => {
    runtime.plantUmlServer = "https://example.com/plantuml";
    const originalFetch = globalThis.fetch;
    (globalThis as unknown as { fetch: typeof fetch }).fetch = async (input) => {
      expect(String(input)).toContain("/png/");
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    };
    try {
      const uri = await findBlockRenderer("plantuml", runtime)!.exportDataUri!("A -> B");
      expect(uri).toContain("data:image/png;base64,");
    } finally {
      (globalThis as unknown as { fetch: typeof fetch }).fetch = originalFetch;
      runtime.plantUmlServer = DEFAULT_PLANTUML_SERVER;
    }
  });

  it("accepts a self-hosted PlantUML server without re-registering renderers", () => {
    runtime.plantUmlServer = "http://localhost:8080/plantuml";
    expect(listBlockRenderers(runtime)).toHaveLength(4);
    runtime.plantUmlServer = DEFAULT_PLANTUML_SERVER;
  });

  it("generic layer fills extensions and falls back to source on failure", async () => {
    const CODE = "@startuml\nA -> B\n@enduml";
    const { document } = parseHTML(
      `<div id="host"><div data-extension-block="plantuml" data-extension-code="${CODE}" data-extension-state="pending"></div></div>`,
    );
    const host = document.getElementById("host") as unknown as HTMLElement;
    const placeholder = host.querySelector("div[data-extension-block]")!;

    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    (globalThis as unknown as { Image: unknown }).Image = FakeImage;

    await renderExtensionBlocks(host, runtime);
    expect(placeholder.getAttribute("data-extension-state")).toBe("ready");
    expect(placeholder.querySelector("img")).not.toBeNull();

    class FailingImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    (globalThis as unknown as { Image: unknown }).Image = FailingImage;
    resetExtensionBlocks(host);
    await renderExtensionBlocks(host, runtime);
    expect(placeholder.getAttribute("data-extension-state")).toBe("failed");
    expect(placeholder.classList.contains("extension-error")).toBe(true);
    expect(placeholder.textContent).toBe(CODE);
  });
});

describe("built-in renderers are exempt from the plugin deadline", () => {
  it("lets a slow built-in render finish past the 2s plugin timeout", async () => {
    // The generic layer used to wrap built-ins in the same 2s deadline as plugins, which
    // marked slow-network PlantUML diagrams as failed. Fake timers let us prove the built-in
    // path waits for the renderer's own promise instead of racing a deadline.
    const slow = config();
    slow.contributions.register("builtin", "blockRenderers", "builtin.slow", {
      lang: "slow",
      render: async (host: HTMLElement) => {
        await new Promise((resolve) => setTimeout(resolve, 2_500));
        host.textContent = "done";
      },
    });
    const { document } = parseHTML(
      '<div id="host"><div data-extension-block="slow" data-extension-code="x" data-extension-state="pending"></div></div>',
    );
    const host = document.getElementById("host") as unknown as HTMLElement;
    const placeholder = host.querySelector("div[data-extension-block]")!;

    vi.useFakeTimers();
    try {
      const pending = renderExtensionBlocks(host, slow);
      await vi.advanceTimersByTimeAsync(2_600);
      await pending;
      expect(placeholder.getAttribute("data-extension-state")).toBe("ready");
      expect(placeholder.textContent).toBe("done");
    } finally {
      vi.useRealTimers();
    }
  });
});
