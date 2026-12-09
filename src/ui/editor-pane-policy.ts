/**
 * Split-view pane policy. Kept as a pure leaf so the "preview is always a read-only rendered
 * view" rule can be unit-tested without mounting ProseMirror or CodeMirror.
 *
 * The primary pane follows the user's chosen mode; the secondary pane is a rendered mirror of
 * the same DocumentStore. It never accepts edits — undo, typing and plugin commands all belong
 * to the primary pane, which is the only one that owns an imperative handle.
 */
export type PaneMode = "wysiwyg" | "source";

export interface PanePolicy {
  mode: PaneMode;
  readOnly: boolean;
}

export function panePolicy(primary: boolean, mode: PaneMode): PanePolicy {
  return primary ? { mode, readOnly: false } : { mode: "wysiwyg", readOnly: true };
}
