/** Drag a heading in the outline panel to move its whole section. */

import { useCallback, type RefObject } from "react";
import { reorderSections } from "../../core/outline-reorder";
import type { OutlineEntry } from "../../core/outline";
import type { EditorHandle } from "../Editor";

export type ReorderOutline = (fromId: string, toId: string) => boolean;

export function useOutlineReorder(
  editorRef: RefObject<EditorHandle | null>,
  source: string,
  outline: readonly OutlineEntry[],
): ReorderOutline {
  return useCallback(
    (fromId, toId) => {
      const next = reorderSections(source, outline, fromId, toId);
      return next === undefined ? false : (editorRef.current?.replaceAll(next) ?? false);
    },
    [editorRef, source, outline],
  );
}
