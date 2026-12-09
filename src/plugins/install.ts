/**
 * Third-party plugin installation (G12).
 *
 * Built-ins come from the bundle via `import.meta.glob`; user plugins live in the persistence
 * port as validated source text and are loaded from a blob URL at runtime. Blob URLs keep the
 * ESM import inside the app origin — no remote code, no filesystem path, no eval — and are
 * revoked immediately after import so the source is not left addressable.
 *
 * All validation (archive shape, manifest, sizes) happens in core before a single byte is
 * stored. The UI shows the permission list and asks for confirmation before calling `install`.
 */

import { storage } from "../core/persist";
import { forgetPluginEnabled, persistPluginEnabled } from "../core/plugin/enabled";
import {
  inspectPluginPackage,
  PluginPackageError,
  type PluginPackage,
} from "../core/plugin/package";
import {
  loadInstalled,
  removeInstalled,
  saveInstalled,
  upsertInstalled,
  type InstalledPlugin,
} from "../core/plugin/installed";
import type { PluginRuntime, PluginModule } from "../core/plugin/runtime";
import { verifyPluginSignature } from "../core/plugin/signature";

export { PluginPackageError };
export type { PluginPackage };

/** Injectable so unit tests can exercise the flow without a browser ESM loader. */
export interface InstallPorts {
  importModule: (url: string) => Promise<PluginModule>;
  createObjectUrl: (source: string) => string;
  revokeObjectUrl: (url: string) => void;
  now?: () => number;
}

export const browserInstallPorts: InstallPorts = {
  importModule: (url) => import(/* @vite-ignore */ url) as Promise<PluginModule>,
  createObjectUrl: (source) => URL.createObjectURL(new Blob([source], { type: "text/javascript" })),
  revokeObjectUrl: (url) => URL.revokeObjectURL(url),
};

function moduleOf(loaded: PluginModule): PluginModule {
  return (loaded as { default?: PluginModule }).default ?? loaded;
}

export async function loadPluginModule(
  source: string,
  ports: InstallPorts = browserInstallPorts,
): Promise<PluginModule> {
  const url = ports.createObjectUrl(source);
  try {
    return moduleOf(await ports.importModule(url));
  } finally {
    ports.revokeObjectUrl(url);
  }
}

/** Parse + permission-gate + persist + install. Returns the resulting plugin summary. */
export interface InstallSecurity {
  /** signer id → Ed25519 public key. Packages with a signature must verify against this list. */
  trustedKeys?: Readonly<Record<string, string | CryptoKey>>;
  /** Reject packages that carry no signature at all. Default false to keep self-built plugins usable. */
  requireSignature?: boolean;
  cryptoImpl?: Pick<Crypto, "subtle">;
}

export async function installPluginPackage(
  runtime: PluginRuntime,
  bytes: Uint8Array,
  ports: InstallPorts = browserInstallPorts,
  security: InstallSecurity = {},
): Promise<{ id: string }> {
  const pkg = await inspectPluginPackage(bytes);
  await verifyPluginSignature(
    { manifest: pkg.manifest as unknown as Record<string, unknown>, files: pkg.files },
    {
      trustedKeys: security.trustedKeys ?? {},
      allowUnsigned: !security.requireSignature,
      cryptoImpl: security.cryptoImpl,
    },
  );
  const module = await loadPluginModule(pkg.entry, ports);
  // Install into the runtime first: if the id collides or a contribution is invalid, no bytes
  // are persisted. Persistence failure after a successful install is reported but non-fatal.
  runtime.install(pkg.manifest, module, true);
  const installed = upsertInstalled(loadInstalled(storage), {
    id: pkg.manifest.id,
    manifest: pkg.manifest,
    entry: pkg.entry,
    files: pkg.files,
  });
  persistPluginEnabled(pkg.manifest.id, true);
  if (!saveInstalled(installed, storage))
    throw new PluginPackageError("plugin is active for this session but storage is unavailable");
  await runtime.activateStartup();
  return { id: pkg.manifest.id };
}

/** Uninstall: stop the plugin, drop its private data and remove its persisted bundle. */
export async function uninstallPlugin(
  runtime: PluginRuntime,
  id: string,
  installed: InstalledPlugin[] = loadInstalled(storage),
): Promise<InstalledPlugin[]> {
  if (installed.some((item) => item.id === id)) {
    const next = removeInstalled(installed, id);
    saveInstalled(next, storage);
  }
  await runtime.uninstall(id);
  forgetPluginEnabled(id); // a re-install starts enabled again
  return installed.filter((item) => item.id !== id);
}

/** Rehydrate installed user plugins into a fresh runtime. One broken bundle never blocks others. */
export async function restoreInstalledPlugins(
  runtime: PluginRuntime,
  errors: Array<{ path: string; message: string }> = [],
  ports: InstallPorts = browserInstallPorts,
): Promise<void> {
  for (const record of loadInstalled(storage)) {
    try {
      const module = await loadPluginModule(record.entry, ports);
      runtime.install(record.manifest, module, true);
    } catch (error) {
      errors.push({
        path: `installed:${record.id}`,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
