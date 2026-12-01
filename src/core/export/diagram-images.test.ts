import { describe, expect, it } from "vitest";
import { globalContributions } from "../plugin/contributions";
import { resolveDiagramDataUri } from "../view/block-renderers";
import { inlineDiagramBlocks, svgDataUri } from "./diagram-images";

describe("export diagram inlining", () => {
  it("replaces closed diagram fences with image syntax and keeps the rest of the document", async () => {
    const source = [
      "# Notes",
      "",
      "```plantuml",
      "@startuml",
      "A -> B",
      "@enduml",
      "```",
      "",
      "Tail text",
    ].join("\n");
    const output = await inlineDiagramBlocks(source, async (lang, code) => {
      expect(lang).toBe("plantuml");
      expect(code).toContain("A -> B");
      return "data:image/png;base64,AAAA";
    });
    expect(output).toBe(
      ["# Notes", "", "![Diagram](data:image/png;base64,AAAA)", "", "Tail text"].join("\n"),
    );
  });

  it("keeps the original fence when the resolver declines or fails", async () => {
    const fence = "```mermaid\ngraph TD; A-->B;\n```";
    expect(await inlineDiagramBlocks(fence, async () => null)).toBe(fence);
    expect(
      await inlineDiagramBlocks(fence, async () => {
        throw new Error("offline");
      }).catch(() => "thrown"),
    ).toBe(fence);
  });

  it("supports tilde fences and leaves unclosed fences untouched", async () => {
    const closed = "~~~plantuml\nA -> B\n~~~";
    expect(
      await inlineDiagramBlocks(closed, async () => "data:image/png;base64,BBBB"),
    ).toBe("![Diagram](data:image/png;base64,BBBB)");
    const unclosed = "```plantuml\nA -> B";
    expect(await inlineDiagramBlocks(unclosed, async () => "data:image/png;base64,CCCC")).toBe(
      unclosed,
    );
  });

  it("encodes SVG as a safe base64 data URI, including non-ASCII labels", () => {
    const uri = svgDataUri("<svg><text>中文</text></svg>");
    expect(uri.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(uri).not.toContain("<svg");
    expect(Buffer.from(uri.split(",")[1], "base64").toString("utf8")).toContain("中文");
  });

  it("resolves data URIs through the renderer contract and swallows failures", async () => {
    const dispose = globalContributions.register("test-diagram", "blockRenderers", "test.lang", {
      lang: "test-lang",
      render: () => undefined,
      exportDataUri: async (code: string) =>
        code === "bad" ? null : "data:image/png;base64,DDDD",
    });
    try {
      expect(await resolveDiagramDataUri("test-lang", "good")).toBe("data:image/png;base64,DDDD");
      expect(await resolveDiagramDataUri("test-lang", "bad")).toBeNull();
      expect(await resolveDiagramDataUri("missing-lang", "good")).toBeNull();
    } finally {
      dispose();
    }
  });
});
