import { describe, expect, it } from "vitest";
import { buildExport } from ".";
import { isHardBreakText } from "./line-break";

const SOURCE = `# Break

First line  
Second line
`;

async function textOf(format: "html" | "latex" | "mediawiki"): Promise<string> {
  const payload = await buildExport({ format, title: "Break", source: SOURCE });
  return String(payload.contents);
}

describe("hard break detection", () => {
  it("recognises whitespace-only text nodes with a newline", () => {
    expect(isHardBreakText("  \n")).toBe(true);
    expect(isHardBreakText(" \n ")).toBe(true);
    expect(isHardBreakText("  ")).toBe(false);
    expect(isHardBreakText("a\nb")).toBe(false);
  });
});

describe("hard breaks across export formats", () => {
  it("HTML emits <br>", async () => {
    expect(await textOf("html")).toContain("First line<br>Second line");
  });

  it("LaTeX emits a line-break command", async () => {
    expect(await textOf("latex")).toContain("First line\\\\Second line");
  });

  it("MediaWiki emits <br/>", async () => {
    expect(await textOf("mediawiki")).toContain("First line<br/>Second line");
  });

  it("Markdown keeps the two-space spelling", async () => {
    const payload = await buildExport({ format: "markdown", title: "Break", source: SOURCE });
    expect(payload.contents).toContain("First line  \nSecond line");
  });
});
