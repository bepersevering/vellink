/**
 * Table editing commands: insert / delete rows and columns, set column alignment.
 *
 * Every command rebuilds the whole table node and replaces it in one transaction, so a single
 * undo step covers "insert a row and put the caret in it". Alignment lives on the table's
 * `align` attr because that is exactly what the markdown delimiter row (`:---:`) encodes, so
 * the change round-trips through save without any extra metadata.
 *
 * Not implemented on purpose: per-cell line breaks. GFM rows are one line each; a `<br>` would
 * need an inline break node in the IR (mapping, serialization and export all pay for it), so
 * the toolbar refuses rather than writing something that would not survive a reload.
 */

import type { Node as PMNode } from "prosemirror-model";
import { TextSelection, type Command, type EditorState } from "prosemirror-state";
import { vellinkSchema as S } from "./schema";
import { tableLocation } from "./table-move";

export type TableAlign = "left" | "center" | "right" | null;

export type TableAction =
  | "row-before"
  | "row-after"
  | "row-delete"
  | "col-before"
  | "col-after"
  | "col-delete"
  | "align-left"
  | "align-center"
  | "align-right"
  | "align-none";

/** Cells of a table as plain arrays, so commands can splice without touching PM internals. */
function readRows(table: PMNode): PMNode[][] {
  const rows: PMNode[][] = [];
  table.forEach((row) => {
    const cells: PMNode[] = [];
    row.forEach((cell) => cells.push(cell));
    rows.push(cells);
  });
  return rows;
}

function readAlign(table: PMNode): TableAlign[] {
  const raw = (table.attrs.align ?? []) as Array<TableAlign | undefined>;
  return raw.map((value) => value ?? null);
}

function buildTable(rows: PMNode[][], align: TableAlign[]): PMNode {
  const columns = Math.max(...rows.map((cells) => cells.length));
  const normalizedAlign = Array.from({ length: columns }, (_, index) => align[index] ?? null);
  return S.nodes.table.create(
    { align: normalizedAlign },
    rows.map((cells) => S.nodes.tableRow.create(null, cells)),
  );
}

/** Position just inside the (row, column) cell of the table starting at `tablePos`. */
export function cellContentPos(
  doc: PMNode,
  tablePos: number,
  rowIndex: number,
  colIndex: number,
): number {
  const table = doc.nodeAt(tablePos);
  if (!table) return tablePos + 1;
  const row = Math.max(0, Math.min(rowIndex, table.childCount - 1));
  let pos = tablePos + 1;
  for (let i = 0; i < row; i++) pos += table.child(i).nodeSize;
  const rowNode = table.child(row);
  const column = Math.max(0, Math.min(colIndex, rowNode.childCount - 1));
  pos += 1;
  for (let i = 0; i < column; i++) pos += rowNode.child(i).nodeSize;
  return pos + 1;
}

function emptyCell(): PMNode {
  return S.nodes.tableCell.create(null, []);
}

/** One command for every toolbar action, so the UI and the palette share one code path. */
export function tableCommand(action: TableAction): Command {
  return (state, dispatch) => {
    const location = tableLocation(state.doc, state.selection.from);
    if (!location) return false;
    const { table, tablePos, rowIndex, colIndex } = location;
    const rows = readRows(table);
    const align = readAlign(table);
    let caretRow = rowIndex;
    let caretCol = colIndex;

    switch (action) {
      case "row-before":
        rows.splice(
          rowIndex,
          0,
          Array.from({ length: rows[0].length }, () => emptyCell()),
        );
        caretRow = rowIndex;
        break;
      case "row-after":
        rows.splice(
          rowIndex + 1,
          0,
          Array.from({ length: rows[0].length }, () => emptyCell()),
        );
        caretRow = rowIndex + 1;
        break;
      case "row-delete":
        if (rows.length <= 1) return false;
        rows.splice(rowIndex, 1);
        caretRow = Math.max(0, rowIndex - 1);
        break;
      case "col-before":
        rows.forEach((cells) => cells.splice(colIndex, 0, emptyCell()));
        align.splice(colIndex, 0, null);
        break;
      case "col-after":
        rows.forEach((cells) => cells.splice(colIndex + 1, 0, emptyCell()));
        align.splice(colIndex + 1, 0, null);
        caretCol = colIndex + 1;
        break;
      case "col-delete":
        if (rows[0].length <= 1) return false;
        rows.forEach((cells) => cells.splice(colIndex, 1));
        align.splice(colIndex, 1);
        caretCol = Math.max(0, colIndex - 1);
        break;
      case "align-left":
      case "align-center":
      case "align-right":
      case "align-none": {
        const value: TableAlign =
          action === "align-left"
            ? "left"
            : action === "align-center"
              ? "center"
              : action === "align-right"
                ? "right"
                : null;
        align[colIndex] = value;
        break;
      }
      default:
        return false;
    }

    if (!dispatch) return true;
    const next = buildTable(rows, align);
    const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, next);
    // Keep the caret inside the table after the rebuild; near() snaps to the nearest text position.
    const caret = cellContentPos(tr.doc, tablePos, caretRow, caretCol);
    tr.setSelection(TextSelection.near(tr.doc.resolve(caret)));
    dispatch(tr);
    return true;
  };
}

/**
 * Tab / Shift-Tab navigation inside a table. The target cell's content is selected so typing
 * replaces it (Typora behaviour). In the last cell of the last row, Tab appends a row first;
 * the append and the caret move are one transaction, hence one undo step.
 *
 * Outside a table the command returns false so list indent / the base keymap still get Tab.
 */
export function tableTab(direction: 1 | -1): Command {
  return (state, dispatch) => {
    const location = tableLocation(state.doc, state.selection.from);
    if (!location) return false;
    const { table, tablePos, rowIndex, colIndex } = location;
    const rows = readRows(table);
    let row = rowIndex;
    let col = colIndex;
    let appended: PMNode | null = null;

    if (direction === 1) {
      if (col + 1 < rows[row].length) {
        col += 1;
      } else if (row + 1 < rows.length) {
        row += 1;
        col = 0;
      } else {
        appended = buildTable(
          [...rows, Array.from({ length: rows[0].length }, () => emptyCell())],
          readAlign(table),
        );
        row = rows.length;
        col = 0;
      }
    } else if (col > 0) {
      col -= 1;
    } else if (row > 0) {
      row -= 1;
      col = rows[row].length - 1;
    } else {
      return false;
    }

    if (!dispatch) return true;
    const tr = state.tr;
    if (appended) tr.replaceWith(tablePos, tablePos + table.nodeSize, appended);
    const from = cellContentPos(tr.doc, tablePos, row, col);
    const cell = tr.doc.nodeAt(from - 1);
    const to = cell ? from + cell.content.size : from;
    tr.setSelection(TextSelection.create(tr.doc, from, to)).scrollIntoView();
    dispatch(tr);
    return true;
  };
}

/** Current column alignment, for highlighting the active toolbar button. */
export function columnAlign(state: EditorState): TableAlign {
  const location = tableLocation(state.doc, state.selection.from);
  if (!location) return null;
  return readAlign(location.table)[location.colIndex] ?? null;
}

/** Whether the caret sits inside a table (drives the toolbar visibility). */
export function inTable(doc: PMNode, pos: number): boolean {
  return tableLocation(doc, pos) !== null;
}
