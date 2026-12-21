/**
 * 桌面端原生能力桥。
 *
 * 网页版 / CI 里没有 Tauri 运行时，所以：
 * 1. 每个调用先过 isDesktop() 守卫；
 * 2. `@tauri-apps/api` 一律动态 import，网页构建把它拆成独立 chunk，
 *    既不进主包，也不会在浏览器里因缺少 `__TAURI_INTERNALS__` 抛错。
 */

import { diagnostics } from "../diagnostics";

export interface FsEntry {
  path: string;
  name: string;
  size: number;
  modified: number;
}

/** Wire shape of `lock::LockInfo` from the Rust side. */
export interface DesktopLockInfo {
  path: string;
  owner: string;
  host: string;
  pid: number;
  since: number;
  renewed: number;
}

/** 是否运行在 Tauri 壳里（桌面端）。 */
export function isDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Window label used as the lock owner; browser mode returns null and the caller generates a tab id. */
export async function currentWindowLabel(): Promise<string | null> {
  if (!isDesktop()) return null;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().label;
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isDesktop()) throw new Error("desktop runtime unavailable");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

export const desktopFs = {
  defaultRoot: () => call<string>("fs_default_root"),
  ensureDir: (path: string) => call<void>("fs_ensure_dir", { path }),
  list: (root: string) => call<FsEntry[]>("fs_list_markdown", { root }),
  /**
   * `root` restricts the read to the active workspace (the native layer canonicalizes both
   * paths and rejects `..` / symlink escapes). Only the dialog-import path — which deliberately
   * reads a user-picked file outside the workspace — omits it.
   */
  read: (path: string, root?: string) =>
    call<string>("fs_read_markdown", { path, root: root ?? null }),
  /**
   * `expected` is the snapshot the caller last read. When provided, the native layer re-checks
   * it immediately before replacing the file and rejects with a `VELLINK_CAS_CONFLICT:` error if
   * the disk changed in between — closing the read→write TOCTOU window. Omit it for unconditional
   * writes (new files, imports, exports, conflict side copies).
   */
  write: (path: string, contents: string, expected?: string, root?: string) =>
    call<FsEntry>("fs_write_markdown", {
      path,
      contents,
      expected: expected ?? null,
      root: root ?? null,
    }),
  trash: (path: string, trashDir: string, root?: string) =>
    call<string>("fs_trash_markdown", { path, trash_dir: trashDir, root: root ?? null }),
  /** 把整个子文件夹移入回收站目录（文件夹树删除）。 */
  trashFolder: (path: string, trashDir: string, root?: string) =>
    call<string>("fs_trash_folder", { path, trash_dir: trashDir, root: root ?? null }),
  rename: (from: string, to: string, root?: string) =>
    call<FsEntry>("fs_rename_markdown", { from, to, root: root ?? null }),
  reveal: (path: string) => call<void>("fs_reveal", { path }),
  /** Advisory document lock; owner is the WebView window label. */
  lock: (root: string, path: string, owner: string) =>
    call<DesktopLockInfo>("fs_lock_acquire", { root, path, owner }),
  unlock: (root: string, path: string, owner: string) =>
    call<void>("fs_lock_release", { root, path, owner }),
  renewLock: (root: string, path: string, owner: string) =>
    call<DesktopLockInfo | null>("fs_lock_renew", { root, path, owner }),
  unlockAll: (owner: string) => call<void>("fs_lock_release_all", { owner }),
  /** 递归监听目录；事件通过 onFsChanged 推回来。 */
  watch: (root: string) => call<void>("fs_watch_start", { root }),
  unwatch: () => call<void>("fs_watch_stop"),
};

/**
 * 导出相关的原生能力。
 *
 * `writeText` 与工作区写入分开：工作区只认 `.md`（不允许编辑器把任意文件
 * 当笔记打开），导出则要写 `.html` 这类「给别人的文件」。
 */
/** OS credential store — only available in the signed desktop shell. */
export const desktopKeychain = {
  get: (service: string, account: string) =>
    call<string | null>("keychain_get", { service, account }),
  set: (service: string, account: string, secret: string) =>
    call<void>("keychain_set", { service, account, secret }),
  delete: (service: string, account: string) => call<void>("keychain_delete", { service, account }),
};

export const desktopExport = {
  writeText: (path: string, contents: string) =>
    call<void>("export_write_text", { path, contents }),
  writeBytes: (path: string, data: Uint8Array) =>
    call<void>("export_write_bytes", { path, data: Array.from(data) }),
  /** 调起系统打印对话框（PDF 由用户在里面选「存储为 PDF」）。 */
  print: () => call<void>("export_print"),
};

/**
 * 图片资产：写入工作区的 `.vellink-assets/`，导出时再读回来内嵌。
 * `Uint8Array` 要走 IPC 必须展开成普通数组，JSON 不会序列化 typed array 的字节。
 */
