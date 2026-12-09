/**
 * One pane of the editing surface.
 *
 * Split view renders two of these against the same DocumentStore: both PM views stay in sync
 * through store.subscribe, and undo/redo therefore shares one history. Only the primary pane
 * owns the imperative ref and reports stats, so shortcuts and the status bar stay unambiguous.
 */

import { forwardRef } from "react";
import { Editor, type EditorHandle, type EditorMode, type DocStats } from "./Editor";
import type { RuntimeConfig } from "../core/runtime-config";
import type { DocumentStore } from "../core/store";
import type { TableWidthStore } from "../core/table-width-store";
import type { RefDoc } from "../core/block-refs";

export interface EditorPaneProps {
  config: RuntimeConfig;
  store: DocumentStore | null;
  docId: string;
  docUid: string;
  docName: string;
  mode: EditorMode;
  typewriter?: boolean;
  focusLines?: boolean;
  settingsVersion?: number;
  onRunPluginCommand?: (id: string) => Promise<{ ok: boolean; notified: boolean }> | undefined;
  locale?: string;
  tableWidthStore?: TableWidthStore;
  getEmbedDocs?: () => readonly RefDoc[];
  onNotify?: (message: string) => void;
  onImages?: (files: File[]) => void;
  onAnnotateImage?: (blob: Blob, name: string) => void;
  onEditProperties?: () => void;
  spellcheck?: boolean;
  /** Only the primary pane reports stats and owns the imperative handle. */
  primary?: boolean;
  /** Preview pane is a read-only rendered mirror: no editing, no focus stealing, no store writes. */
  readOnly?: boolean;
  /** Split-view corner label ("Edit" / "Preview"); omitted when not split. */
  badge?: string;
  onStats?: (stats: DocStats) => void;
}

export const EditorPane = forwardRef<EditorHandle, EditorPaneProps>(function EditorPane(
  { primary = true, readOnly = false, badge, onStats, ...rest },
  ref,
) {
  return (
    <div
      className={
        primary
          ? "editor-pane editor-pane-primary"
          : `editor-pane editor-pane-secondary${readOnly ? " editor-pane-preview" : ""}`
      }
      aria-readonly={readOnly || undefined}
    >
      {badge && (
        <div className="pane-badge" data-pane-role={readOnly ? "preview" : "edit"}>
          {badge}
        </div>
      )}
      <Editor
        {...rest}
        key={rest.docUid}
        ref={ref}
        readOnly={readOnly}
        onStats={primary ? onStats : undefined}
      />
    </div>
  );
});
