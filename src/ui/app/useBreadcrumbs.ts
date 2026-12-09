/** Heading path for the current caret, shown above the writing surface. */

import { useEffect, useState } from "react";
import type { EditorView } from "prosemirror-view";

export interface Crumb {
  label: string;
  level: number;
}

/** Walk headings before `pos` and keep the deepest active one at each level. */
export function headingPathAt(
  headings: ReadonlyArray<{ label: string; level: number; pos: number }>,
  pos: number,
): Crumb[] {
  const active: Crumb[] = [];
  for (const heading of headings) {
    if (heading.pos > pos) break;
    while (active.length && active[active.length - 1].level >= heading.level) active.pop();
    active.push({ label: heading.label, level: heading.level });
  }
  return active;
}

/** Subscribe to editor selection changes; returns [] when no editor is mounted. */
export function useBreadcrumbs(view: () => EditorView | null): Crumb[] {
  const [path, setPath] = useState<Crumb[]>([]);
  useEffect(() => {
    const update = () => {
      const editor = view();
      if (!editor) {
        setPath([]);
        return;
      }
      const headings: Array<{ label: string; level: number; pos: number }> = [];
      let pos = 0;
      editor.state.doc.forEach((node) => {
        if (node.type.name === "heading") {
          headings.push({
            label: node.textContent,
            level: Number(node.attrs.level ?? 1),
            pos,
          });
        }
        pos += node.nodeSize;
      });
      setPath(headingPathAt(headings, editor.state.selection.from));
    };
    update();
    const host = view()?.dom;
    host?.addEventListener("mouseup", update);
    host?.addEventListener("keyup", update);
    return () => {
      host?.removeEventListener("mouseup", update);
      host?.removeEventListener("keyup", update);
    };
  }, [view]);
  return path;
}
