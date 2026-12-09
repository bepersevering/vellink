/**
 * Editor keymap bindings that compose several domain commands.
 *
 * Kept out of Editor.tsx both to respect its line-count ratchet and so the "which command wins
 * on Tab" decision is testable in one place: table cells, code blocks and list items each own
 * their domain, and chainCommands falls through until one of them handles the key.
 */

import { chainCommands } from "prosemirror-commands";
import type { Command } from "prosemirror-state";
import { liftListItem, sinkListItem } from "prosemirror-schema-list";
import { vellinkSchema } from "./schema";
import { tableTab } from "./table-edit";
import { codeBlockIndent } from "./code-indent-command";
import { tableLineBreak } from "./table-line-break";
import { clearMultiCursors, selectNextOccurrence } from "./multi-cursor";

const listItem = vellinkSchema.nodes.listItem;

/** Tab: move between table cells / indent a code block / sink a list item. */
export const tabCommand: Command = chainCommands(
  tableTab(1),
  codeBlockIndent(false),
  sinkListItem(listItem),
);

/** Shift+Tab: reverse the three domains above. */
export const shiftTabCommand: Command = chainCommands(
  codeBlockIndent(true),
  tableTab(-1),
  liftListItem(listItem),
);

/** Tab / Shift-Tab / Shift-Enter bindings, spread into the editor keymap as one entry. */
export const tableKeymap: Record<string, Command> = {
  Tab: tabCommand,
  "Shift-Tab": shiftTabCommand,
  "Shift-Enter": tableLineBreak,
  "Mod-d": selectNextOccurrence,
  Escape: clearMultiCursors,
};
