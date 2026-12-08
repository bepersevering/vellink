/**
 * Sync baselines: the last known common ancestor for each document.
 *
 * A three-way merge needs three texts — ours, theirs and the version both came from. Without
 * the third, every divergent document is a conflict and sync can never make progress. Baselines
 * are written only after a successful apply, so a failed upload/download can never poison the
 * next plan into thinking both sides agreed on something they did not.
 *
 * This module owns persistence. `createStore` gives us versioned envelopes and a memory fallback
 * in private mode; no other module reads the storage key.
 */

import { createStore, type Store } from "../persist";
import { hashContent } from "./engine";
import { normalizePath, type VfsPath } from "../vfs/types";

export interface SyncBaseline {
  path: VfsPath;
  etag?: string;
  hash: string;
  /** Ancestor text, kept so merge3 can diff both sides against the same starting point. */
  content: string;
}

export type BaselineMap = Record<string, SyncBaseline>;

const KEY = "vellink-sync-baselines:v1";

/** Coerce hostile persisted input into a clean map, dropping anything malformed. */
export function normalizeBaselines(raw: unknown): BaselineMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: BaselineMap = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const item = value as Record<string, unknown>;
    if (typeof item.content !== "string") continue;
    let path: VfsPath;
    try {
      path = normalizePath(typeof item.path === "string" ? item.path : key);
    } catch {
      continue;
    }
    const hash = typeof item.hash === "string" ? item.hash : hashContent(item.content);
    out[path] = {
      path,
      hash,
      content: item.content,
      ...(typeof item.etag === "string" ? { etag: item.etag } : {}),
    };
  }
  return out;
}

export interface BaselineStore {
  all(): BaselineMap;
  get(path: string): SyncBaseline | undefined;
  /** Record a baseline after a successful write; accepts either side's observed etag. */
  record(path: string, content: string, etag?: string): void;
  forget(path: string): void;
  clear(): void;
}

/** Wrap a typed store; injectable for tests. */
export function createBaselineStore(store: Store<BaselineMap>): BaselineStore {
  return {
    all: () => ({ ...store.get() }),
    get: (path) => {
      try {
        return store.get()[normalizePath(path)];
      } catch {
        return undefined;
      }
    },
    record: (path, content, etag) => {
      const normalized = normalizePath(path);
      const next = { ...store.get() };
      next[normalized] = {
        path: normalized,
        content,
        hash: hashContent(content),
        ...(etag ? { etag } : {}),
      };
      store.set(next);
    },
    forget: (path) => {
      try {
        const next = { ...store.get() };
        delete next[normalizePath(path)];
        store.set(next);
      } catch {
        // Nothing to forget for a malformed path.
      }
    },
    clear: () => store.set({}),
  };
}

/** The browser/desktop store used by the app; tests should use `createBaselineStore` directly. */
export function defaultBaselineStore(): BaselineStore {
  return createBaselineStore(
    createStore<BaselineMap>({
      key: KEY,
      version: 1,
      fallback: {},
      normalize: normalizeBaselines,
    }),
  );
}
