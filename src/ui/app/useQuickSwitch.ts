/**
 * G6 quick switch wiring: fuzzy file search, bookmarks and recent notes.
 *
 * Kept out of App.tsx (which is at its composition-root size ceiling). The hook owns the
 * persistence side effects: opening a note updates the MRU list, bookmark changes are written
 * through their typed store immediately, and search bookmarks are created from the current
 * query. All user actions are exposed as stable callbacks for shortcuts / commands.
 */

import { useCallback, useEffect } from "react";
import { t } from "../../i18n";
import { addBookmark, makeBookmark, removeBookmark } from "../../core/bookmarks";
import { touchRecent } from "../../core/recents";
import type { CommandItem } from "../data";
import type { AppModel } from "./model";

export function useQuickSwitch(app: AppModel) {
  const {
    activeId,
    docs,
    quickOpen,
    setQuickOpen,
    bookmarks,
    setBookmarks,
    bookmarksStoreRef,
    recents,
    setRecents,
    recentsStoreRef,
    showToast,
  } = app;

  /**
   * Every document activation — quick switch, file tree, tab, wiki link — flows through the
   * active id, so one effect keeps the MRU list honest without touching each open path.
   */
  useEffect(() => {
    if (!activeId) return;
    const title = docs.find((doc) => doc.id === activeId)?.title ?? activeId;
    const now = Date.now();
    const current = recentsStoreRef.current.get();
    const top = current[0];
    if (top?.id === activeId && now - top.at < 1000) return;
    const next = touchRecent(current, activeId, title, now);
    recentsStoreRef.current.set(next);
    setRecents(next);
  }, [activeId, docs, recentsStoreRef, setRecents]);

  /** Open a note from any G6 surface (MRU is recorded by the effect above). */
  const openFromQuick = useCallback(
    (id: string, offset: number, seek: (id: string, offset: number, length: number) => void) => {
      if (!id) return;
      seek(id, offset, 0);
    },
    [],
  );

  const toggleDocBookmark = useCallback(() => {
    if (!activeId) return;
    const title = docs.find((doc) => doc.id === activeId)?.title ?? activeId;
    const bookmark = makeBookmark("doc", activeId, title);
    const current = bookmarksStoreRef.current.get();
    const exists = current.some((b) => b.id === bookmark.id);
    const next = exists ? removeBookmark(current, bookmark.id) : addBookmark(current, bookmark);
    bookmarksStoreRef.current.set(next);
    setBookmarks(next);
    showToast(t(exists ? "quick.bookmarkRemoved" : "quick.bookmarkAdded", { title }));
  }, [activeId, docs, bookmarksStoreRef, setBookmarks, showToast]);

  const removeBookmarkById = useCallback(
    (id: string) => {
      const next = removeBookmark(bookmarksStoreRef.current.get(), id);
      bookmarksStoreRef.current.set(next);
      setBookmarks(next);
    },
    [bookmarksStoreRef, setBookmarks],
  );

  // Ctrl/Cmd+K opens quick switch; registered here so the composition root stays small.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Cmd/Ctrl+Alt+K inserts a link (handled by useShortcuts); don't double-fire here.
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setQuickOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setQuickOpen]);

  const commands: CommandItem[] = [
    {
      id: "c-quick-switch",
      label: "quick.command",
      icon: "search",
      hint: "⌘K",
      group: "group.recent",
      action: "quick-switch",
    },
    {
      id: "c-quick-bookmark",
      label: "quick.bookmarkCommand",
      icon: "plus",
      group: "group.recent",
      action: "bookmark-doc",
    },
  ];

  return {
    open: quickOpen,
    setOpen: setQuickOpen,
    docs,
    bookmarks,
    recents,
    openFromQuick,
    removeBookmarkById,
    toggleDocBookmark,
    commands,
    runAction: (action: string): boolean => {
      if (action === "quick-switch") {
        setQuickOpen(true);
        return true;
      }
      if (action === "bookmark-doc") {
        toggleDocBookmark();
        return true;
      }
      return false;
    },
  };
}
