/**
 * Code-block language editing (G8).
 *
 * Kept in core so the picker UI stays a dumb renderer: "which code block is the caret
 * in" and "set its fence language" are both plain ProseMirror operations that can be
 * asserted without a DOM.
 */
import type { EditorState, Transaction } from "prosemirror-state";

export interface CodeBlockAt {
  /** Position *before* the code block, i.e. what `setNodeAttribute` expects. */
  pos: number;
  /** Current fence language, "" when the fence had none. */
  lang: string;
}

/** The code block containing the caret, or null when the selection is elsewhere. */
export function codeBlockAt(state: EditorState): CodeBlockAt | null {
  const { $from } = state.selection;
  if ($from.parent.type.name !== "codeBlock") return null;
  return {
    pos: $from.before($from.depth),
    lang: String($from.parent.attrs.lang ?? ""),
  };
}

/**
 * Command: write `lang` into the fence at `pos`.
 *
 * An empty string clears the attribute (```` ``` ```` with no language) instead of
 * writing `null` into the document — the serializer already handles both, but keeping
 * the attribute null means the picker shows "Plain text" rather than an empty chip.
 * Setting the same language is a no-op that still reports success, so the menu closes
 * quietly when the user re-picks the current row.
 */
export function setCodeBlockLang(
  pos: number,
  lang: string,
): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean {
  return (state, dispatch) => {
    const node = state.doc.nodeAt(pos);
    if (!node || node.type.name !== "codeBlock") return false;
    const next = lang.trim() || null;
    if ((node.attrs.lang ?? null) === next) return true;
    if (dispatch) dispatch(state.tr.setNodeAttribute(pos, "lang", next));
    return true;
  };
}
