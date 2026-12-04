/**
 * Small text-editing commands that the ProseMirror base keymap does not provide:
 * word deletion and "select the run with the same inline style".
 *
 * Both operate on the current textblock and go through a normal PM transaction,
 * so they share the document's single undo stack with typing and menu formats.
 */
import { type Command, TextSelection } from "prosemirror-state";
import { deleteSelection } from "prosemirror-commands";

const WORD_CHAR = /[\p{L}\p{N}_]/u;
const SPACE_CHAR = /\s/u;

/**
 * Delete the word under/next to the caret. An existing selection is deleted first.
 * Whitespace between the caret and the word is consumed with it, matching Typora.
 */
export function deleteWord(direction: -1 | 1): Command {
  return (state, dispatch) => {
    if (!state.selection.empty) return deleteSelection(state, dispatch);
    const { $from } = state.selection;
    if (!$from.parent.isTextblock) return false;

    if (direction === -1) {
      const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
      let end = before.length;
      while (end > 0 && SPACE_CHAR.test(before[end - 1])) end -= 1;
      let start = end;
      while (start > 0 && WORD_CHAR.test(before[start - 1])) start -= 1;
      if (start === before.length) return false;
      if (dispatch) {
        const from = $from.start() + start;
        const to = $from.start() + before.length;
        dispatch(state.tr.delete(from, to).scrollIntoView());
      }
      return true;
    }

    const after = $from.parent.textBetween(
      $from.parentOffset,
      $from.parent.content.size,
      undefined,
      "\ufffc",
    );
    let start = 0;
    while (start < after.length && SPACE_CHAR.test(after[start])) start += 1;
    let end = start;
    while (end < after.length && WORD_CHAR.test(after[end])) end += 1;
    if (end === start) return false;
    if (dispatch) {
      const from = $from.pos;
      const to = from + end;
      dispatch(state.tr.delete(from, to).scrollIntoView());
    }
    return true;
  };
}

/** Stable identity for an inline node's type + marks, used to find a style run. */
function nodeSignature(node: {
  type: { name: string };
  marks: readonly { type: { name: string }; attrs: Record<string, unknown> }[];
}): string {
  const marks = node.marks
    .map((mark) => `${mark.type.name}:${JSON.stringify(mark.attrs)}`)
    .sort()
    .join(",");
  return `${node.type.name}|${marks}`;
}

/**
 * Select the contiguous run of inline nodes sharing the caret's type and marks.
 * Plain text selects the plain-text run; bold selects the bold run, and so on.
 */
export const selectStyleRange: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock) return false;
  const parent = $from.parent;
  const anchor = $from.nodeBefore ?? $from.nodeAfter;
  if (!anchor) return false;
  const signature = nodeSignature(anchor);
  const caretIndex = $from.index();
  const count = parent.childCount;

  let first = caretIndex;
  while (first > 0 && nodeSignature(parent.child(first - 1)) === signature) first -= 1;
  let last = caretIndex;
  while (last < count - 1 && nodeSignature(parent.child(last + 1)) === signature) last += 1;

  let from = $from.start();
  for (let i = 0; i < first; i += 1) from += parent.child(i).nodeSize;
  let to = from;
  for (let i = first; i <= last; i += 1) to += parent.child(i).nodeSize;
  if (from === to) return false;

  if (dispatch) {
    dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
  }
  return true;
};

/** Keymap bindings shared by the editor; PM's base keymap joins to block start instead. */
export const wordDeleteKeymap = {
  "Mod-Backspace": deleteWord(-1),
  "Alt-Backspace": deleteWord(-1),
  "Mod-Delete": deleteWord(1),
  "Alt-Delete": deleteWord(1),
};
