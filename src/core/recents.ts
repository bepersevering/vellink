/**
 * Recently visited documents (G6) — a capped, deduplicated MRU list that survives restarts.
 *
 * Kept separate from the file/folder recents in the app model: that list tracks which paths
 * the user opened in the file picker; this one tracks which notes they actually read.
 */

import { createStore, storage, type Store } from "./persist";

export interface RecentDoc {
  id: string;
  title: string;
  at: number;
}

export type RecentsState = readonly RecentDoc[];

export const EMPTY_RECENTS: RecentsState = [];
export const RECENTS_LIMIT = 20;

export function normalizeRecents(raw: unknown): RecentsState {
  if (!Array.isArray(raw)) return EMPTY_RECENTS;
  const seen = new Set<string>();
  const out: RecentDoc[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    if (typeof item.id !== "string" || !item.id || seen.has(item.id)) continue;
    const at = typeof item.at === "number" && Number.isFinite(item.at) ? item.at : 0;
    seen.add(item.id);
    out.push({
      id: item.id,
      title: typeof item.title === "string" && item.title ? item.title : item.id,
      at,
    });
  }
  return out.slice(0, RECENTS_LIMIT);
}

/** Touch a document: move it to the front, refresh its title, drop the oldest entry. */
export function touchRecent(
  state: RecentsState,
  id: string,
  title: string,
  now = Date.now(),
): RecentsState {
  if (!id) return state;
  const entry: RecentDoc = { id, title: title || id, at: now };
  const next = [entry, ...state.filter((item) => item.id !== id)];
  return next.slice(0, RECENTS_LIMIT);
}

export function clearRecents(): RecentsState {
  return EMPTY_RECENTS;
}

/** Drop ids that no longer exist in the workspace (called after library reloads). */
export function pruneRecents(state: RecentsState, existingIds: ReadonlySet<string>): RecentsState {
  return state.filter((item) => existingIds.has(item.id));
}

const STORAGE_KEY = "vellink:recent-docs:v1";

export function createRecentsStore(
  backend?: Parameters<typeof createStore>[0]["backend"],
): Store<RecentsState> {
  return createStore<RecentsState>({
    key: STORAGE_KEY,
    fallback: EMPTY_RECENTS,
    normalize: normalizeRecents,
    backend: backend ?? storage,
  });
}
