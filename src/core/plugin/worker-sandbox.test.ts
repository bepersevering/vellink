import { describe, expect, it } from "vitest";
import { PluginTimeoutError } from "./guard";
import {
  replay,
  sandboxRender,
  sandboxValue,
  type SandboxRenderResult,
  type SandboxWorker,
} from "./worker-sandbox";

class FakeWorker implements SandboxWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror?: ((event: unknown) => void) | null;
  terminated = false;
  posted: Array<{ id: number; mode: string; source: string }> = [];

  constructor(private readonly mode: "echo" | "silent" = "echo") {}

  postMessage(data: unknown): void {
    const message = data as { id: number; mode: string; source: string };
    this.posted.push(message);
    if (this.mode === "silent") return;
    setTimeout(() => {
      if (message.mode === "render") {
        this.onmessage?.({
          data: {
            id: message.id,
            state: {
              html: "<b>ok</b>",
              textContent: "",
              attributes: { "data-x": "1" },
              classes: ["ready"],
            },
          },
        });
      } else {
        this.onmessage?.({ data: { id: message.id, value: "data:image/png,x" } });
      }
    }, 0);
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe("worker sandbox", () => {
  it("captures a render result and always terminates the worker", async () => {
    const worker = new FakeWorker();
    const result = await sandboxRender({
      pluginId: "demo",
      source: "function render(host, code) { host.innerHTML = '<b>' + code + '</b>'; }",
      code: "ok",
      ms: 1000,
      factory: () => worker,
    });
    expect(result.html).toBe("<b>ok</b>");
    expect(worker.terminated).toBe(true);
    expect(worker.posted[0].source).toContain("host.innerHTML");
  });

  it("terminates a worker that never answers instead of hanging the UI", async () => {
    const worker = new FakeWorker("silent");
    await expect(
      sandboxRender({
        pluginId: "loop",
        source: "function render() { while (true) {} }",
        code: "x",
        ms: 20,
        factory: () => worker,
      }),
    ).rejects.toBeInstanceOf(PluginTimeoutError);
    expect(worker.terminated).toBe(true);
  });

  it("returns a string value for export functions", async () => {
    const worker = new FakeWorker();
    const value = await sandboxValue({
      pluginId: "demo",
      source: "function svg(code) { return 'data:image/png,' + code; }",
      code: "x",
      ms: 1000,
      factory: () => worker,
    });
    expect(value).toBe("data:image/png,x");
  });

  it("replays captured markup, attributes and classes onto the host", () => {
    const classes: string[] = [];
    const attributes: Record<string, string> = {};
    const host = {
      innerHTML: "",
      setAttribute: (name: string, value: string) => void (attributes[name] = value),
      classList: { add: (name: string) => void classes.push(name) },
    } as unknown as HTMLElement;
    replay(
      host,
      {
        html: "<i>x</i>",
        textContent: "",
        attributes: { title: "t" },
        classes: ["done"],
      } as SandboxRenderResult,
      "fallback",
    );
    expect(host.innerHTML).toBe("<i>x</i>");
    expect(attributes.title).toBe("t");
    expect(classes).toEqual(["done"]);
  });
});
