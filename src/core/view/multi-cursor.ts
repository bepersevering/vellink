/**
 * Multiple cursors for the ProseMirror surface.
 *
 * ProseMirror owns a single selection, so extra carets are drawn as decorations while edits are
 * applied to all ranges in one transaction (right-to-left, so earlier offsets stay valid). The
 * plugin stores only source positions — no user data — and clears itself whenever the document
 * changes outside the multi-cursor edit, so a stale caret can never point into different text.
 */

import {
  Plugin,
  PluginKey,
  TextSelection,
  type Command,
  type EditorState,
  type Transaction,
} from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

export interface CaretRange {
  from: number;
  to: number;
}

export const multiCursorKey = new PluginKey<CaretRange[]>("vellink-multi-cursor");

/** Find the next occurrence of `word` after `from`, wrapping to the document start. */
export function nextOccurrence(docText: string, word: string, from: number): CaretRange | null {
  if (!word) return null;
  const found = docText.indexOf(word, from);
  const at = found >= 0 ? found : docText.indexOf(word, 0);
  if (at < 0) return null;
  return { from: at, to: at + word.length };
}

/** Word under the current caret/selection, using source offsets from the flat document text. */
export function wordAt(text: string, from: number, to: number): string {
  const start = from === to ? from - 1 : from;
  let a = Math.max(0, start);
  let b = Math.min(text.length, Math.max(to, from));
  while (a > 0 && /[\w\u3400-\u9fff]/.test(text[a - 1])) a--;
  while (b < text.length && /[\w\u3400-\u9fff]/.test(text[b])) b++;
  return text.slice(a, b);
}

/**
 * Replace every range with `text`, back to front, in a single transaction.
 * Ranges must be sorted and non-overlapping; duplicates are ignored.
 */
export function replaceRanges(
  tr: Transaction,
  ranges: readonly CaretRange[],
  text: string,
): Transaction {
  const unique = ranges
    .slice()
    .sort((a, b) => b.from - a.from)
    .filter((range, index, all) => index === 0 || range.from !== all[index - 1].from);
  for (const range of unique) tr.insertText(text, range.from, range.to);
  return tr;
}

/** Plugin that draws the extra carets and keeps them in sync with the document. */
export function multiCursorPlugin(): Plugin<CaretRange[]> {
  return new Plugin<CaretRange[]>({
    key: multiCursorKey,
    state: {
      init: () => [],
      apply(tr, value, _old, next) {
        const updated = tr.getMeta(multiCursorKey) as CaretRange[] | undefined;
        if (updated) return updated;
        if (tr.docChanged) return [];
        // A plain selection move collapses the extras to the primary caret.
        if (tr.selectionSet) return [];
        void next;
        return value;
      },
    },
    props: {
      // Type once, edit every caret. The primary selection is kept as the anchor; extra carets
      // are applied right-to-left so their offsets remain valid within the same transaction.
      handleTextInput(view, from, to, text) {
        const carets = multiCursorKey.getState(view.state);
        if (!carets?.length) return false;
        const ranges = [...carets, { from, to }];
        const tr = replaceRanges(view.state.tr, ranges, text);
        tr.setMeta(multiCursorKey, []);
        view.dispatch(tr);
        return true;
      },
      decorations(state: EditorState) {
        const carets = multiCursorKey.getState(state);
        if (!carets?.length) return null;
        return DecorationSet.create(
          state.doc,
          carets.map((range) =>
            Decoration.widget(
              range.from,
              () => {
                const node = document.createElement("span");
                node.className = "pm-multi-caret";
                node.setAttribute("aria-hidden", "true");
                return node;
              },
              { side: -1 },
            ),
          ),
        );
      },
    },
  });
}

/** Add the next matching word as an extra caret. */
export const selectNextOccurrence: Command = (state, dispatch) => {
  const carets = multiCursorKey.getState(state) ?? [];
  const { from, to } = state.selection;
  const text = state.doc.textBetween(0, state.doc.content.size, "\n", "\n");
  const word = wordAt(text, from, to);
  const existing = [...carets, { from, to }];
  const last = existing[existing.length - 1];
  const hit = nextOccurrence(text, word, last.to);
  if (!hit || existing.some((range) => range.from === hit.from)) return false;
  if (dispatch) {
    const tr = state.tr.setMeta(multiCursorKey, [...carets, hit]);
    tr.setSelection(TextSelection.create(tr.doc, hit.from, hit.to));
    dispatch(tr);
  }
  return true;
};

/** Collapse all extra carets into the primary selection. */
export const clearMultiCursors: Command = (state, dispatch) => {
  if (!multiCursorKey.getState(state)?.length) return false;
  if (dispatch) dispatch(state.tr.setMeta(multiCursorKey, []));
  return true;
};
