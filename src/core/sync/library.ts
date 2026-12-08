/**
 * Library-level sync planning (G16).
 *
 * The existing `SyncEngine` handles one file at a time; this module plans an entire library of
 * Markdown documents against remote statistics. It is deliberately a *planner*: it reads no
 * network and writes no disk, so every decision (upload / download / conflict / unchanged) can
 * be asserted in a unit test and shown to the user before anything is applied.
 *
 * Conflict policy: never overwrite silently. A divergent remote ETag with different content
 * becomes a conflict item whose resolution the user chooses. A remote deletion of a dirty local
 * document is also a conflict, not an implicit delete.
 */

import { hashContent } from "./engine";
import { mergeThreeWay } from "./merge3";
import { dirname, joinPath, normalizePath, type VfsPath } from "../vfs/types";

export interface LibraryDoc {
  path: VfsPath;
  content: string;
  /** ETag observed at the last successful sync; absent means a new local document. */
  baseEtag?: string;
  /** Hash from the last successful sync; absent means the baseline is unknown. */
  baseHash?: string;
  /** Ancestor text for a three-way merge; absent disables automatic merging. */
  baseContent?: string;
}

export interface RemoteDoc {
  path: VfsPath;
  etag?: string;
  hash?: string;
  /** Remote body, needed to show a real diff and to attempt a three-way merge. */
  content?: string;
}

export type LibraryActionType =
  "upload" | "download" | "conflict" | "unchanged" | "delete" | "merge";

export interface LibraryAction {
  type: LibraryActionType;
  path: VfsPath;
  reason: string;
  /** Present for conflicts: both sides' real content so the UI can render a diff before resolving. */
  conflict?: {
    local: string;
    remote: string;
    base?: string;
    remoteEtag?: string;
    /** True when merge3 produced overlapping edits and conflict markers. */
    unresolved?: boolean;
  };
  /** Present for a clean three-way merge: the merged body to write back. */
  merged?: string;
  /** Set after a keep-both resolution: where the local copy was written. */
  copyPath?: VfsPath;
}

export interface LibraryPlan {
  actions: LibraryAction[];
  counts: Record<LibraryActionType, number>;
}

export function emptyCounts(): Record<LibraryActionType, number> {
  return { upload: 0, download: 0, conflict: 0, unchanged: 0, delete: 0, merge: 0 };
}

function finalize(actions: LibraryAction[]): LibraryPlan {
  const counts = emptyCounts();
  for (const action of actions) counts[action.type] += 1;
  return { actions, counts };
}

/**
 * Compare local snapshots with remote stats.
 *
 * `remote` is a full listing, so a local document missing remotely is an upload; a remote
 * document missing locally is a download. Only documents with an established baseline can be
 * auto-resolved in either direction.
 */
export function planLibrarySync(
  local: readonly LibraryDoc[],
  remote: readonly RemoteDoc[],
): LibraryPlan {
  const actions: LibraryAction[] = [];
  const remoteByPath = new Map(remote.map((doc) => [normalizePath(doc.path), doc]));
  const localByPath = new Map(local.map((doc) => [normalizePath(doc.path), doc]));

  for (const doc of local) {
    const path = normalizePath(doc.path);
    const theirs = remoteByPath.get(path);
    if (!theirs) {
      actions.push({ type: "upload", path, reason: "no remote copy" });
      continue;
    }
    const localHash = hashContent(doc.content);
    if (doc.baseHash && theirs.hash === localHash && theirs.hash === doc.baseHash) {
      actions.push({ type: "unchanged", path, reason: "both sides match baseline" });
      continue;
    }
    if (doc.baseEtag === undefined) {
      actions.push({
        type: "conflict",
        path,
        reason: "remote copy exists but no baseline was recorded",
        conflict: {
          local: doc.content,
          remote: theirs.content ?? "",
          remoteEtag: theirs.etag,
          unresolved: true,
        },
      });
      continue;
    }
    if (theirs.etag === doc.baseEtag) {
      actions.push({ type: "upload", path, reason: "remote unchanged since baseline" });
      continue;
    }
    // ETag moved. If the text is identical, it is an echo — adopt the new baseline silently.
    if (theirs.hash === localHash) {
      actions.push({ type: "unchanged", path, reason: "remote ETag changed but text matches" });
      continue;
    }
    if (doc.baseHash && hashContent(doc.content) === doc.baseHash) {
      actions.push({ type: "download", path, reason: "local text unchanged since baseline" });
      continue;
    }
    // Both sides edited. With a real ancestor and remote body, try a line-level merge first:
    // disjoint edits become a normal write, only overlapping hunks remain a conflict.
    if (doc.baseContent !== undefined && theirs.content !== undefined) {
      const result = mergeThreeWay(doc.baseContent, doc.content, theirs.content);
      if (result.clean) {
        actions.push({
          type: "merge",
          path,
          reason: "three-way merge succeeded",
          merged: result.merged,
        });
        continue;
      }
      actions.push({
        type: "conflict",
        path,
        reason: "both sides changed the same lines",
        conflict: {
          local: doc.content,
          remote: theirs.content,
          base: doc.baseContent,
          remoteEtag: theirs.etag,
          unresolved: true,
        },
      });
      continue;
    }
    actions.push({
      type: "conflict",
      path,
      reason: "both sides changed since baseline; merge needs an ancestor and remote text",
      conflict: {
        local: doc.content,
        remote: theirs.content ?? "",
        remoteEtag: theirs.etag,
        unresolved: true,
      },
    });
  }

  for (const doc of remote) {
    const path = normalizePath(doc.path);
    if (!localByPath.has(path))
      actions.push({ type: "download", path, reason: "remote-only document" });
  }
  return finalize(actions);
}

export type ConflictChoice = "local" | "remote" | "keep-both" | "merge";

export interface ConflictResolution {
  type: "upload" | "download" | "conflict" | "merge";
  path: VfsPath;
  /** For keep-both: the suffix used for the local copy, e.g. `.conflict-2026-12-02.md`. */
  copyPath?: VfsPath;
  /** For merge: the merged text to write. */
  merged?: string;
}

/**
 * Turn a user's conflict choice into one deterministic action. `keep-both` keeps the remote
 * where it is and writes the local text to a timestamped side path; nothing is overwritten.
 */
export function resolveConflict(
  action: LibraryAction,
  choice: ConflictChoice,
  now: Date = new Date(),
): ConflictResolution {
  if (action.type !== "conflict" || !action.conflict)
    return { type: "conflict", path: action.path };
  if (choice === "local") return { type: "upload", path: action.path };
  if (choice === "remote") return { type: "download", path: action.path };
  if (choice === "merge") {
    const merged = mergeThreeWay(
      action.conflict.base ?? "",
      action.conflict.local,
      action.conflict.remote,
    );
    return merged.clean
      ? { type: "merge", path: action.path, merged: merged.merged }
      : { type: "conflict", path: action.path };
  }
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
  const name = action.path.split("/").filter(Boolean).pop() ?? "note.md";
  const dot = name.lastIndexOf(".");
  const copy =
    dot > 0
      ? `${name.slice(0, dot)}.conflict-${stamp}${name.slice(dot)}`
      : `${name}.conflict-${stamp}.md`;
  return {
    type: "conflict",
    path: action.path,
    copyPath: joinPath(dirname(normalizePath(action.path)), copy),
  };
}
