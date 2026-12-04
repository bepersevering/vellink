/**
 * Typora-style paragraph / format commands for the WYSIWYG view.
 *
 * Every command is a plain ProseMirror `Command`, so it shares the editor's single
 * transaction pipeline and undo stack. IDs are prefixed with `format:` on the
 * command-table side; this module only knows the short ids.
 */

import { type Command, TextSelection } from "prosemirror-state";
import {
  chainCommands,
  lift,
  selectAll,
  setBlockType,
  toggleMark,
  wrapIn,
} from "prosemirror-commands";
import { liftListItem, sinkListItem } from "prosemirror-schema-list";
import { vellinkSchema as S, M, T } from "./schema";
import { convertListCommand, type ListKind } from "./list-type";
import { deleteWord, selectStyleRange } from "./edit-commands";

/** Actions that only toggle a mark on the current selection. */
export const MARK_ACTIONS = {
  bold: M.strong,
  italic: M.em,
  code: M.code,
  strike: M.strikethrough,
  underline: M.underline,
  sub: M.subscript,
  sup: M.superscript,
  highlight: M.highlight,
} as const;

export type MarkAction = keyof typeof MARK_ACTIONS;

/** Heading level 1–6, or 0 for body text. */
export function headingCommand(level: number): Command {
  if (level < 1 || level > 6) return setBlockType(S.nodes.paragraph);
  return setBlockType(S.nodes.heading, { level });
}

/** Promote (direction -1) or demote (+1) the current heading; 0 means body text. */
export function shiftHeading(direction: -1 | 1): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    const parent = $from.parent;
    const current = parent.type === S.nodes.heading ? Number(parent.attrs.level) || 1 : 0;
    const next = Math.max(0, Math.min(6, current + direction));
    if (next === current) return false;
    const cmd = next === 0 ? setBlockType(S.nodes.paragraph) : headingCommand(next);
    return cmd(state, dispatch);
  };
}

/** Remove every inline mark from the selection (Typora's "Clear formatting"). */
export const clearFormatting: Command = (state, dispatch) => {
  const { from, to, empty } = state.selection;
  if (empty) return false;
  if (!dispatch) return true;
  dispatch(state.tr.removeMark(from, to));
  return true;
};

/** Select the word under the caret (unicode-aware, so CJK runs are one word). */
export const selectWord: Command = (state, dispatch) => {
  if (!dispatch) return true;
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock) return false;
  const text = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
  let fromChars = 0;
  for (let i = text.length - 1; i >= 0; i--) {
    if (!/[\p{L}\p{N}_]/u.test(text[i])) break;
    fromChars++;
  }
  const after = $from.parent.textBetween($from.parentOffset, $from.parent.content.size);
  let toChars = 0;
  for (const ch of after) {
    if (!/[\p{L}\p{N}_]/u.test(ch)) break;
    toChars++;
  }
  if (fromChars + toChars === 0) return false;
  dispatch(
    state.tr.setSelection(
      TextSelection.create(
        state.doc,
        $from.pos - fromChars,
        Math.min($from.pos + toChars, state.doc.content.size),
      ),
    ),
  );
  return true;
};

/** Select the whole current textblock (line). */
export const selectLine: Command = (state, dispatch) => {
  if (!dispatch) return true;
  const { $from } = state.selection;
  if (!$from.parent.isTextblock) return false;
  dispatch(
    state.tr.setSelection(
      TextSelection.create(state.doc, $from.start(), Math.min($from.end(), state.doc.content.size)),
    ),
  );
  return true;
};

/** Select the sentence under the caret, bounded by CJK / ASCII sentence punctuation. */
export const selectSentence: Command = (state, dispatch) => {
  if (!dispatch) return true;
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock) return false;
  const full = $from.parent.textBetween(0, $from.parent.content.size, undefined, "\ufffc");
  const offset = $from.parentOffset;
  const boundary = /[。！？；.!?;]/u;
  let start = 0;
  for (let i = offset - 1; i >= 0; i--) {
    if (boundary.test(full[i])) {
      start = i + 1;
      break;
    }
  }
  let end = full.length;
  for (let i = offset; i < full.length; i++) {
    if (boundary.test(full[i])) {
      end = i + 1;
      break;
    }
  }
  if (start === end) return false;
  dispatch(
    state.tr.setSelection(
      TextSelection.create(state.doc, $from.start() + start, $from.start() + end),
    ),
  );
  return true;
};

