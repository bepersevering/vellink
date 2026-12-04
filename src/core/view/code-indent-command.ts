/**
 * Real indentation inside WYSIWYG code blocks.
 *
 * The block is a `text*` node (the Markdown fence is metadata, not content), so Enter must
 * insert a newline *and* the language-aware prefix itself: the base keymap only splits text.
 * Tab/Shift+Tab indent a whole selected range in one transaction, so one undo step restores it.
 *
 * Node types are matched by name rather than importing schema.ts: that module is one import
 * away from the architecture's fan-in ceiling, and these commands need no node constructors.
 */

import type { Command } from "prosemirror-state";
import { TextSelection } from "prosemirror-state";
import { indentLines, indentStyle, nextLineIndent } from "../code-indent";

function codeBlockAt(state: Parameters<Command>[0]) {
  const { $from } = state.selection;
  return $from.parent.type.name === "codeBlock" ? $from : null;
}

/** Enter inside a code block: newline plus the indent the language calls for. */
export const codeBlockEnter: Command = (state, dispatch) => {
  const $from = codeBlockAt(state);
  if (!$from || !state.selection.empty) return false;
  const block = $from.parent;
  const before = block.textBetween(0, $from.parentOffset, "\n");
  const lines = block.textContent.split("\n");
  const lineIndex = before.split("\n").length - 1;
  const indent = nextLineIndent(lines, lineIndex, indentStyle(block.attrs.lang));
  if (dispatch) {
    const tr = state.tr.insertText(`\n${indent}`, $from.pos);
    tr.setSelection(TextSelection.near(tr.doc.resolve($from.pos + 1 + indent.length)));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

/** Tab / Shift+Tab inside a code block: insert one level, or indent the selected lines. */
export function codeBlockIndent(outdent: boolean): Command {
  return (state, dispatch) => {
    const $from = codeBlockAt(state);
    if (!$from) return false;
    const { from, to, empty } = state.selection;
    const blockStart = $from.start();
    const text = $from.parent.textContent;
    const lines = text.split("\n");
    const lineInfo = (offset: number) => {
      let line = 0;
      let lineStart = 0;
      for (let cursor = 0; cursor < text.length && cursor < offset; cursor += 1) {
        if (text[cursor] === "\n") {
          line += 1;
          lineStart = cursor + 1;
        }
      }
      return { line, lineStart, intra: offset - lineStart };
    };

    if (empty) {
      const { line, lineStart, intra } = lineInfo(from - blockStart);
      const current = lines[line] ?? "";
      if (outdent) {
        // Only remove a level when the caret sits after that level's worth of leading space.
        const indent = /^[\t ]*/.exec(current)?.[0] ?? "";
        if (intra < indent.length || indent.slice(0, 2) !== "  ") return false;
        if (dispatch) dispatch(state.tr.delete(blockStart + lineStart, blockStart + lineStart + 2));
        return true;
      }
      if (dispatch) dispatch(state.tr.insertText("  ", from));
      return true;
    }

    const firstLine = lineInfo(from - blockStart).line;
    const lastLine = lineInfo(to - blockStart).line;
    const result = indentLines(lines, firstLine, lastLine, outdent);
    if (!result.changed) return true;
    if (dispatch) {
      const tr = state.tr.replaceWith(
        blockStart,
        blockStart + text.length,
        state.schema.text(result.lines.join("\n")),
      );
      // Keep the selection on the same characters: shift it by each changed line's delta.
      const anchor = Math.max(
        blockStart,
        Math.min(from + result.firstDelta, blockStart + text.length),
      );
      const head = Math.max(anchor, Math.min(to + result.firstDelta, blockStart + text.length));
      tr.setSelection(TextSelection.create(tr.doc, anchor, head));
      dispatch(tr);
    }
    return true;
  };
}
