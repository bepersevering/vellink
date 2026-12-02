import { describe, expect, it } from "vitest";
import { parseMarkdown } from "../parser/markdown";
import { buildPMView } from "./mapping";
import { vellinkSchema as schema } from "./schema";

function tableNode(source: string) {
  const doc = buildPMView(parseMarkdown({ source }).ir).doc;
  const rows: ReturnType<typeof schema.nodes.table.create>[] = [];
  doc.descendants((node) => {
    if (node.type.name === "table") rows.push(node);
  });
  const found = rows[0];
  if (!found) throw new Error("no table in document");
  return found;
}

describe("table DOM rendering", () => {
  const source = `| Left | Center | Right | Plain |
| :--- | :---: | ---: | --- |
| a | b | c | d |
`;

  it("carries every column alignment into the DOM as CSS variables", () => {
    const node = tableNode(source);
    const spec = node.type.spec.toDOM!(node) as [string, { style: string }, unknown[]];
    expect(spec[0]).toBe("table");
    expect(spec[1].style).toContain("--col-align-1:left");
    expect(spec[1].style).toContain("--col-align-2:center");
    expect(spec[1].style).toContain("--col-align-3:right");
    expect(spec[1].style).toContain("--col-align-4:left");
  });

  it("keeps the single content hole so ProseMirror can still map cell positions", () => {
    const spec = tableNode(source).type.spec.toDOM!(tableNode(source)) as unknown as unknown[];
    const hole = spec[2] as unknown[];
    expect(hole).toEqual(["tbody", 0]);
  });

  it("omits the style attribute when there is no alignment metadata", () => {
    const node = schema.nodes.table.create({ align: null }, [
      schema.nodes.tableRow.create(null, [schema.nodes.tableCell.create(null, [])]),
    ]);
    const spec = node.type.spec.toDOM!(node) as [string, Record<string, string>];
    expect(spec[1]).toEqual({});
  });
});