/** Insert a horizontal rule. */
export const insertRule: Command = (state, dispatch) => {
  if (!dispatch) return true;
  const { $from } = state.selection;
  const pos = $from.after($from.depth);
  dispatch(state.tr.insert(pos, S.nodes.horizontalRule.create()));
  return true;
};

/** Insert a fenced code block after the current block. */
export const insertCodeBlock: Command = (state, dispatch) => {
  if (!dispatch) return true;
  const { $from } = state.selection;
  const pos = $from.after($from.depth);
  dispatch(state.tr.insert(pos, S.nodes.codeBlock.create({ lang: null })));
  return true;
};

/** Insert an empty math block (```math) after the current block. */
export const insertMathBlock: Command = (state, dispatch) => {
  if (!dispatch) return true;
  const { $from } = state.selection;
  const pos = $from.after($from.depth);
  dispatch(state.tr.insert(pos, S.nodes.extensionBlock.create({ lang: "math", code: "" })));
  return true;
};

export interface FormatCommand {
  command: Command;
  /** WYSIWYG only: these need a real PM selection, no source-mode text fallback. */
  wysiwygOnly?: boolean;
}

function mark(name: MarkAction): FormatCommand {
  return { command: toggleMark(MARK_ACTIONS[name]) };
}

function list(kind: ListKind): FormatCommand {
  return { command: convertListCommand(kind) };
}

/** All named format commands used by the menu / command palette. */
export const formatCommands: Record<string, FormatCommand> = {
  "heading-1": { command: headingCommand(1) },
  "heading-2": { command: headingCommand(2) },
  "heading-3": { command: headingCommand(3) },
  "heading-4": { command: headingCommand(4) },
  "heading-5": { command: headingCommand(5) },
  "heading-6": { command: headingCommand(6) },
  paragraph: { command: headingCommand(0) },
  "heading-promote": { command: shiftHeading(-1) },
  "heading-demote": { command: shiftHeading(1) },
  bold: mark("bold"),
  italic: mark("italic"),
  code: mark("code"),
  strike: mark("strike"),
  underline: mark("underline"),
  subscript: mark("sub"),
  superscript: mark("sup"),
  highlight: mark("highlight"),
  "clear-format": { command: clearFormatting },
  "bullet-list": list("bullet"),
  "ordered-list": list("ordered"),
  "task-list": list("task"),
  "indent-list": { command: sinkListItem(T.listItem) },
  "outdent-list": { command: liftListItem(T.listItem) },
  blockquote: { command: wrapIn(T.blockquote) },
  "lift-block": { command: lift },
  "code-block": { command: insertCodeBlock },
  "math-block": { command: insertMathBlock },
  "horizontal-rule": { command: insertRule },
  "select-all": { command: selectAll },
  "delete-word": { command: deleteWord(-1), wysiwygOnly: true },
  "delete-word-forward": { command: deleteWord(1), wysiwygOnly: true },
  "select-style-range": { command: selectStyleRange, wysiwygOnly: true },
  "select-word": { command: selectWord, wysiwygOnly: true },
  "select-line": { command: selectLine, wysiwygOnly: true },
  "select-sentence": { command: selectSentence, wysiwygOnly: true },
};

/** False for unknown ids; callers show a toast or stay silent. */
export function runFormatCommand(id: string): Command | null {
  return formatCommands[id]?.command ?? null;
}

/** Chain helper for keymaps that need a format command plus a fallback. */
export function formatChain(id: string, fallback: Command): Command {
  const cmd = runFormatCommand(id);
  return cmd ? chainCommands(cmd, fallback) : fallback;
}
