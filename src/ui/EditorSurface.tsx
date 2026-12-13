/**
 * The editing surface: one or two panes over the same document store.
 * Split panes share the store, so they share the single undo stack and stay in sync;
 * only the primary pane owns the imperative ref and reports stats.
 */

import { forwardRef } from "react";
import { ErrorBoundary } from "./ErrorBoundary";
import { FaultProbe } from "./FaultProbe";
import { t } from "../i18n";
import { EditorPane, type EditorPaneProps } from "./EditorPane";
import { panePolicy } from "./editor-pane-policy";
import type { EditorHandle } from "./Editor";

interface Props extends EditorPaneProps {
  split: boolean;
}

export const EditorSurface = forwardRef<EditorHandle, Props>(function EditorSurface(
  { split, ...paneProps },
  ref,
) {
  const editor = (primary: boolean) => {
    const policy = panePolicy(primary, paneProps.mode);
    return (
      <EditorPane
        {...paneProps}
        {...policy}
        // The policy forces the split preview read-only; the primary pane must still honour a
        // caller-supplied lock (spreading `policy` alone would overwrite it with `false`).
        readOnly={Boolean(paneProps.readOnly) || policy.readOnly}
        key={primary ? "primary" : "secondary"}
        ref={primary ? ref : undefined}
        primary={primary}
        badge={split ? t(primary ? "pane.edit" : "pane.preview") : undefined}
      />
    );
  };

  return (
    <ErrorBoundary
      name="editor"
      title={t("crash.editorTitle")}
      variant="block"
      resetKeys={[paneProps.docId, paneProps.mode, split]}
    >
      <FaultProbe slot="editor" />
      <div className={split ? "editor-surface split" : "editor-surface"}>
        {editor(true)}
        {split && editor(false)}
      </div>
    </ErrorBoundary>
  );
});
