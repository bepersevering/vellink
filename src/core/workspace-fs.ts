/**
 * Filesystem workspace backend: one document = one real .md file.
 *
 * The only difference from the browser storage backend is the id: here it is the file's absolute
 * path, so "open folder → edit → ⌘S" lands on the same file on disk, visible to git, other
 * editors and sync drives at the same time.
 *
 * Scope:
 * - This module only handles read, write and delete (delete moves to `.vellink-trash/`, it
 *   doesn't really remove the file);
 * - Whether a disk change should overwrite memory is decided by Workspace.syncExternal; this
 *   module only provides metadata listing and path-based reads so the frontend can diff
 *   incrementally.
 */

import { docTitle } from "./outline";
import type { WorkspaceDoc } from "./workspace";
import type { WorkspaceBackend } from "./workspace-storage";

export interface FileEntry {
  path: string;
  name: string;
  size: number;
  modified: number;
}

/** A document on disk; `id` equals `path`. */
export interface ExternalFile {
  id: string;
  source: string;
  updatedAt: number;
}

/**
 * A save was refused because the file changed on disk since we last read/wrote it.
 *
 * The user's work is NOT lost: it lives at `copyPath`, a hidden side copy outside the document
 * tree, and the original file is left untouched. Never turn this into a silent overwrite.
 *
 * `diskSource` is the conflicting on-disk text captured at detection time. The resolution panel
 * needs it to show both versions and offer "keep mine / keep theirs / keep both" without a racy
 * second read.
 */
export class ExternalConflictError extends Error {
  readonly name = "ExternalConflictError";
  constructor(
    readonly path: string,
    readonly copyPath: string,
    readonly diskSource: string,
  ) {
    super(`external change detected for ${path}; user work preserved at ${copyPath}`);
  }
}

/** Prefix the native layer uses to mark a compare-and-swap refusal (see src-tauri/src/fs.rs). */
export const CAS_CONFLICT_PREFIX = "VELLINK_CAS_CONFLICT";

/** True when an IPC error is a CAS conflict, not an ordinary I/O failure. */
export function isCasConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes(CAS_CONFLICT_PREFIX);
}

/** Minimal native file I/O surface; tests inject an in-memory implementation, production injects Tauri commands. */
export interface FileBackendDeps {
  list(root: string): Promise<FileEntry[]>;
  read(path: string): Promise<string>;
  /**
   * Write `contents`. When `expected` is set, refuse if the current disk text differs (CAS);
   * the native layer repeats this check immediately before its atomic rename.
   */
  write(path: string, contents: string, expected?: string): Promise<FileEntry>;
  /** Move to the trash directory and return the new path. */
  trash(path: string, trashDir: string): Promise<string>;
  /** Move a whole subdirectory into the trash directory and return the new path. */
  trashFolder(path: string, trashDir: string): Promise<string>;
  /** Rename within the same directory (atomic move); should error if the target already exists. */
  rename(from: string, to: string): Promise<FileEntry>;
}

export interface FileWorkspaceBackend extends WorkspaceBackend {
  readonly kind: "files";
  readonly root: string;
  readonly trashDir: string;
  /** Build a path synchronously (for seed documents; no deduplication). */
  pathFor(title: string): string;
  /** Build a unique path asynchronously (for new documents; avoids existing files in the directory). */
  newPath(title: string): Promise<string>;
  /** Same as newPath but inside an absolute subdirectory of the root (folder-tree "new here"). */
  newPathIn(dir: string, title: string): Promise<string>;
  /**
   * Compute a rename target from a title; `keep` is the document's current path (it may resolve
   * back to itself, meaning no rename is needed). Returning `keep` means "the filename already
   * matches this title".
   */
  pathForTitle(title: string, keep?: string): Promise<string>;
  /** Rename a file to `to` (same directory). */
  rename(from: string, to: string): Promise<void>;
  /** Trash a whole subfolder of the workspace (folder-tree delete; recoverable via .vellink-trash). */
  trashFolder(dir: string): Promise<void>;
  /** List metadata only, for external-change detection. */
  listMeta(): Promise<FileEntry[]>;
  read(id: string): Promise<string>;
  /**
   * Overwrite a file unconditionally (no CAS). Used only after the user explicitly resolves a
   * conflict with "overwrite disk", where the outside version is knowingly discarded.
   */
  forceWrite(id: string, source: string): Promise<void>;
  /** Remove the hidden side copy after a conflict was resolved, so it isn't offered again. */
  discardConflictCopy(id: string): Promise<void>;
}

