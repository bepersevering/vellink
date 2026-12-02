/**
 * Optional Git-backed VFS (G16).
 *
 * Git is deliberately a *provider*, not a special case in the UI: `GitVfs` implements the same
 * VfsProvider interface as WebDAV, so the library-sync planner and the conflict UI work against
 * both. The host injects a tiny command port (desktop: Tauri `git_*` commands; browser: absent),
 * so this module stays testable and the WebView never shells out.
 *
 * Scope is the common worktree subset: read / write / list / delete tracked Markdown files and a
 * commit + push port. Branching, rebasing and merge drivers are out of scope on purpose.
 */

import { basicAuthHeader, type CredentialStore } from "./credentials";
import {
  VfsError,
  normalizePath,
  type VfsFile,
  type VfsListResult,
  type VfsPath,
  type VfsProvider,
  type VfsStat,
  type WriteOptions,
} from "./types";

export interface GitCommandPort {
  status(root: string): Promise<Array<{ path: string; state: string }>>;
  read(root: string, path: string): Promise<string>;
  write(root: string, path: string, content: string): Promise<void>;
  list(root: string): Promise<Array<{ path: string; hash: string }>>;
  remove(root: string, path: string): Promise<void>;
  commit(root: string, message: string): Promise<string>;
  push(root: string): Promise<void>;
  pull(root: string): Promise<void>;
}

export interface GitVfsOptions {
  root: string;
  commands: GitCommandPort;
  id?: string;
  /** Optional credential-backed HTTPS auth for push/pull; handled by the desktop command layer. */
  credentials?: CredentialStore;
  service?: string;
  account?: string;
}

/** True when a desktop command port is available; browser builds report Git as unsupported. */
export function canUseGit(port: GitCommandPort | null | undefined): port is GitCommandPort {
  return Boolean(port && typeof port.status === "function" && typeof port.commit === "function");
}

export class GitVfs implements VfsProvider {
  readonly id: string;
  private readonly root: string;
  private readonly cmd: GitCommandPort;

  constructor(options: GitVfsOptions) {
    if (!options.root) throw new VfsError(options.root, "git root is required");
    if (!canUseGit(options.commands))
      throw new VfsError(options.root, "git command port unavailable");
    this.root = options.root;
    this.cmd = options.commands;
    this.id = options.id ?? "git";
  }

  /** Map a virtual path to a repository-relative path, rejecting traversal. */
  private relative(path: VfsPath): string {
    return normalizePath(path).replace(/^\//, "");
  }

  async stat(path: VfsPath): Promise<VfsStat> {
    const clean = normalizePath(path);
    const rel = this.relative(clean);
    const entries = await this.cmd.list(this.root);
    const hit = entries.find((entry) => entry.path === rel);
    if (hit) return { path: clean, isDirectory: false, etag: hit.hash, size: 0 };
    if (rel === "") return { path: clean, isDirectory: true };
    throw new VfsError(clean, "not tracked by git");
  }

  async read(path: VfsPath): Promise<VfsFile> {
    const clean = normalizePath(path);
    const stat = await this.stat(clean);
    return { ...stat, content: await this.cmd.read(this.root, this.relative(clean)) };
  }

  async write(path: VfsPath, content: string, options: WriteOptions = {}): Promise<VfsStat> {
    const clean = normalizePath(path);
    const rel = this.relative(clean);
    if (!rel.endsWith(".md")) throw new VfsError(clean, "git provider only writes Markdown files");
    if (options.etag) {
      const current = await this.stat(clean).catch(() => undefined);
      if (current?.etag !== options.etag) throw new VfsError(clean, "ETag mismatch");
    }
    await this.cmd.write(this.root, rel, content);
    // The new blob hash is only assigned on commit; report size now rather than issuing an
    // extra list round-trip that would still show the pre-write state.
    return { path: clean, isDirectory: false, size: content.length };
  }

  async list(path: VfsPath): Promise<VfsListResult> {
    const clean = normalizePath(path);
    if (clean !== "/") throw new VfsError(clean, "git provider lists the repository root only");
    const entries = await this.cmd.list(this.root);
    return {
      entries: entries
        .filter((entry) => entry.path.endsWith(".md"))
        .map((entry) => ({
          path: normalizePath(`/${entry.path}`),
          isDirectory: false,
          etag: entry.hash,
        })),
    };
  }

  async delete(path: VfsPath): Promise<void> {
    await this.cmd.remove(this.root, this.relative(path));
  }

  async mkdir(path: VfsPath): Promise<void> {
    // Git tracks files, not empty directories; no-op keeps the VFS contract.
    void path;
  }

  watch(): () => void {
    // Git has no push channel here; the host polls via `status()` instead.
    return () => undefined;
  }

  async commit(message: string): Promise<string> {
    return this.cmd.commit(this.root, message);
  }

  async push(): Promise<void> {
    await this.cmd.push(this.root);
  }

  async pull(): Promise<void> {
    await this.cmd.pull(this.root);
  }

  status(): Promise<Array<{ path: string; state: string }>> {
    return this.cmd.status(this.root);
  }
}

/** Desktop command port; statically absent in the browser so no shell command can be reached. */
export async function desktopGitPort(): Promise<GitCommandPort | null> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const call = <T>(command: string, args: Record<string, unknown>) =>
      invoke<T>(command, { root: "", ...args });
    return {
      status: (root) => call<Array<{ path: string; state: string }>>("git_status", { root }),
      read: (root, path) => call<string>("git_read", { root, path }),
      write: (root, path, content) => call<void>("git_write", { root, path, content }),
      list: (root) => call<Array<{ path: string; hash: string }>>("git_list", { root }),
      remove: (root, path) => call<void>("git_remove", { root, path }),
      commit: (root, message) => call<string>("git_commit", { root, message }),
      push: (root) => call<void>("git_push", { root }),
      pull: (root) => call<void>("git_pull", { root }),
    };
  } catch {
    return null;
  }
}

/** Auth headers are computed by the host command layer, which owns the secret. */
export { basicAuthHeader };
