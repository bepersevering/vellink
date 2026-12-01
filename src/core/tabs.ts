/**
 * Open-document tabs (G10) — ordering, pinning and persistence rules, kept DOM-free.
 *
 * A tab is not a document: the workspace still owns every document, and closing a tab
 * only removes it from this list (the file stays in the tree, autosave keeps running).
 * That separation is why this module never touches sources or stores.
 *
 * Pinned tabs always sit to the left of unpinned ones. Rather than special-casing every
 * operation, the invariant is re-established by `normalize()` after each change.
 */

export interface TabsState {
  /** Open document ids, left to right. */
  ids: readonly string[];
  /** Subset of `ids` that cannot be closed and stays at the front. */
  pinned: readonly string[];
}

export const EMPTY_TABS: TabsState = { ids: [], pinned: [] };

/** Pinned first (in their existing relative order), then the rest in their existing order. */
function normalize(ids: readonly string[], pinned: readonly string[]): TabsState {
  const unique = [...new Set(ids)];
  const pinSet = new Set(pinned.filter((id) => unique.includes(id)));
  return {
    ids: [...unique.filter((id) => pinSet.has(id)), ...unique.filter((id) => !pinSet.has(id))],
    pinned: unique.filter((id) => pinSet.has(id)),
  };
}

/** Open a document, appending it if it is not already open. Returns the same object when nothing changes. */
export function openTab(state: TabsState, id: string): TabsState {
  if (state.ids.includes(id)) return state;
  return normalize([...state.ids, id], state.pinned);
}

/** Remove a tab. The document itself is untouched. */
export function closeTab(state: TabsState, id: string): TabsState {
  if (!state.ids.includes(id)) return state;
  return normalize(
    state.ids.filter((next) => next !== id),
    state.pinned.filter((next) => next !== id),
  );
}

/**
 * Which tab takes focus after `closedId` goes away: the one to its right, else the one to
 * its left, else null. Closing a background tab must not disturb the active one, so the
 * caller passes `activeId` and gets it back unchanged unless it is the one being closed.
 */
export function nextActiveAfterClose(
  state: TabsState,
  closedId: string,
  activeId: string | null,
): string | null {
  if (activeId !== closedId) return activeId;
  const index = state.ids.indexOf(closedId);
  if (index === -1) return activeId;
  const remaining = state.ids.filter((id) => id !== closedId);
  if (remaining.length === 0) return null;
  return remaining[Math.min(index, remaining.length - 1)];
}

/** Move a tab to a new slot. Pinned/unpinned grouping is restored afterwards. */
export function moveTab(state: TabsState, from: number, to: number): TabsState {
  if (from === to || from < 0 || to < 0 || from >= state.ids.length || to >= state.ids.length) {
    return state;
  }
  const ids = [...state.ids];
  const [moved] = ids.splice(from, 1);
  ids.splice(to, 0, moved);
  return normalize(ids, state.pinned);
}

/** Pin or unpin a tab. Pinning promotes it to the front. */
export function togglePin(state: TabsState, id: string): TabsState {
  if (!state.ids.includes(id)) return state;
  const pinned = state.pinned.includes(id)
    ? state.pinned.filter((next) => next !== id)
    : [...state.pinned, id];
  return normalize(state.ids, pinned);
}

/**
 * Drop tabs whose documents no longer exist and (optionally) pull one document in.
 *
 * Runs on every workspace change: files can disappear from under us via deletion, an
 * external editor, or a folder switch, and a tab pointing at a missing document would
 * render an empty editor.
 */
export function reconcileTabs(
  state: TabsState,
  exists: (id: string) => boolean,
  ensure?: string | null,
): TabsState {
  const kept = state.ids.filter((id) => exists(id));
  const pinned = state.pinned.filter((id) => kept.includes(id));
  const withEnsure = ensure && exists(ensure) && !kept.includes(ensure) ? [...kept, ensure] : kept;
  if (
    withEnsure.length === state.ids.length &&
    withEnsure.every((id, index) => state.ids[index] === id)
  ) {
    return state;
  }
  return normalize(withEnsure, pinned);
}

/**
 * Follow a document rename. File-backed ids are paths, so renaming a note changes its id
 * and the tab would otherwise vanish (the old id no longer exists) and reappear at the end.
 */
export function rekeyTab(state: TabsState, oldId: string, nextId: string): TabsState {
  if (!state.ids.includes(oldId)) return state;
  const ids = state.ids.map((id) => (id === oldId ? nextId : id));
  const pinned = state.pinned.map((id) => (id === oldId ? nextId : id));
  return normalize(ids, pinned);
}

export interface PersistedTabs {
  ids: string[];
  pinned: string[];
  activeId: string | null;
}

/** Read back what `serializeTabs` wrote, tolerating anything that is not shaped right. */
export function parseTabs(raw: string | null): PersistedTabs {
  const empty: PersistedTabs = { ids: [], pinned: [], activeId: null };
  if (!raw) return empty;
  try {
    const data = JSON.parse(raw) as Partial<PersistedTabs> | null;
    if (!data || typeof data !== "object") return empty;
    const ids = Array.isArray(data.ids)
      ? [...new Set(data.ids.filter((id): id is string => typeof id === "string" && id.length > 0))]
      : [];
    const pinned = Array.isArray(data.pinned)
      ? data.pinned.filter((id): id is string => typeof id === "string" && ids.includes(id))
      : [];
    const activeId = typeof data.activeId === "string" && ids.includes(data.activeId)
      ? data.activeId
      : null;
    return { ids, pinned, activeId };
  } catch {
    return empty;
  }
}

/**
 * Serialise for localStorage. Capped by the caller's list length — ids of vanished
 * documents are filtered on the next `reconcileTabs`, so no cleanup is needed here.
 */
export function serializeTabs(state: TabsState, activeId: string | null): string {
  return JSON.stringify({
    ids: [...state.ids],
    pinned: [...state.pinned],
    activeId: activeId && state.ids.includes(activeId) ? activeId : null,
  } satisfies PersistedTabs);
}