const FORBIDDEN = /[\\/:*?"<>|]/g;
const CONTROL = /[\u0000-\u001f]/g;
const MAX_SLUG = 60;

/** Title → filename. Preserves CJK characters; only replaces characters filesystems truly reject. */
export function slugifyTitle(title: string, fallback = "untitled"): string {
  const cleaned = title
    .replace(FORBIDDEN, " ")
    .replace(CONTROL, " ")
    .replace(/\s+/g, "-")
    // Leading/trailing . and - can be read as hidden files or CLI flags by the system/user; strip them
    .replace(/^[-.]+/, "")
    .replace(/[-.]+$/, "")
    .slice(0, MAX_SLUG)
    .replace(/[-.]+$/, "");
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Tauri passes POSIX-style paths on every platform, but Node's path.join (used by the
 * real-disk integration tests and by any host adapter) emits `\` on Windows. Keep the
 * workspace ids in the caller's own separator style instead of forcing one: the id is
 * the path, so a mixed `C:\root/new.md` would no longer match `parentOf`/`fileNameOf`
 * comparisons and title renames would silently target the wrong directory.
 */
function separatorOf(path: string): string {
  return path.includes("\\") && !path.includes("/") ? "\\" : "/";
}

function joinPath(root: string, name: string): string {
  const base = root.replace(/[\\/]+$/, "");
  return `${base}${separatorOf(root)}${name}`;
}

/** Get the parent directory (`/docs/notes/a.md` → `/docs/notes`). */
export function parentOf(path: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index > 0 ? path.slice(0, index) : "/";
}

/** Get the filename (`/docs/a.md` → `a.md`). */
export function fileNameOf(path: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index >= 0 ? path.slice(index + 1) : path;
}

export function createFileWorkspaceBackend(
  root: string,
  deps: FileBackendDeps,
): FileWorkspaceBackend {
  const trashDir = joinPath(root, ".vellink-trash");
  /** Hidden directory: the file walker skips dot-directories, so conflict copies never become notes. */
  const conflictDir = joinPath(root, ".vellink-conflicts");
  const fallbackName = root.split(/[\\/]/).filter(Boolean).pop() ?? "Untitled";
  /** Paths already issued but not yet written: pressing ⌘N twice won't produce the same filename. */
  const reserved = new Set<string>();
  /** One side copy per document, refreshed on every refused save instead of piling up files. */
  const conflictCopies = new Map<string, string>();

  const conflictCopyPath = (path: string): string => {
    const existing = conflictCopies.get(path);
    if (existing) return existing;
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
    const base = fileNameOf(path).replace(/\.(md|markdown)$/i, "");
    const copy = joinPath(conflictDir, `${stamp}-${slugifyTitle(base)}.md`);
    conflictCopies.set(path, copy);
    return copy;
  };

  const toDoc = (entry: FileEntry, source: string): WorkspaceDoc => ({
    id: entry.path,
    title: docTitle(source, fallbackName),
    source,
    // Content read from disk is the saved version
    savedSource: source,
    createdAt: entry.modified,
    updatedAt: entry.modified,
  });

  const rootKey = () => root.replace(/[\\/]+$/, "");

  /**
   * Pick a non-conflicting `.md` filename in `dir`.
   *
   * `keep` is the document's current path: it obviously "exists" on disk but doesn't count as a
   * reservation, so when the title is unchanged the calculation returns it as-is (the caller uses
   * this to decide no rename is needed).
   */
  const uniquePathIn = async (dir: string, title: string, keep?: string): Promise<string> => {
    const entries = await deps.list(root);
    const taken = new Set(
      entries
        .filter((entry) => parentOf(entry.path) === dir)
        .map((entry) => entry.name.toLowerCase()),
    );
    const keepName = keep ? fileNameOf(keep).toLowerCase() : null;
    const base = slugifyTitle(title);
    // Append a number on name collisions, matching Finder / Explorer behavior
    for (let index = 1; index <= 999; index += 1) {
      const name = index === 1 ? `${base}.md` : `${base}-${index}.md`;
      const candidate = joinPath(dir, name);
      // A case-only difference isn't a rename: macOS / Windows filesystems are case-insensitive anyway,
      // and renaming back and forth would just generate a pile of meaningless disk events
      if (candidate.toLowerCase() === keep?.toLowerCase()) return keep!;
      const lower = name.toLowerCase();
      if (taken.has(lower) && lower !== keepName) continue;
      if (reserved.has(candidate)) continue;
      reserved.add(candidate);
      return candidate;
    }
    const fallback = joinPath(dir, `${base}-${Date.now().toString(36)}.md`);
    reserved.add(fallback);
    return fallback;
  };

  return {
    kind: "files",
    root,
    trashDir,

    pathFor(title) {
      return joinPath(root, `${slugifyTitle(title)}.md`);
    },

    newPath(title) {
      return uniquePathIn(rootKey(), title);
    },

    newPathIn(dir, title) {
      return uniquePathIn(dir, title);
    },

    async pathForTitle(title, keep) {
      const dir = keep ? parentOf(keep) : rootKey();
      const target = await uniquePathIn(dir, title, keep);
      // Reserve the chosen path before it hits disk, so two docs in the same second can't claim one name
      if (target !== keep) reserved.add(target);
      return target;
    },

    async rename(from, to) {
      try {
        await deps.rename(from, to);
      } finally {
        reserved.delete(to);
        reserved.delete(from);
      }
    },

    async load() {
      const entries = await deps.list(root);
      const docs = await Promise.all(
        entries.map(async (entry) => {
          try {
            return toDoc(entry, await deps.read(entry.path));
          } catch {
            // A single failed read (permissions, being written) shouldn't bring down the whole workspace
            return null;
          }
        }),
      );
      return docs.filter((doc): doc is WorkspaceDoc => doc !== null);
    },

    async save(doc) {
      // Compare-and-swap on content: the external-change detector deliberately lets dirty docs
      // win, so a save is the only place where an outside edit (VS Code, git pull, sync drive,
      // another window) could be silently swallowed. Refuse that instead.
      let disk: string | null = null;
      try {
        disk = await deps.read(doc.id);
      } catch {
        // No file yet: the first write of a new document is always allowed.
      }
      if (disk !== null && disk !== doc.savedSource) {
        // Preserve the user's work in a hidden side copy (refreshed on each refused save) and
        // leave the original file exactly as the outside editor left it.
        const copy = conflictCopyPath(doc.id);
        await deps.write(copy, doc.source);
        throw new ExternalConflictError(doc.id, copy, disk);
      }

      try {
        // Pass the snapshot we just validated so the native layer re-checks it right before its
        // atomic rename. This closes the TOCTOU window between our read above and the actual write.
        // A brand-new file has no disk snapshot to compare (and may carry a template savedSource),
        // so leave `expected` undefined — that is an unconditional first write.
        await deps.write(doc.id, doc.source, disk === null ? undefined : doc.savedSource);
      } catch (error) {
        if (!isCasConflict(error)) throw error;
        // The file changed between our read and the rename. Nothing was overwritten (the native
        // layer refused). Capture the newest disk text for the resolution panel, keep the user's
        // work in the side copy, and surface the same conflict as the frontend-level check.
        const copy = conflictCopyPath(doc.id);
        await deps.write(copy, doc.source);
        let latest: string | null = null;
        try {
          latest = await deps.read(doc.id);
        } catch {
          // File vanished after the refused write: fall back to the snapshot we validated.
        }
        throw new ExternalConflictError(doc.id, copy, latest ?? doc.savedSource);
      }
      conflictCopies.delete(doc.id);
      // After the write, the path appears in directory listings and the reservation can be released
      reserved.delete(doc.id);
    },

    async remove(id) {
      await deps.trash(id, trashDir);
      reserved.delete(id);
    },

    async trashFolder(dir) {
      await deps.trashFolder(dir, trashDir);
    },

    async listMeta() {
      return deps.list(root);
    },

    read(id) {
      return deps.read(id);
    },

    async forceWrite(id, source) {
      await deps.write(id, source);
      conflictCopies.delete(id);
      reserved.delete(id);
    },

    async discardConflictCopy(id) {
      const copy = conflictCopies.get(id);
      if (!copy) return;
      try {
        await deps.trash(copy, trashDir);
      } catch {
        // Best effort: a stale side copy in a hidden folder is harmless if removal fails.
      }
      conflictCopies.delete(id);
    },
  };
}

/**
 * Wrap a folder backend so the workspace exposes exactly one document: the picked file.
 *
 * Read paths (`load`/`listMeta`) are filtered down to the single path, so external-change
 * detection, reconciliation and every other folder-mode feature keep working unchanged —
 * sibling files on disk are simply invisible to the workspace. Writes go through unchanged.
 * When the user creates a document while in single-file mode, the App switches to the file's
 * parent folder instead, so nothing new can be "lost" outside the filter.
 */
export function createSingleFileBackend(
  inner: FileWorkspaceBackend,
  filePath: string,
): FileWorkspaceBackend {
  const allowed = (path: string) => path === filePath;
  return {
    ...inner,
    async load() {
      const docs = await inner.load();
      const only = docs?.filter((doc) => allowed(doc.id)) ?? null;
      return only && only.length > 0 ? only : null;
    },
    async listMeta() {
      return (await inner.listMeta()).filter((entry) => allowed(entry.path));
    },
  };
}
