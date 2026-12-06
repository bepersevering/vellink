/**
 * Bookmarks (G6) — three kinds: a document, a heading inside a document, or a saved search.
 *
 * Pure state rules plus a typed store; no DOM, no workspace access. The caller resolves a
 * bookmark to a document/offset when it is activated, so bookmarks survive document renames
 * only as far as their stored id allows (the same trade-off tabs already make).
 */

import { createStore, storage, type Store } from "./persist";

export type BookmarkKind = "doc" | "heading" | "search";

export interface Bookmark {
  id: string;
  kind: BookmarkKind;
  /** Document id (`doc` / `heading`) or the raw search string (`search`). */
  target: string;
  /** Human-readable label; also the heading text for `heading`. */
  label: string;
  /** Source offset of the heading, used when jumping. */
  offset?: number;
  /** Search options snapshot for `search` bookmarks, if non-default. */
  query?: string;
  createdAt: number;
}

export type BookmarksState = readonly Bookmark[];

export const EMPTY_BOOKMARKS: BookmarksState = [];

const KIND_SET = new Set<BookmarkKind>(["doc", "heading", "search"]);

function normalizeBookmark(raw: unknown): Bookmark | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== "string" || !item.id) return null;
  if (typeof item.kind !== "string" || !KIND_SET.has(item.kind as BookmarkKind)) return null;
  if (typeof item.target !== "string" || !item.target) return null;
  const label = typeof item.label === "string" && item.label ? item.label : item.target;
  const offset = typeof item.offset === "number" && Number.isFinite(item.offset) ? item.offset : 0;
  const createdAt =
    typeof item.createdAt === "number" && Number.isFinite(item.createdAt)
      ? item.createdAt
      : Date.now();
  const query = typeof item.query === "string" ? item.query : undefined;
  return {
    id: item.id,
    kind: item.kind as BookmarkKind,
    target: item.target,
    label,
    offset,
    createdAt,
    query,
  };
}

export function normalizeBookmarks(raw: unknown): BookmarksState {
  if (!Array.isArray(raw)) return EMPTY_BOOKMARKS;
  const seen = new Set<string>();
  const out: Bookmark[] = [];
  for (const entry of raw) {
    const bookmark = normalizeBookmark(entry);
    if (!bookmark || seen.has(bookmark.id)) continue;
    seen.add(bookmark.id);
    out.push(bookmark);
  }
  return out;
}

/** Stable id: one bookmark per (kind, target, offset) so toggling is idempotent. */
export function bookmarkId(kind: BookmarkKind, target: string, offset = 0): string {
  return `${kind}:${target}:${offset}`;
}

export function hasBookmark(
  state: BookmarksState,
  kind: BookmarkKind,
  target: string,
  offset = 0,
): boolean {
  return state.some((b) => b.id === bookmarkId(kind, target, offset));
}

/** Add or replace a bookmark, newest first. Returns the same state when nothing changes. */
export function addBookmark(state: BookmarksState, bookmark: Bookmark): BookmarksState {
  const without = state.filter((b) => b.id !== bookmark.id);
  return [bookmark, ...without];
}

export function removeBookmark(state: BookmarksState, id: string): BookmarksState {
  if (!state.some((b) => b.id === id)) return state;
  return state.filter((b) => b.id !== id);
}

export function toggleBookmark(state: BookmarksState, bookmark: Bookmark): BookmarksState {
  return hasBookmark(state, bookmark.kind, bookmark.target, bookmark.offset ?? 0)
    ? removeBookmark(state, bookmark.id)
    : addBookmark(state, bookmark);
}

export function makeBookmark(
  kind: BookmarkKind,
  target: string,
  label: string,
  offset = 0,
  now = Date.now(),
): Bookmark {
  return { id: bookmarkId(kind, target, offset), kind, target, label, offset, createdAt: now };
}

const STORAGE_KEY = "vellink:bookmarks:v1";

/** Bookmark store; `backend` is injectable for tests, otherwise the shared storage port. */
export function createBookmarksStore(
  backend?: Parameters<typeof createStore>[0]["backend"],
): Store<BookmarksState> {
  return createStore<BookmarksState>({
    key: STORAGE_KEY,
    fallback: EMPTY_BOOKMARKS,
    normalize: normalizeBookmarks,
    backend: backend ?? storage,
  });
}
