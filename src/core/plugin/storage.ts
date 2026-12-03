/**
 * Persistent plugin storage.
 *
 * `createMemoryStorage()` is fine for tests and for stateless plugins, but the official
 * services keep user configuration here (AI base URL / model / account, WebDAV settings).
 * Memory storage silently drops all of that on reload, which looks like "Save did nothing".
 * This implementation keeps the same PluginStorage contract but writes through the single
 * persistence port, so a reload restores exactly what the user saved.
 *
 * One key holds all plugins: `{ [pluginId]: { [key]: value } }`. Values are JSON so a plugin
 * can store structured settings; corrupt buckets are dropped individually rather than
 * taking every plugin's configuration down with them.
 */
import { createStore, type BackendInput } from "../persist";
import type { PluginStorage } from "./runtime";

const KEY = "vellink:plugin-storage:v1";
type Buckets = Record<string, Record<string, unknown>>;

function isBucketMap(value: unknown): value is Buckets {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).every(
    (bucket) => bucket && typeof bucket === "object" && !Array.isArray(bucket),
  );
}

export function createPersistentStorage(backend?: BackendInput): PluginStorage {
  const store = createStore<Buckets>({
    key: KEY,
    version: 1,
    fallback: {},
    normalize: (raw) => (isBucketMap(raw) ? raw : {}),
    backend,
  });

  const bucket = (pluginId: string): Record<string, unknown> => {
    const all = store.get();
    const existing = all[pluginId];
    return existing && typeof existing === "object" && !Array.isArray(existing) ? existing : {};
  };

  const write = (pluginId: string, next: Record<string, unknown>) => {
    store.set({ ...store.get(), [pluginId]: next });
  };

  return {
    get(pluginId, key) {
      return bucket(pluginId)[key];
    },
    set(pluginId, key, value) {
      write(pluginId, { ...bucket(pluginId), [key]: value });
    },
    delete(pluginId, key) {
      const next = { ...bucket(pluginId) };
      delete next[key];
      write(pluginId, next);
    },
    all(pluginId) {
      return { ...bucket(pluginId) };
    },
    clear(pluginId) {
      const all = { ...store.get() };
      delete all[pluginId];
      store.set(all);
    },
  };
}
