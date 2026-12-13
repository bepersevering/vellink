/**
 * The App's shared model: state, refs and the few utilities every domain hook needs.
 *
 * Why an object instead of eighteen hook return values threaded through props: the callbacks in
 * this app are deliberately stable (they read refs) so the editor is not remounted on every
 * keystroke. Keeping the shared state in one object preserves that design — domain hooks attach
 * their actions to it in dependency order, and the composition root just spreads them out.
 *
 * This module owns **no side effects**: all effects live in the domain hooks. That is what makes
 * it safe for a hook to read another hook's field of this object without a circular import.
 */

import { useCallback, useMemo, useRef, useState } from "react";
import { createRegistry } from "../../core/command/registry";
import { EventBus } from "../../core/event/bus";
import { globalContributions } from "../../core/plugin/contributions";
import { createRuntimeConfig, type RuntimeConfig } from "../../core/runtime-config";
import { createDesktopCredentialStore } from "../../core/vfs/credentials";
import { loadSettings, resolveTheme, type Settings } from "../../core/settings";
import { allThemePacks, effectivePack, loadThemePacks } from "../../core/theme-pack-store";
import type { ThemePack } from "../../core/theme-pack";
import { loadCustomTemplates, type CustomTemplate } from "../../core/templates";
import { dayKey, normalizeLog, pruneLog, recordProgress, type DailyLog } from "../../core/goals";
import { docsWithTag } from "../../core/tags";
import { Workspace, type DocSummary } from "../../core/workspace";
import { TitleRenamer } from "../../core/title-rename";
import { FileChangeDetector } from "../../core/file-changes";
import { createRevisionStore, type RevisionStore } from "../../core/revision-store";
import { createTableWidthStore, type TableWidthStore } from "../../core/table-width-store";
import { EMPTY_TABS, type TabsState } from "../../core/tabs";
import { createBookmarksStore, type BookmarksState } from "../../core/bookmarks";
import { createRecentsStore, type RecentsState } from "../../core/recents";
import { useUpdater } from "../useUpdater";
import { useLocale } from "../../i18n";
import { t } from "../../i18n";
import { storage as persist } from "../../core/persist";
import type { DocumentStore } from "../../core/store";
import type { PluginRuntime, PluginSummary } from "../../core/plugin/runtime";
import type { Autosave, SaveState, WorkspaceBackend } from "../../core/workspace-storage";
import type { FileWorkspaceBackend } from "../../core/workspace-fs";
import type { ConflictView } from "../../core/conflict-resolution";
import type { LockView } from "../../core/file-lock";
import type { OutlineEntry } from "../../core/outline";
import type { TagNode } from "../../core/tags";
import type { EditorHandle, DocStats, EditorMode } from "../Editor";
import type { AppMode, Theme } from "../TitleBar";
import type { PanelTab } from "../SideDrawer";

/** Tauri command errors are strings; local exceptions use their message. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** File name from a path (with the file backend, the id is an absolute path). */
export function baseName(path: string): string {
  const index = path.lastIndexOf("/");
  return index >= 0 ? path.slice(index + 1) : path;
}

/** Recently opened files / folders, most recent first. Persisted, capped, deduplicated. */
export interface RecentEntry {
  path: string;
  kind: "file" | "folder";
  name: string;
  at: number;
}

export const TABS_KEY = "vellink:tabs:v1";
const RECENTS_KEY = "vellink:recents:v1";
const RECENTS_LIMIT = 8;

export function readStoredTabs(): string | null {
  return persist.get(TABS_KEY);
}

