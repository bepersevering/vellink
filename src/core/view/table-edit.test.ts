import { describe, expect, it } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import { parseMarkdown } from "../parser/markdown";
import { buildPMView } from "./mapping";
import { serializePM } from "./serialize";
import { cellContentPos, columnAlign, inTable, tableCommand, type TableAction } from "./table-edit";

const TABLE = `| 名称 | 数量 |
| --- | ---: |
| 甲 | 1 |
| 乙 | 2 |
`;

function stateFor(source: string, row = 1, col = 0) {
  const doc = buildPMView(parseMarkdown({ source }).ir).doc;
  const tablePos = findTable(doc);
  const pos = cellContentPos(doc, tablePos, row, col);
  return EditorState.create({ doc, selection: TextSelection.near(doc.resolve(pos)) });
}

function findTable(doc: ReturnType<typeof buildPMView>["doc"]): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found === -1 && node.type.name === "table") found = pos;
  });
  return found;
}

function run(state: EditorState, action: TableAction): { state: EditorState; handled: boolean } {
  let next = state;
  const handled = tableCommand(action)(state, (tr) => {
    next = state.apply(tr);
  });
  return { state: next, handled };
}

describe("table detection", () => {
  it("reports the caret inside a table", () => {
    const state = stateFor(TABLE);
    expect(inTable(state.doc, state.selection.from)).toBe(true);
  });

  it("reports the caret outside a table", () => {
    const doc = buildPMView(parseMarkdown({ source: "普通段落\n" }).ir).doc;
    expect(inTable(doc, 1)).toBe(false);
  });
});

describe("rows", () => {
  it("inserts a row below the caret and leaves it empty", () => {
    const { state, handled } = run(stateFor(TABLE), "row-after");
    expect(handled).toBe(true);
    const markdown = serializePM(state.doc).markdown;
    expect(markdown).toBe(`| 名称 | 数量 |
| --- | ---: |
| 甲 | 1 |
|  |  |
| 乙 | 2 |
`);
    // Caret sits in the new empty row
    expect(state.selection.$from.parent.textContent).toBe("");
  });

  it("inserts a row above the caret", () => {
    const { state } = run(stateFor(TABLE, 2, 0), "row-before");
    const lines = serializePM(state.doc).markdown.split("\n");
    expect(lines[3]).toBe("|  |  |");
  });

  it("deletes the current row", () => {
    const { state } = run(stateFor(TABLE, 1, 0), "row-delete");
    expect(serializePM(state.doc).markdown).toBe(`| 名称 | 数量 |
| --- | ---: |
| 乙 | 2 |
`);
  });

  it("refuses to delete the last row", () => {
    const state = stateFor("| a |\n| --- |\n");
    expect(run(state, "row-delete").handled).toBe(false);
  });

  it("keeps deleting until only one row is left, then refuses", () => {
    let state = stateFor(TABLE, 1, 0);
    state = run(state, "row-delete").state; // header + 乙
    // Deleting the header promotes the next row, exactly like editing the source would
    state = run(state, "row-delete").state;
    expect(serializePM(state.doc).markdown).toBe("| 乙 | 2 |\n| --- | ---: |\n");
    expect(run(state, "row-delete").handled).toBe(false);
  });
});

describe("columns", () => {
  it("inserts a column before the caret", () => {
    const { state } = run(stateFor(TABLE, 1, 1), "col-before");
    expect(serializePM(state.doc).markdown).toBe(`| 名称 |  | 数量 |
| --- | --- | ---: |
| 甲 |  | 1 |
| 乙 |  | 2 |
`);
  });

  it("inserts a column after the caret", () => {
    const { state } = run(stateFor(TABLE, 1, 1), "col-after");
    expect(serializePM(state.doc).markdown.split("\n")[0]).toBe("| 名称 | 数量 |  |");
  });

  it("deletes the current column and its alignment", () => {
    const { state } = run(stateFor(TABLE, 1, 1), "col-delete");
    expect(serializePM(state.doc).markdown).toBe(`| 名称 |
| --- |
| 甲 |
| 乙 |
`);
  });

  it("refuses to delete the last column", () => {
    expect(run(stateFor("| a |\n| --- |\n"), "col-delete").handled).toBe(false);
  });
});

describe("alignment", () => {
  it("sets and clears the column alignment", () => {
    const centered = run(stateFor(TABLE, 1, 0), "align-center").state;
    expect(serializePM(centered.doc).markdown.split("\n")[1]).toBe("| :---: | ---: |");
    expect(columnAlign(centered)).toBe("center");

    const cleared = run(centered, "align-none").state;
    expect(serializePM(cleared.doc).markdown.split("\n")[1]).toBe("| --- | ---: |");
    expect(columnAlign(cleared)).toBeNull();
  });

  it("does nothing outside a table", () => {
    const doc = buildPMView(parseMarkdown({ source: "普通段落\n" }).ir).doc;
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, 1) });
    expect(tableCommand("row-after")(state, () => {})).toBe(false);
  });
});
