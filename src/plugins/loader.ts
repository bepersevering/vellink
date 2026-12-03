/**
 * 浏览器/Tauri 侧的插件发现与 ESM 动态加载。
 *
 * import.meta.glob 由 Vite 静态分析：开发时热更新、打包时按需分块。
 * 未来接社区插件目录时，只需把 glob 换成 VFS 枚举 + 动态 import URL，
 * 运行时（core/plugin/runtime.ts）不用改。
 */

import { validateManifest } from "../core/plugin/manifest";
import { readPluginEnabled } from "../core/plugin/enabled";
import { PluginRuntime, type PluginModule } from "../core/plugin/runtime";
import { createPersistentStorage } from "../core/plugin/storage";
import type { RuntimeConfig } from "../core/runtime-config";
import { restoreInstalledPlugins } from "./install";

type ManifestModule = { default?: unknown };
type EntryModule = { default?: PluginModule } & PluginModule;

const manifestModules = import.meta.glob<ManifestModule>("./*/manifest.json", { eager: true });
const entryModules = import.meta.glob<EntryModule>("./*/index.ts");

export interface PluginLoadResult {
  runtime: PluginRuntime;
  /** manifest 校验失败 / 入口缺失 / 版本不兼容的插件，逐个记录不阻断启动。 */
  errors: Array<{ path: string; message: string }>;
}

let sharedRuntime: Promise<PluginLoadResult> | undefined;

/**
 * 应用级单例：React StrictMode 会双挂载，两次并发 import 会产生两个 runtime，
 * 同时向全局命令表注册同一插件命令而撞名。这里把首次创建缓存起来，所有调用方共享。
 */
export function createPluginRuntime(config: RuntimeConfig): Promise<PluginLoadResult> {
  if (!sharedRuntime) sharedRuntime = loadRuntime(config);
  return sharedRuntime;
}

async function loadRuntime(config: RuntimeConfig): Promise<PluginLoadResult> {
  const runtime = new PluginRuntime({
    commandRegistry: config.commandRegistry,
    eventBus: config.eventBus,
    contributions: config.contributions,
    getStore: config.getStore,
    notify: config.notify,
    credentialStore: config.credentialStore,
    // Official plugins keep user configuration here (AI model, WebDAV profile).
    // Memory storage would make "Save" look successful yet lose everything on reload.
    storage: createPersistentStorage(),
  });
  const errors: PluginLoadResult["errors"] = [];

  for (const [manifestPath, manifestModule] of Object.entries(manifestModules)) {
    try {
      const manifest = validateManifest(manifestModule.default);
      const entryPath = manifestPath.replace(/manifest\.json$/, "index.ts");
      const loadEntry = entryModules[entryPath];
      if (!loadEntry) throw new Error(`插件入口缺失: ${entryPath}`);
      const module = await loadEntry();
      const plugin = module.default ?? module;
      runtime.install(manifest, plugin, readPluginEnabled(manifest.id));
    } catch (error) {
      errors.push({
        path: manifestPath,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // User-installed bundles live in storage; one broken bundle is reported, not fatal.
  await restoreInstalledPlugins(runtime, errors);

  await runtime.activateStartup();
  return { runtime, errors };
}
