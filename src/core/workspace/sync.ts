/**
 * ExternalSync: reconcile in-memory documents with a disk snapshot.
 *
 * - disk has a new file: adopt it
 * - disk changed and memory is clean: overwrite, then reset that document's undo stack
 * - memory has a file that vanished and is clean: remove it
 *
 * Dirty documents always win: being temporarily out of step with disk is better than swallowing
 * text the user is still writing. `presentIds` must list every file on disk, otherwise a call
 * carrying only the changed ones would look like a mass deletion.
 */

import { docTitle } from "../outline";
import { parseMarkdown } from "../parser/markdown";
import type { DocumentCollection } from "./collection";
import type { ExternalFile, WorkspaceState } from "./state";

export interface SyncHooks {
  /** Reset a document's undo stack after its source was replaced from disk. */
  resetStore?: (id: string, source: string) => void;
}

export interface SyncResult {
  added: string[];
  updated: string[];
  removed: string[];
}

export class ExternalSync {
  constructor(
    private readonly state: WorkspaceState,
    private readonly collection: DocumentCollection,
    private readonly hooks: SyncHooks = {},
  ) {}

  syncExternal(files: ExternalFile[], presentIds: string[]): SyncResult {
    const added: string[] = [];
    const updated: string[] = [];
    const removed: string[] = [];

    for (const file of files) {
      const existing = this.collection.get(file.id);
      if (!existing) {
        if (this.collection.adopt(file)) added.push(file.id);
        continue;
      }
      if (existing.source !== existing.savedSource) continue;
      if (existing.source === file.source) {
        if (file.updatedAt > existing.updatedAt) existing.updatedAt = file.updatedAt;
        continue;
      }
      existing.source = file.source;
      existing.savedSource = file.source;
      existing.title = docTitle(file.source, this.state.fallbackTitle);
      existing.updatedAt = file.updatedAt;
      // 已创建的 store 手里还是旧树，重置后编辑器才会回灌新内容
      this.hooks.resetStore?.(file.id, file.source);
      updated.push(file.id);
    }

    const present = new Set(presentIds);
    for (const doc of [...this.state.docs]) {
      if (present.has(doc.id)) continue;
      if (doc.source !== doc.savedSource) continue;
      if (this.collection.remove(doc.id)) removed.push(doc.id);
    }

    if (added.length > 0 || updated.length > 0 || removed.length > 0) this.state.notify();
    return { added, updated, removed };
  }
}

/** Exposed for tests that want to check the reset without a real DocumentStore. */
export function resetStoreFromSource(state: WorkspaceState, id: string, source: string): void {
  state.stores.get(id)?.reset(parseMarkdown({ source }).ir);
}
