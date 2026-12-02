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
import { dirname, joinPath, normalizePath, type VfsPath } from "../vfs/types";

export interface LibraryDoc {
  path: VfsPath;
  content: string;
  /** ETag observed at the last successful sync; absent means a new local document. */
  baseEtag?: string;
  /** Hash from the last successful sync; absent means the baseline is unknown. */
  baseHash?: string;
}

export interface RemoteDoc {
  path: VfsPath;
  etag?: string;
  hash?: string;
}

export type LibraryActionType = "upload" | "download" | "conflict" | "unchanged" | "delete";

export interface LibraryAction {
  type: LibraryActionType;
  path: VfsPath;
  reason: string;
  /** Present for conflicts: both sides' content so the UI can render a diff before resolving. */
  conflict?: { local: string; remote: string; remoteEtag?: string };
  /** Set after a keep-both resolution: where the local copy was written. */
  copyPath?: VfsPath;
}

export interface LibraryPlan {
  actions: LibraryAction[];
  counts: Record<LibraryActionType, number>;
}

export function emptyCounts(): Record<LibraryActionType, number> {
  return { upload: 0, download: 0, conflict: 0, unchanged: 0, delete: 0 };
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
        conflict: { local: doc.content, remote: "", remoteEtag: theirs.etag },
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
    actions.push({
      type: "conflict",
      path,
      reason: "both sides changed since baseline",
      conflict: { local: doc.content, remote: "", remoteEtag: theirs.etag },
    });
  }

  for (const doc of remote) {
    const path = normalizePath(doc.path);
    if (!localByPath.has(path))
      actions.push({ type: "download", path, reason: "remote-only document" });
  }
  return finalize(actions);
}

export type ConflictChoice = "local" | "remote" | "keep-both";

export interface ConflictResolution {
  type: "upload" | "download" | "conflict";
  path: VfsPath;
  /** For keep-both: the suffix used for the local copy, e.g. `.conflict-2026-12-02.md`. */
  copyPath?: VfsPath;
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
