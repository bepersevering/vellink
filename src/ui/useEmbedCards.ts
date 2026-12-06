/** G5 embed-card wiring, kept out of Editor.tsx so the composition surface stays small. */

import { useRef } from "react";
import type { Plugin } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { t } from "../i18n";
import type { RefDoc } from "../core/block-refs";
import { createEmbedPlugin, embedViewKey, type EmbedViewState } from "../core/view/embed-plugin";
import type { EmbedLabels } from "../core/view/embed-view";

function labels(): EmbedLabels {
  return {
    title: (value) => t("embed.title", { value }),
    missing: t("embed.missing"),
    cycle: t("embed.cycle"),
    empty: t("embed.empty"),
    truncated: t("embed.truncated"),
  };
}

/**
 * Owns the embed-card plugin and its live inputs. The plugin reads refs on every decoration
 * pass, so edits to other documents (which change the library snapshot) and locale switches
 * are picked up without rebuilding the editor.
 */
export function useEmbedCards(
  getDocs: (() => readonly RefDoc[]) | undefined,
  fromId: string,
): {
  plugin: Plugin;
  refresh: (view: EditorView | null) => void;
} {
  const docsRef = useRef(getDocs);
  docsRef.current = getDocs;
  const fromRef = useRef(fromId);
  fromRef.current = fromId;
  const pluginRef = useRef<Plugin | null>(null);
  if (!pluginRef.current) {
    pluginRef.current = createEmbedPlugin((): EmbedViewState => ({
      docs: docsRef.current?.() ?? [],
      fromId: fromRef.current,
      labels: labels(),
      revision: 0,
    }));
  }
  return {
    plugin: pluginRef.current,
    refresh: (view) => {
      if (view) view.dispatch(view.state.tr.setMeta(embedViewKey, { labels: labels() }));
    },
  };
}
