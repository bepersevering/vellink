/** G16 sync-dialog state and service lookup, kept out of the composition root. */

import { useCallback, useMemo, useState } from "react";
import type { PluginRuntime } from "../../core/plugin/runtime";
import type { LibraryDoc } from "../../core/sync/library";
import { normalizePath } from "../../core/vfs/types";
import { defaultBaselineStore, type BaselineStore } from "../../core/sync/baseline";

/** Host document shape (id/title/source) → sync document shape (vfs path/content). */
export interface HostDoc {
  id: string;
  title: string;
  source: string;
}

export function toSyncDocs(docs: readonly HostDoc[], baselines?: BaselineStore): LibraryDoc[] {
  return docs.map((doc) => {
    const path = normalizePath(`/${doc.title.replace(/[\/:*?"<>|]/g, "-")}.md`);
    const base = baselines?.get(path);
    return {
      path,
      content: doc.source,
      ...(base ? { baseEtag: base.etag, baseHash: base.hash, baseContent: base.content } : {}),
    };
  });
}

export interface LibrarySyncService {
  configured(): boolean;
  planLibrary(docs: readonly LibraryDoc[]): Promise<import("../../core/sync/library").LibraryPlan>;
  applyPlan(
    plan: import("../../core/sync/library").LibraryPlan,
    docs: readonly LibraryDoc[],
    choices: Record<string, import("../../core/sync/library").ConflictChoice>,
    edits?: Record<string, string>,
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
  const baselines = useMemo(() => defaultBaselineStore(), []);
  const syncDocs = useCallback(() => toSyncDocs(getDocs(), baselines), [getDocs, baselines]);
  return {
    syncOpen: open,
    openSync,
    closeSync,
    syncService: service,
    syncDocs,
    syncRefresh: refresh,
  };
}