export function loadRecents(): RecentEntry[] {
  try {
    const raw = JSON.parse(persist.get(RECENTS_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (e): e is RecentEntry =>
          Boolean(e) && typeof e.path === "string" && (e.kind === "file" || e.kind === "folder"),
      )
      .slice(0, RECENTS_LIMIT);
  } catch {
    return [];
  }
}

export function rememberRecent(entry: { path: string; kind: "file" | "folder" }): void {
  const name = baseName(entry.path);
  const next = [
    { ...entry, name, at: Date.now() },
    ...loadRecents().filter((e) => e.path !== entry.path),
  ].slice(0, RECENTS_LIMIT);
  // Private mode / quota: the port keeps recents for this session only.
  persist.set(RECENTS_KEY, JSON.stringify(next));
}

export function useAppModel() {
  const { locale } = useLocale();
  const [mode, setMode] = useState<AppMode>("focus");
  const [editorMode, setEditorMode] = useState<EditorMode>("wysiwyg");
  const [stats, setStats] = useState<DocStats>({
    line: 1,
    chars: 0,
    pm: 1,
    source: 0,
    reading: 1,
  });
  /** Latest stats for callbacks that must not be rebuilt on every keystroke (tab sessions). */
  const statsRef = useRef(stats);
  statsRef.current = stats;
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Bumped when a built-in renderer's settings change so the editor refreshes its diagrams. */
  const [rendererVersion, setRendererVersion] = useState(0);
  /** Whether the OS is in dark mode: only consulted when the theme follows the system. */
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false,
  );
  const theme = resolveTheme(settings.theme, systemDark);
  /**
   * Imported theme packs. Kept out of `settings`: a pack can carry 40 KB of CSS, and settings are
   * rewritten on every slider tick.
   */
  const [userPacks, setUserPacks] = useState<ThemePack[]>(() => loadThemePacks());
  /** Theme packs supplied by installed, enabled plugins; owned by the plugin hook, not storage. */
  const [pluginPacks, setPluginPacks] = useState<ThemePack[]>([]);
  const themePacks = useMemo(() => allThemePacks(userPacks, pluginPacks), [userPacks, pluginPacks]);
  /** The pack in effect; a deleted id falls back to the built-in stylesheet. */
  const activePack = effectivePack(themePacks, settings.themePack);
  /**
   * The one-time startup effect needs the latest settings.
   * Use a ref instead of putting settings in the deps: that would reinitialize the whole workspace.
   */
  const settingsRef = useRef(settings);
  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<PanelTab>("outline");
  const [pluginSummaries, setPluginSummaries] = useState<PluginSummary[]>([]);
  const [pluginErrors, setPluginErrors] = useState<string[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [markdownRefOpen, setMarkdownRefOpen] = useState(false);
  const [quickStartOpen, setQuickStartOpen] = useState(false);
  const [toast, setToast] = useState("");
  /** Export dialog and a snapshot of the selection when it opened (the selection can change, so snapshot it on open). */
  const [exportOpen, setExportOpen] = useState(false);
  const [exportSelection, setExportSelection] = useState<{ from: number; to: number } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  /** Document body queued for printing: PDFs are rendered by the system print dialog, not encoded here. */
  const [printSheet, setPrintSheet] = useState<{ html: string; title: string } | null>(null);

  /** Auto-update: check silently on startup; the version in the bottom-right allows a manual check. */
  const updater = useUpdater();

  // Workspace state
  const [ready, setReady] = useState(false);
  const [docs, setDocs] = useState<DocSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  /**
   * Open-document tabs (G10). `tabsRef` mirrors the state so callbacks that must not be
   * rebuilt on every open/close (select, close, rename) can read the latest order.
   */
  const [tabs, setTabs] = useState<TabsState>(EMPTY_TABS);
  const tabsRef = useRef<TabsState>(tabs);
  tabsRef.current = tabs;
  /**
   * Per-document reading position (G10). Switching tabs rebuilds the editor, so the caret
   * and the scroll offset would otherwise reset to the top of the document every time.
   */
  const sessionsRef = useRef<Map<string, { source: number; scroll: number }>>(new Map());
  const [active, setActive] = useState<{ id: string; store: DocumentStore } | null>(null);
  const [outline, setOutline] = useState<OutlineEntry[]>([]);
  const [saveStates, setSaveStates] = useState<Record<string, SaveState>>({});
  const [savedAt, setSavedAt] = useState<number | null>(null);
  /** Where documents live: a local folder or browser storage. */
  const [storage, setStorage] = useState<{
    kind: "files" | "browser";
    root: string | null;
    /** Single-file mode: the workspace exposes exactly this document. */
    singleFile: string | null;
  }>({ kind: "browser", root: null, singleFile: null });

  const toastTimer = useRef<number | null>(null);
  const editorRef = useRef<EditorHandle>(null);
  const workspaceRef = useRef<Workspace | null>(null);
  const backendRef = useRef<WorkspaceBackend | null>(null);
  const filesRef = useRef<FileWorkspaceBackend | null>(null);
  const autosaveRef = useRef<Autosave | null>(null);
  const revisionStoreRef = useRef<RevisionStore | null>(null);
  const tableWidthStoreRef = useRef<TableWidthStore | null>(null);
  /** Daily writing-goal log (date → chars written), persisted through the storage port. */
  const [dailyLog, setDailyLog] = useState<DailyLog>(() => {
    try {
      return normalizeLog(JSON.parse(persist.get("vellink:daily-log:v1") ?? "[]"));
    } catch {
      return {};
    }
  });
  /** Last-seen source length per document: the baseline daily deltas are measured against. */
  const seenCharsRef = useRef<Map<string, number>>(new Map());
  if (!revisionStoreRef.current) revisionStoreRef.current = createRevisionStore();
  if (!tableWidthStoreRef.current) tableWidthStoreRef.current = createTableWidthStore();
  const [tableWidthVersion, setTableWidthVersion] = useState(0);
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [propsOpen, setPropsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  /** G6 quick switch (fuzzy files / bookmarks / recents). */
  const [quickOpen, setQuickOpen] = useState(false);
  const bookmarksStoreRef = useRef(createBookmarksStore());
  const recentsStoreRef = useRef(createRecentsStore());
  const [bookmarks, setBookmarks] = useState<BookmarksState>(() => bookmarksStoreRef.current.get());
  const [recents, setRecents] = useState<RecentsState>(() => recentsStoreRef.current.get());
  /** 标签筛选：null 表示不过滤文件树。 */
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [tagIndex, setTagIndex] = useState<{ tree: TagNode[]; perDoc: Map<string, string[]> }>({
    tree: [],
    perDoc: new Map(),
  });
  /** 标签筛选命中的文档 id（含子标签）；null 表示不筛选。 */
  const tagMatchedIds = useMemo(
    () => (tagFilter ? docsWithTag(tagIndex.perDoc, tagFilter) : null),
    [tagFilter, tagIndex],
  );
  const [templateOpen, setTemplateOpen] = useState(false);
  const [customTemplates, setCustomTemplates] = useState<CustomTemplate[]>(() =>
    loadCustomTemplates(),
  );
  /** External-edit conflict awaiting the user's decision (file backend only). */
  const [conflict, setConflict] = useState<ConflictView | null>(null);
  /** Advisory lock state per document; `held` means another window is editing it. */
  const [locks, setLocks] = useState<Record<string, LockView>>({});
  /** Ref mirror so the autosave effect can check the lock without rebuilding on every keystroke. */
  const locksRef = useRef(locks);
  locksRef.current = locks;
  /** Document whose "locked by someone else" dialog should be visible. */
  const [lockDialogFor, setLockDialogFor] = useState<string | null>(null);
  /** Bumped by the dialog's Retry button to re-run the acquire effect. */
  const [lockRetry, setLockRetry] = useState(0);
  /** Non-null while an AI selection op is in flight; shows a status chip. */
  const [aiWorking, setAiWorking] = useState<string | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  /** Bump to refresh the dialog after recording/restoring a revision. */
  const [revisionTick, setRevisionTick] = useState(0);
  const activeStoreRef = useRef<DocumentStore | null>(null);
  const runtimeRef = useRef<PluginRuntime | null>(null);
  const [runtimeReady, setRuntimeReady] = useState<PluginRuntime | null>(null);
  const activeIdRef = useRef<string | null>(null);
  /** 全库搜索要读最新的文档列表，但不需要因此重建回调。 */
  const docsRef = useRef<DocSummary[]>([]);
  activeIdRef.current = activeId;
  docsRef.current = docs;
  /** File names follow titles: once a title edit settles, rename the file on disk. */
  const renamerRef = useRef<TitleRenamer | null>(null);
  /** External-change detector, wired up by the watcher effect below. */
  const detectorRef = useRef<FileChangeDetector | null>(null);
  /**
   * Counter for local structural changes (renames, deletions).
   * Scans are async: a rename mid-scan must discard the stale snapshot.
   */
  const mutationRef = useRef(0);
  const [liveWatch, setLiveWatch] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 1800);
  }, []);

  /**
   * One explicit run context per app instance. Command registry, event bus, renderer registry,
   * credential store and the two live editor flags all travel together — no module-level
   * fallback and no way for a second instance to silently reuse the first one's state.
   */
  const runtimeConfigRef = useRef<RuntimeConfig | null>(null);
  if (!runtimeConfigRef.current) {
    runtimeConfigRef.current = createRuntimeConfig({
      commandRegistry: createRegistry(),
      eventBus: new EventBus(),
      contributions: globalContributions,
      getStore: () => activeStoreRef.current,
      notify: (message) => showToast(message),
      credentialStore: createDesktopCredentialStore(),
    });
  }
  const runtimeConfig = runtimeConfigRef.current;

  /**
   * Daily-goal bookkeeping for one saved document: advance today's number by the positive
   * delta since this document's last save, persist, and refresh the status bar.
   * Only touches refs and setters, so it is stable and safe to capture in the startup effect.
   */
  const recordDailyProgress = useCallback((docId: string, charCount: number) => {
    const previous = seenCharsRef.current.get(docId) ?? null;
    seenCharsRef.current.set(docId, charCount);
    if (previous === null || charCount <= previous) return;
    const key = dayKey(new Date());
    setDailyLog((log) => {
      const next = pruneLog(recordProgress(log, previous, charCount, key), new Date());
      persist.set("vellink:daily-log:v1", JSON.stringify(next));
      return next;
    });
  }, []);

  const handleStats = useCallback((next: DocStats) => setStats(next), []);

  /** Explicit light/dark choice stops following the OS appearance. */
  const toggleTheme = useCallback(() => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setSettings((prev) => ({ ...prev, theme: next }));
    showToast(next === "dark" ? t("toast.darkTheme") : t("toast.lightTheme"));
  }, [theme, showToast]);

  /** Split the editor into two synchronized panes over the same document store. */
  const toggleSplit = useCallback(() => {
    setSettings((prev) => ({ ...prev, splitView: !prev.splitView }));
  }, []);

  const changeMode = useCallback(
    (next: AppMode) => {
      setMode(next);
      const manage = next === "manage";
      setLeftOpen(manage);
      setRightOpen(manage);
      showToast(manage ? t("toast.manageMode") : t("toast.focusMode"));
    },
    [showToast],
  );

  return {
    locale,
    mode,
    setMode,
    editorMode,
    setEditorMode,
    stats,
    statsRef,
    handleStats,
    settings,
    setSettings,
    settingsOpen,
    setSettingsOpen,
    rendererVersion,
    setRendererVersion,
    settingsRef,
    systemDark,
    setSystemDark,
    theme,
    userPacks,
    setUserPacks,
    pluginPacks,
    setPluginPacks,
    themePacks,
    activePack,
    leftOpen,
    setLeftOpen,
    rightOpen,
    setRightOpen,
    activeTab,
    setActiveTab,
    pluginSummaries,
    setPluginSummaries,
    pluginErrors,
    setPluginErrors,
    paletteOpen,
    setPaletteOpen,
    shortcutsOpen,
    setShortcutsOpen,
    aboutOpen,
    setAboutOpen,
    markdownRefOpen,
    setMarkdownRefOpen,
    quickStartOpen,
    setQuickStartOpen,
    toast,
    exportOpen,
    setExportOpen,
    exportSelection,
    setExportSelection,
    exporting,
    setExporting,
    tableOpen,
    setTableOpen,
    printSheet,
    setPrintSheet,
    updater,
    ready,
    setReady,
    docs,
    setDocs,
    activeId,
    setActiveId,
    tabs,
    setTabs,
    tabsRef,
    sessionsRef,
    active,
    setActive,
    outline,
    setOutline,
    saveStates,
    setSaveStates,
    savedAt,
    setSavedAt,
    storage,
    setStorage,
    toastTimer,
    editorRef,
    workspaceRef,
    backendRef,
    filesRef,
    autosaveRef,
    revisionStoreRef,
    tableWidthStoreRef,
    tableWidthVersion,
    setTableWidthVersion,
    dailyLog,
    setDailyLog,
    seenCharsRef,
    revisionOpen,
    setRevisionOpen,
    propsOpen,
    setPropsOpen,
    searchOpen,
    setSearchOpen,
    quickOpen,
    setQuickOpen,
    bookmarks,
    setBookmarks,
    bookmarksStoreRef,
    recents,
    setRecents,
    recentsStoreRef,
    tagFilter,
    setTagFilter,
    tagIndex,
    setTagIndex,
    tagMatchedIds,
    templateOpen,
    setTemplateOpen,
    customTemplates,
    setCustomTemplates,
    conflict,
    setConflict,
    locks,
    setLocks,
    locksRef,
    lockDialogFor,
    setLockDialogFor,
    lockRetry,
    setLockRetry,
    aiWorking,
    setAiWorking,
    aiAbortRef,
    revisionTick,
    setRevisionTick,
    activeStoreRef,
    runtimeRef,
    runtimeReady,
    setRuntimeReady,
    activeIdRef,
    docsRef,
    renamerRef,
    detectorRef,
    mutationRef,
    liveWatch,
    setLiveWatch,
    showToast,
    runtimeConfig,
    recordDailyProgress,
    toggleTheme,
    toggleSplit,
    changeMode,
  };
}

export type AppModel = ReturnType<typeof useAppModel>;
