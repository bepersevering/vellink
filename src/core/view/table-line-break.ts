/**
 * Shift+Enter inside a table cell inserts a hard break (`<br>` in the Markdown source).
 *
 * GFM table rows are one line each, so a normal Enter would either split the table or be
 * swallowed. The existing `hardBreak` PM node is reused; the serializer emits `<br>` only in
 * table cells and keeps the usual two-space break everywhere else.
 */

import type { Command } from "prosemirror-state";
import { tableLocation } from "./table-move";

export const tableLineBreak: Command = (state, dispatch) => {
  if (!tableLocation(state.doc, state.selection.from) || !state.selection.empty) return false;
  if (dispatch) {
    const tr = state.tr.replaceSelectionWith(state.schema.nodes.hardBreak.create());
    tr.scrollIntoView();
    dispatch(tr);
  }
  return true;
};
