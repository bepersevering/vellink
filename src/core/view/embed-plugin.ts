/**
 * ProseMirror plugin for G5 embed cards.
 *
 * The card DOM is produced by `Decoration.widget`, which PM owns and therefore never mistakes
 * for an external DOM mutation. This is why we don't append siblings into the PM-managed
 * paragraph directly: PM's DOMObserver would treat them as outsider changes and round-trip them
 * back into the document. The wikiLink chip's own text node is never touched.
 *
 * Decorations are recomputed from the injected library on every state change. Editors bump a
 * no-op transaction when the library/locale changes so cards refresh without a document edit.
 */

import type { Node as PMNode } from "prosemirror-model";
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import type { RefDoc } from "../block-refs";
import {
  createEmbedCardDom,
  embedFingerprint,
  resolveEmbedCard,
  type EmbedLabels,
} from "./embed-view";

export interface EmbedViewState {
  docs: readonly RefDoc[];
  fromId: string;
  labels: EmbedLabels;
  /** Bumped by the host to force a re-render (locale change, library edit). */
  revision: number;
}

export const embedViewKey = new PluginKey<EmbedViewState>("vellink-embed-cards");

/** Collect positions of embed wikiLink marks in a PM document. */
export function embedMarkRanges(doc: PMNode): Array<{ from: number; to: number; target: string }> {
  const ranges: Array<{ from: number; to: number; target: string }> = [];
  doc.descendants((node, pos) => {
    if (!node.isText) return;
    for (const mark of node.marks ?? []) {
      if (mark.type?.name !== "wikiLink" || !mark.attrs?.embed) continue;
      ranges.push({
        from: pos,
        to: pos + node.nodeSize,
        target: String(mark.attrs.target ?? ""),
      });
      break;
    }
  });
  return ranges;
}

/** Create the plugin. `initial` is read via a getter so live refs stay current. */
export function createEmbedPlugin(getView: () => EmbedViewState): Plugin {
  return new Plugin({
    key: embedViewKey,
    state: {
      init: () => ({ ...getView(), revision: 0 }),
      apply(tr, value) {
        const meta = tr.getMeta(embedViewKey) as Partial<EmbedViewState> | undefined;
        if (meta) return { ...value, ...meta, revision: value.revision + 1 };
        return value;
      },
    },
    props: {
      decorations(state) {
        // Read live refs on every recomputation: the library snapshot changes as other
        // documents are edited, and the plugin state is only a refresh trigger.
        const view = getView();
        const current = embedViewKey.getState(state);
        if (!view.docs.length) return null;
        const revision = current?.revision ?? 0;
        const decorations: Decoration[] = [];
        for (const range of embedMarkRanges(state.doc)) {
          const result = resolveEmbedCard(range.target, view.docs, view.fromId);
          const key = embedFingerprint(range.target, view.docs, view.fromId);
          // A widget placed at the end of the chip, side 1 = after the text node.
          // Use the editor's own document so no global `document` is needed (node-safe).
          decorations.push(
            Decoration.widget(
              range.to,
              (editorView: EditorView) =>
                createEmbedCardDom(result, view.labels, editorView.dom.ownerDocument),
              { side: 1, key: `${key}#${revision}#${range.from}` },
            ),
          );
        }
        return decorations.length ? DecorationSet.create(state.doc, decorations) : null;
      },
    },
  });
}
