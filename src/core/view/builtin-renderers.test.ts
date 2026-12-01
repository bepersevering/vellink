import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { registerBuiltinBlockRenderers, setPlantUmlServer } from "./builtin-renderers";
import {
  findBlockRenderer,
  listBlockRenderers,
  renderBlockExport,
  renderExtensionBlocks,
  resetExtensionBlocks,
} from "./block-renderers";

registerBuiltinBlockRenderers();

describe("built-in block renderers", () => {
  it("registers both diagram languages through the generic contribution point", () => {
    expect(findBlockRenderer("MERMAID")?.lang).toBe("mermaid");
    expect(findBlockRenderer("plantuml")?.lang).toBe("plantuml");
    expect(
      listBlockRenderers()
        .map((renderer) => renderer.lang)
        .sort(),
    ).toEqual(["mermaid", "plantuml"]);
  });

  it("keeps readable source in export through the renderer hook", () => {
    expect(renderBlockExport("mermaid", "graph TD; A-->B;")).toContain("mermaid-source");
    const plantuml = renderBlockExport("plantuml", "A -> B < C");
    expect(plantuml).toContain("plantuml-source");
    expect(plantuml).toContain("A -&gt; B &lt; C");
    expect(renderBlockExport("unknown-lang", "plain")).toBeNull();
  });

  it("fetches PlantUML as a PNG data URI for export", async () => {
    setPlantUmlServer("https://example.com/plantuml");
    const originalFetch = globalThis.fetch;
    (globalThis as unknown as { fetch: typeof fetch }).fetch = async (input) => {
      expect(String(input)).toContain("/png/");
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    };
    try {
      const uri = await findBlockRenderer("plantuml")!.exportDataUri!("A -> B");
      expect(uri).toContain("data:image/png;base64,");
    } finally {
      (globalThis as unknown as { fetch: typeof fetch }).fetch = originalFetch;
      setPlantUmlServer("");
    }
  });

  it("accepts a self-hosted PlantUML server without re-registering renderers", () => {
    setPlantUmlServer("http://localhost:8080/plantuml");
    expect(listBlockRenderers()).toHaveLength(2);
    setPlantUmlServer("");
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

    await renderExtensionBlocks(host);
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
    await renderExtensionBlocks(host);
    expect(placeholder.getAttribute("data-extension-state")).toBe("failed");
    expect(placeholder.classList.contains("extension-error")).toBe(true);
    expect(placeholder.textContent).toBe(CODE);
  });
});
