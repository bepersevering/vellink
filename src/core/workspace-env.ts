/**
 * Decide where documents live at startup.
 *
 * Desktop: read/write a real local folder (default `~/Documents/Vellink`, switchable).
 * Browser: fall back to browser storage — same features, but data stays in the browser.
 *
 * The choice is persisted through the storage port and reused on next launch; switching folders writes
 * the new value then reloads, so the workspace, undo stack and plugins are all rebuilt for the
 * new folder and there's no half-switched state.
 */

import { log } from "./log";
import { storage } from "./persist";
import { desktopFs, isDesktop } from "./desktop/bridge";
import {
  createFileWorkspaceBackend,
  createSingleFileBackend,
  type FileWorkspaceBackend,
} from "./workspace-fs";
import { createLocalWorkspaceBackend, type WorkspaceBackend } from "./workspace-storage";

export interface WorkspaceEnv {
  kind: "files" | "browser";
  backend: WorkspaceBackend;
  /** File backend only; null in the browser. */
  files: FileWorkspaceBackend | null;
  root: string | null;
  /** First use of this folder: seed documents may be written. */
  fresh: boolean;
  /** Single-file mode: the workspace exposes exactly this one document. */
  singleFile: string | null;
}

const ROOT_KEY = "vellink:workspace-root";
const FILE_KEY = "vellink:workspace-file";

export function storedRoot(): string | null {
  const value = storage.get(ROOT_KEY);
  return value && value.trim().length > 0 ? value : null;
}

export function persistRoot(root: string): void {
  // Private mode degrades to a session-only value; the folder must be picked again next launch.
  storage.set(ROOT_KEY, root);
}

/** Single-file mode: the workspace shows exactly this document (empty string clears the mode). */
export function persistWorkspaceFile(path: string): void {
  if (path) storage.set(FILE_KEY, path);
  else storage.remove(FILE_KEY);
}

export function storedWorkspaceFile(): string | null {
  const value = storage.get(FILE_KEY);
  return value && value.trim().length > 0 ? value : null;
}

/** Open a single .md file as the whole workspace (App reloads after calling this). */
export async function openSingleFile(path: string): Promise<void> {
  persistWorkspaceFile(path);
  // The workspace root becomes the file's parent folder: watch, reveal and rename all operate there.
  persistRoot(parentDirOf(path));
}

export async function switchToFolderRoot(root: string): Promise<void> {
  persistWorkspaceFile("");
  persistRoot(root);
}

function parentDirOf(path: string): string {
  const parts = path.split(/[\\/]/);
  parts.pop();
  return parts.join("/") || path;
}

export async function resolveWorkspaceEnv(): Promise<WorkspaceEnv> {
  if (!isDesktop()) {
    return {
      kind: "browser",
      backend: createLocalWorkspaceBackend(),
      files: null,
      root: null,
      // Empty browser storage means first use; seed two documents as well
      fresh: true,
      singleFile: null,
    };
  }

  try {
    const singleFile = storedWorkspaceFile();
    let root = singleFile ? parentDirOf(singleFile) : storedRoot();
    let fresh = false;
    if (!root) {
      root = await desktopFs.defaultRoot();
      fresh = true;
      persistRoot(root);
    }
    await desktopFs.ensureDir(root);
    // Bind the active workspace root into every native FS call. The Rust layer canonicalizes
    // both sides and rejects `..` / symlink escapes, so a bad path can never read or mutate a
    // file outside this folder. The dialog-import read is the one deliberate exception and
    // calls `desktopFs.read(path)` directly without a root.
    const scopedDeps = {
      list: (r: string) => desktopFs.list(r),
      read: (path: string) => desktopFs.read(path, root),
      write: (path: string, contents: string, expected?: string) =>
        desktopFs.write(path, contents, expected, root),
      trash: (path: string, trashDir: string) => desktopFs.trash(path, trashDir, root),
      trashFolder: (path: string, trashDir: string) => desktopFs.trashFolder(path, trashDir, root),
      rename: (from: string, to: string) => desktopFs.rename(from, to, root),
    };
    let files: FileWorkspaceBackend = createFileWorkspaceBackend(root, scopedDeps);
    if (singleFile) {
      // Sibling files stay on disk but are invisible to this workspace.
      files = createSingleFileBackend(files, singleFile);
    }
    return { kind: "files", backend: files, files, root, fresh, singleFile };
  } catch (error) {
    // An unusable folder (permissions, read-only disk) must not block startup: fall back to browser storage and keep the data
    log.warn("workspace", "local folder unavailable, falling back to browser storage", error);
    return {
      kind: "browser",
      backend: createLocalWorkspaceBackend(),
      files: null,
      root: null,
      fresh: false,
      singleFile: null,
    };
  }
}
