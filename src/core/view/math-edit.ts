/** Change an existing inline/block formula atom in one transaction (one undo step). */
import type { Command } from "prosemirror-state";

export function setMathValue(pos: number, value: string): Command {
  return (state, dispatch) => {
    const node = state.doc.nodeAt(pos);
    if (!node) return false;
    if (node.type.name !== "inlineMath" && node.type.name !== "mathBlock") return false;
    if (dispatch) dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, value }));
    return true;
  };
}
