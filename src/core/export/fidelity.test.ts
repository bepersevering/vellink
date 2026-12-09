/**
 * Cross-format fidelity regression: one document, three easy-to-lose constructs.
 *
 * A hard break, a footnote body and a link must survive every text-based export. Binary
 * containers (DOCX/ODT/EPUB) have their own structural tests; this suite guards the common
 * IR→text pipeline so a future refactor cannot silently drop one of them in a single format.
 */

import { describe, expect, it } from "vitest";
import { buildExport } from ".";

const SOURCE = `# Field notes

First line with a [reference](https://example.com/paper) and a hard break after it.  
Second line cites a claim[^note].

[^note]: The footnote carries the actual explanation, not just its label.
`;

type TextFormat = "markdown" | "html" | "latex" | "mediawiki";

async function exportText(format: TextFormat): Promise<string> {
  const payload = await buildExport({ format, title: "Field notes", source: SOURCE });
  return String(payload.contents);
}

describe("cross-format fidelity", () => {
  it("keeps the hard break in every text format", async () => {
    expect(await exportText("markdown")).toMatch(/break after it\.  \nSecond line/);
    expect(await exportText("html")).toContain("break after it.<br>");
    expect(await exportText("latex")).toContain("and a hard break after it.\\\\Second line");
    expect(await exportText("mediawiki")).toContain("break after it.<br/>Second line");
  });

  it("keeps the link in every text format", async () => {
    expect(await exportText("markdown")).toContain("[reference](https://example.com/paper)");
    expect(await exportText("html")).toContain('href="https://example.com/paper"');
    expect(await exportText("latex")).toContain("\\href{https://example.com/paper}{reference}");
    expect(await exportText("mediawiki")).toContain("[https://example.com/paper reference]");
  });

  it("keeps the footnote body in every text format", async () => {
    const html = await exportText("html");
    expect(html).toContain("The footnote carries the actual explanation");
    expect(html).toContain('id="fn-note"');
    expect(await exportText("latex")).toContain(
      "\\footnote{The footnote carries the actual explanation, not just its label.}",
    );
    expect(await exportText("mediawiki")).toContain(
      "<ref>The footnote carries the actual explanation, not just its label.</ref>",
    );
    // Markdown keeps the definition verbatim — the source is already the canonical form.
    expect(await exportText("markdown")).toContain("[^note]: The footnote carries");
  });

  it("does not substitute the label where the body belongs", async () => {
    for (const format of ["latex", "mediawiki"] as const) {
      const text = await exportText(format);
      expect(text).not.toContain("\\footnote{note}");
      expect(text).not.toContain("<ref>note</ref>");
    }
  });
});
