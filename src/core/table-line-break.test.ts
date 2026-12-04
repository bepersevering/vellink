import { describe, expect, it } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import { parseMarkdown } from "./parser/markdown";
import { buildPMView } from "./view/mapping";
import { serializePM } from "./view/serialize";
import { renderBody } from "./export/html";
import { tableLineBreak } from "./view/table-line-break";
import { cellContentPos } from "./view/table-edit";

const TABLE = "| A | B |\n| --- | --- |\n| x<br>y | z |\n";

describe("table cell line breaks", () => {
  it("parses <br> in a cell into a lineBreak node", () => {
    const { ir } = parseMarkdown({ source: TABLE });
    expect(JSON.stringify(ir)).toContain('"type":"lineBreak"');
    expect(JSON.stringify(ir)).toContain('"raw":"<br>"');
  });

  it("round-trips <br> through the PM view", () => {
    const { ir } = parseMarkdown({ source: TABLE });
    const doc = buildPMView(ir).doc;
    expect(serializePM(doc).markdown).toBe(TABLE);
  });

  it("exports <br> in table cells", () => {
    const { ir } = parseMarkdown({ source: TABLE });
    expect(renderBody(ir)).toContain("x<br>y");
  });

  it("keeps the two-space break outside tables", () => {
    const { ir } = parseMarkdown({ source: "a  \nb\n" });
    const doc = buildPMView(ir).doc;
    expect(serializePM(doc).markdown).toBe("a  \nb\n");
  });

  it("inserts a hard break with Shift+Enter inside a cell", () => {
    const { ir } = parseMarkdown({ source: "| A |\n| --- |\n| abc |\n" });
    const doc = buildPMView(ir).doc;
    let pos = -1;
    doc.descendants((node, at) => {
      if (node.type.name === "table") pos = at;
    });
    const caret = cellContentPos(doc, pos, 1, 0) + 1;
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, caret) });
    let next = state;
    const handled = tableLineBreak(state, (tr) => {
      next = state.apply(tr);
    });
    expect(handled).toBe(true);
    expect(serializePM(next.doc).markdown).toBe("| A |\n| --- |\n| a<br>bc |\n");
  });

  it("does nothing outside a table", () => {
    const { ir } = parseMarkdown({ source: "plain\n" });
    const doc = buildPMView(ir).doc;
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, 1) });
    expect(tableLineBreak(state, () => {})).toBe(false);
  });
});
