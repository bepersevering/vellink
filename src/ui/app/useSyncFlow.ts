/** G16 sync-dialog state and service lookup, kept out of the composition root. */

import { useCallback, useState } from "react";
import type { PluginRuntime } from "../../core/plugin/runtime";
import type { LibraryDoc } from "../../core/sync/library";
import { normalizePath } from "../../core/vfs/types";

/** Host document shape (id/title/source) → sync document shape (vfs path/content). */
export interface HostDoc {
  id: string;
  title: string;
  source: string;
}

export function toSyncDocs(docs: readonly HostDoc[]): LibraryDoc[] {
  return docs.map((doc) => ({
    path: normalizePath(`/${doc.title.replace(/[\/:*?"<>|]/g, "-")}.md`),
    content: doc.source,
  }));
}

export interface LibrarySyncService {
  configured(): boolean;
  planLibrary(docs: readonly LibraryDoc[]): Promise<import("../../core/sync/library").LibraryPlan>;
  applyPlan(
    plan: import("../../core/sync/library").LibraryPlan,
    docs: readonly LibraryDoc[],
    choices: Record<string, import("../../core/sync/library").ConflictChoice>,
  ): Promise<import("../../core/sync/library").LibraryPlan>;
}

export function useSyncFlow(
  runtime: PluginRuntime | null,
  getDocs: () => readonly HostDoc[],
  refresh: () => void,
) {
  const [open, setOpen] = useState(false);
  const service = (runtime?.contribution<unknown>("providers", "webdav.provider")?.value ??
    null) as LibrarySyncService | null;
  const openSync = useCallback(() => setOpen(true), []);
  const closeSync = useCallback(() => setOpen(false), []);
  const syncDocs = useCallback(() => toSyncDocs(getDocs()), [getDocs]);
  return {
    syncOpen: open,
    openSync,
    closeSync,
    syncService: service,
    syncDocs,
    syncRefresh: refresh,
  };
}
