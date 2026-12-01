/**
 * Decide where documents live at startup.
 *
 * Desktop: read/write a real local folder (default `~/Documents/Vellink`, switchable).
 * Browser: fall back to localStorage — same features, but data stays in the browser.
 *
 * The choice is persisted in localStorage and reused on next launch; switching folders writes
 * the new value then reloads, so the workspace, undo stack and plugins are all rebuilt for the
 * new folder and there's no half-switched state.
 */

import { log } from "./log";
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

function safeGet(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function storedRoot(): string | null {
  const value = safeGet(ROOT_KEY);
  return value && value.trim().length > 0 ? value : null;
}

export function persistRoot(root: string): void {
  try {
    globalThis.localStorage?.setItem(ROOT_KEY, root);
  } catch {
    // Private mode may block writes: the current session still works, but the folder must be picked again next time
  }
}

/** Single-file mode: the workspace shows exactly this document (empty string clears the mode). */
export function persistWorkspaceFile(path: string): void {
  try {
    if (path) globalThis.localStorage?.setItem(FILE_KEY, path);
    else globalThis.localStorage?.removeItem(FILE_KEY);
  } catch {
    /* in-memory only */
  }
}

export function storedWorkspaceFile(): string | null {
  const value = safeGet(FILE_KEY);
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
      // Empty localStorage in the browser means first use; seed two documents as well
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
    let files: FileWorkspaceBackend = createFileWorkspaceBackend(root, desktopFs);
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
