/**
 * Installed third-party plugin records.
 *
 * The browser has no filesystem, so an installed bundle is stored as text in the single
 * persistence port. The ESM source is kept verbatim: the loader creates a blob URL from it on
 * every start, which keeps the trust boundary obvious (we never execute a remote URL).
 *
 * Built-in plugins are discovered by the loader's glob and are intentionally absent here.
 */

import { resolveBackend, type StorageBackend } from "../persist";
import { validateManifest, type PluginManifest } from "./manifest";

const KEY = "vellink:installed-plugins:v1";
const MAX_PLUGINS = 24;

export interface InstalledPlugin {
  id: string;
  manifest: PluginManifest;
  entry: string;
  files: Array<{ path: string; code: string }>;
  installedAt: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeInstalled(raw: unknown): InstalledPlugin[] {
  if (!Array.isArray(raw)) return [];
  const out: InstalledPlugin[] = [];
  for (const item of raw.slice(0, MAX_PLUGINS)) {
    if (!isRecord(item) || typeof item.entry !== "string" || !item.entry) continue;
    try {
      const manifest = validateManifest(item.manifest);
      if (!/\.(js|mjs)$/.test(manifest.entry.replace(/^\.\//, ""))) continue;
      out.push({
        id: manifest.id,
        manifest,
        entry: item.entry,
        files: Array.isArray(item.files)
          ? item.files
              .filter(
                (f): f is { path: string; code: string } =>
                  isRecord(f) && typeof f.path === "string" && typeof f.code === "string",
              )
              .slice(0, 64)
          : [],
        installedAt:
          typeof item.installedAt === "number" && Number.isFinite(item.installedAt)
            ? item.installedAt
            : Date.now(),
      });
    } catch {
      // One corrupt record must not prevent the other plugins from loading.
    }
  }
  return out;
}

export function loadInstalled(backend?: StorageBackend | null): InstalledPlugin[] {
  try {
    return normalizeInstalled(JSON.parse(resolveBackend(backend).get(KEY) ?? "[]"));
  } catch {
    return [];
  }
}

export function saveInstalled(list: InstalledPlugin[], backend?: StorageBackend | null): boolean {
  try {
    resolveBackend(backend).set(KEY, JSON.stringify(normalizeInstalled(list)));
    return true;
  } catch {
    // Private mode / quota: keep the session copy but report failure to the caller.
    return false;
  }
}

/** Install or replace by id; replacement preserves the original install timestamp. */
export function upsertInstalled(
  list: InstalledPlugin[],
  plugin: Omit<InstalledPlugin, "installedAt">,
  now = Date.now(),
): InstalledPlugin[] {
  const previous = list.find((item) => item.id === plugin.id);
  const record: InstalledPlugin = { ...plugin, installedAt: previous?.installedAt ?? now };
  return [...list.filter((item) => item.id !== plugin.id), record].slice(-MAX_PLUGINS);
}

export function removeInstalled(list: InstalledPlugin[], id: string): InstalledPlugin[] {
  return list.filter((item) => item.id !== id);
}

/** Human-readable risk text assembled by the host, never by the plugin itself. */
export function permissionLabels(permissions: readonly string[]): string[] {
  const labels: Record<string, string> = {
    storage: "Store plugin settings and private data",
    "documents:read": "Read the current document",
    "documents:write": "Edit documents",
    network: "Make network requests",
    credentials: "Access saved credentials",
    ai: "Use the AI provider",
    shell: "Run local commands",
  };
  return [...new Set(permissions)].map((permission) => labels[permission] ?? permission);
}