export const desktopAssets = {
  /** `folder` defaults to `.vellink-assets` on the Rust side; pass the configured folder otherwise. */
  write: (root: string, name: string, bytes: Uint8Array, folder?: string) =>
    call<string>("fs_write_asset", { root, name, data: Array.from(bytes), folder }),
  read: (root: string, name: string, folder?: string) =>
    call<number[]>("fs_read_asset", { root, name, folder }),
  /** 导入 md 时读源文件旁边的图片（绝对路径 + 图片扩展名白名单）。 */
  readImage: (path: string) => call<number[]>("fs_read_image", { path }),
  list: (root: string, folder?: string) => call<string[]>("fs_list_assets", { root, folder }),
  trash: (root: string, name: string, trashDir: string, folder?: string) =>
    call<string>("fs_trash_asset", { root, name, trash_dir: trashDir, folder }),
};

/**
 * Window management: new window, always-on-top, devtools and WebView zoom.
 * Browser builds report "unavailable" through the call guard, so callers only need a boolean
 * check (`isDesktop`) to decide whether to show the menu entries.
 */
export const desktopWindow = {
  newWindow: () => call<void>("window_new"),
  toggleAlwaysOnTop: () => call<boolean>("window_toggle_always_on_top"),
  isAlwaysOnTop: () => call<boolean>("window_is_always_on_top"),
  openDevtools: () => call<void>("window_open_devtools"),
  setZoom: (scale: number) => call<number>("window_set_zoom", { scale }),
};

/** 监听器事件名，与 `src-tauri/src/fs.rs` 的 WATCH_EVENT 保持一致。 */
const FS_CHANGED = "vellink://fs-changed";

/**
 * 订阅目录变更事件。
 *
 * 返回退订函数；网页版（无 Tauri 运行时）返回空操作，调用方无需分支。
 */
export async function onFsChanged(handler: (paths: string[]) => void): Promise<() => void> {
  if (!isDesktop()) return () => undefined;
  const { listen } = await import("@tauri-apps/api/event");
  const unlisten = await listen<string[]>(FS_CHANGED, (event) => {
    // Counted at the edge, before debouncing: the interesting question ("is the watcher even
    // firing on this filesystem?") is about raw events, not about coalesced scans.
    diagnostics.count("fs.events");
    handler(Array.isArray(event.payload) ? event.payload : []);
  });
  return () => {
    void unlisten();
  };
}

/** 系统文件夹选择器；网页版返回 null（UI 据此提示仅桌面端可用）。 */
export async function pickFolder(): Promise<string | null> {
  if (!isDesktop()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({ directory: true, multiple: false });
  return typeof picked === "string" && picked.length > 0 ? picked : null;
}

/** 系统文件选择器：选一个 Markdown 文件；网页版返回 null。 */
export async function pickMarkdownFile(): Promise<string | null> {
  if (!isDesktop()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({
    directory: false,
    multiple: false,
    filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
  });
  return typeof picked === "string" && picked.length > 0 ? picked : null;
}

export interface PickedFile {
  name: string;
  path?: string;
  text: string;
}

/**
 * 选一个或多个 Markdown 文件。
 *
 * 桌面端经系统对话框拿到绝对路径再用 fs_read_markdown 读（顺带做 BOM/CRLF
 * 归一）；网页端用隐藏 input 读 File.text()。两条路都返回同样的结构，
 * 调用方不用分辨环境。
 */
export async function pickMarkdownFiles(): Promise<PickedFile[]> {
  if (isDesktop()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({
      multiple: true,
      filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
    });
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
    const out: PickedFile[] = [];
    for (const path of paths) {
      try {
        out.push({
          name: path,
          path,
          text: await desktopFs.read(path),
        });
      } catch {
        // 单个文件读失败不该拖垮整批；交给 planImports 记为 skipped
        out.push({ name: path, path, text: "" });
      }
    }
    return out;
  }
  return pickFilesInBrowser();
}

/** 浏览器端文件选择：动态建 input，选完即移除，不留 DOM 垃圾。 */
function pickFilesInBrowser(): Promise<PickedFile[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = ".md,.markdown,text/markdown";
    input.addEventListener("change", async () => {
      const files = Array.from(input.files ?? []);
      const out: PickedFile[] = [];
      for (const file of files) {
        try {
          out.push({ name: file.name, text: await file.text() });
        } catch {
          out.push({ name: file.name, text: "" });
        }
      }
      input.remove();
      resolve(out);
    });
    // 用户取消对话框时 change 不触发：监听 focus 兜底，稍后清理
    window.addEventListener(
      "focus",
      () => {
        window.setTimeout(() => {
          if (input.isConnected) {
            input.remove();
            resolve([]);
          }
        }, 1000);
      },
      { once: true },
    );
    input.click();
  });
}
