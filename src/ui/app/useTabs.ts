/**
 * Tab strip state, per-document sessions and seek-after-switch.
 *
 * Extracted by A4 from the old 2150-line App: this hook owns the state it mutates through the
 * shared model, and nothing outside its return object should reach into its effects.
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import { t } from "../../i18n";
import { closeTab, moveTab, nextActiveAfterClose, openTab, togglePin } from "../../core/tabs";
import type { CommandItem } from "../data";
import type { TabItem } from "../TabBar";
import type { AppModel } from "./model";

export function useTabs(app: AppModel) {
  const {
    locale,
    statsRef,
    docs,
    activeId,
    tabs,
    setTabs,
    tabsRef,
    sessionsRef,
    editorRef,
    workspaceRef,
  } = app;

  /** Snapshot the caret/scroll of the document we are leaving. */
  const saveSession = useCallback((id: string | null) => {
    if (!id) return;
    sessionsRef.current.set(id, {
      source: statsRef.current.source,
      scroll: editorRef.current?.scrollTop() ?? 0,
    });
  }, []);

  /** Library-wide search hit / tab switch target: seek after the next mount. */
  const pendingSeekRef = useRef<{
    id: string;
    offset: number;
    length: number;
    /** Restore the scroll position too (tab switching); search hits omit it. */
    scroll?: number;
  } | null>(null);
  const seekTokenRef = useRef(0);

  /** Open a document (adding a tab) and restore its last position. */
  const goToDoc = useCallback(
    (id: string) => {
      const workspace = workspaceRef.current;
      if (!workspace) return;
      setTabs((prev) => openTab(prev, id));
      if (workspace.activeId === id) return;
      saveSession(workspace.activeId);
      const session = sessionsRef.current.get(id);
      if (session) {
        pendingSeekRef.current = { id, offset: session.source, length: 0, scroll: session.scroll };
      }
      workspace.setActive(id);
    },
    [saveSession],
  );

  const selectDoc = goToDoc;

  /** Close a tab. The document, its autosave and its file stay untouched. */
  const closeDoc = useCallback(
    (id: string) => {
      const workspace = workspaceRef.current;
      const current = tabsRef.current;
      if (!workspace || current.pinned.includes(id)) return;
      const nextActive = nextActiveAfterClose(current, id, workspace.activeId);
      setTabs(closeTab(current, id));
      if (nextActive && nextActive !== workspace.activeId) goToDoc(nextActive);
    },
    [goToDoc],
  );

  const jumpTo = useCallback((offset: number) => {
    editorRef.current?.seek(offset);
  }, []);

  const openNoteHit = useCallback(
    (id: string, offset: number, length: number) => {
      const workspace = workspaceRef.current;
      if (!workspace) return;
      if (workspace.activeId === id) {
        editorRef.current?.seek(offset, length);
        return;
      }
      goToDoc(id);
      // goToDoc may have queued a session restore; the explicit hit wins
      pendingSeekRef.current = { id, offset, length };
    },
    [goToDoc],
  );

  // Switching documents rebuilds the editor: wait until it mounts the new store before seeking; don't rely on a single rAF
  useEffect(() => {
    const pending = pendingSeekRef.current;
    if (!pending || pending.id !== activeId) return;
    pendingSeekRef.current = null;
    const token = (seekTokenRef.current += 1);
    let attempts = 0;
    const trySeek = () => {
      if (token !== seekTokenRef.current) return;
      attempts += 1;
      if (editorRef.current?.seek(pending.offset, pending.length)) {
        if (typeof pending.scroll === "number") {
          editorRef.current?.setScrollTop(pending.scroll);
        }
        return;
      }
      if (attempts < 12) window.setTimeout(trySeek, 40);
    };
    const timer = window.setTimeout(trySeek, 40);
    return () => window.clearTimeout(timer);
  }, [activeId]);

  /** Data source for the command palette's library-wide search. */
  const searchNotes = useCallback(
    (query: string): CommandItem[] => {
      const workspace = workspaceRef.current;
      if (!workspace) return [];
      return workspace.search(query, { limit: 6 }).map((hit) => {
        // The last two segments are offset and length; paths may contain colons, so split from the end
        const action = `note:${hit.id}:${hit.offset}:${hit.length}`;
        return {
          id: action,
          label: hit.title,
          icon: "file" as const,
          hint: hit.snippet,
          group: t("palette.notes"),
          action,
        };
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- group names must follow locale changes
    [locale],
  );

  /** Tab strip items: the open order from core/tabs, resolved against the live documents. */
  const tabItems = useMemo<TabItem[]>(() => {
    const byId = new Map(docs.map((doc) => [doc.id, doc]));
    const pinned = new Set(tabs.pinned);
    return tabs.ids.flatMap((id) => {
      const doc = byId.get(id);
      if (!doc) return [];
      return [{ id: doc.id, title: doc.title, dirty: doc.dirty, pinned: pinned.has(doc.id) }];
    });
  }, [tabs, docs]);

  const toggleTabPin = useCallback(
    (id: string) => setTabs((prev) => togglePin(prev, id)),
    [setTabs],
  );
  const moveTabItem = useCallback(
    (from: number, to: number) => setTabs((prev) => moveTab(prev, from, to)),
    [setTabs],
  );

  return {
    goToDoc,
    selectDoc,
    closeDoc,
    jumpTo,
    openNoteHit,
    tabItems,
    searchNotes,
    toggleTabPin,
    moveTabItem,
  };
}
