import { log } from "./core/log";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DocumentStore } from "./core/store";
import type { PluginRuntime, PluginSummary } from "./core/plugin/runtime";
import { globalContributions } from "./core/plugin/contributions";
import { setPlantUmlServer } from "./core/view/builtin-renderers";
import { setSmartPunctuation } from "./core/view/input-rules";
import { inlineDiagramBlocks } from "./core/export/diagram-images";
import { resolveDiagramDataUri } from "./core/view/block-renderers";
import { createPluginRuntime, persistPluginEnabled } from "./plugins/loader";
import { createLocalCredentialStore } from "./core/vfs/credentials";
import { buildOutline, type OutlineEntry } from "./core/outline";
import { fallbackDocument, seedDocuments } from "./core/seed";
import { Workspace, type DocSummary, type ExternalFile } from "./core/workspace";
import {
  EMPTY_TABS,
  closeTab,
  moveTab,
  nextActiveAfterClose,
  openTab,
  parseTabs,
  reconcileTabs,
  rekeyTab,
  serializeTabs,
  togglePin,
  type TabsState,
} from "./core/tabs";
import { TabBar, type TabItem } from "./ui/TabBar";
import { themeCssFor, composeStyles, type ThemePack } from "./core/theme-pack";
import {
  allThemePacks,
  effectivePack,
  loadThemePacks,
  removeThemePack as removePackFrom,
  saveThemePacks,
  upsertThemePack,
} from "./core/theme-pack-store";
import { openSingleFile, resolveWorkspaceEnv, switchToFolderRoot } from "./core/workspace-env";
import {
  desktopAssets,
  desktopFs,
  isDesktop,
  onFsChanged,
  pickFolder,
  pickMarkdownFile,
  pickMarkdownFiles,
} from "./core/desktop/bridge";
import type { FileWorkspaceBackend } from "./core/workspace-fs";
import { FileChangeDetector } from "./core/file-changes";
import { TitleRenamer } from "./core/title-rename";
import { Autosave, type SaveState, type WorkspaceBackend } from "./core/workspace-storage";
import { buildExport, clampRange, type ExportFormat } from "./core/export";
import { planImports, titleFromFileName } from "./core/import-docs";
import { buildTable } from "./core/table-insert";
import { applyCustomCss } from "./core/custom-css";
import { findOrphanAssets } from "./core/orphan-assets";
import { fitWithin, needsResize } from "./core/image-resize";
import { findRelativeImages, rewriteImagePaths } from "./core/import-images";
import { backlinksFor, buildLinkIndex, outgoingFor } from "./core/links";
import { copySlice, copyText } from "./core/copy-source";
import { postProvider, uploadImage } from "./core/image-host";
import {
  dayKey,
  goalProgress,
  normalizeLog,
  pruneLog,
  recordProgress,
  streakOf,
  type DailyLog,
} from "./core/goals";
import {
  addCustomTemplate,
  loadCustomTemplates,
  saveCustomTemplates,
  type CustomTemplate,
  type DocTemplate,
} from "./core/templates";
import { windowChrome } from "./core/desktop/platform";
import { createRevisionStore, type RevisionStore } from "./core/revision-store";
import type { Revision } from "./core/revisions";
import { RevisionDialog } from "./ui/RevisionDialog";
import { TemplateDialog } from "./ui/TemplateDialog";
import { PropertyDialog } from "./ui/PropertyDialog";
import { buildTagTree, collectTags, docsWithTag, type TagNode } from "./core/tags";
import { parseMarkdown } from "./core/parser/markdown";
import { LibrarySearchDialog } from "./ui/LibrarySearchDialog";
import type { LibraryDoc, ReplacePlan } from "./core/library-search";
import { printCurrentWindow, saveExportFile } from "./core/export/save";
import { docCss } from "./core/export/html";
import {
  ASSET_DIR,
  MAX_IMAGE_BYTES,
  assetName,
  assetRelativePath,
  dataUriOf,
  imageMarkdown,
  inlineLocalImages,
  isAssetPath,
  isImageType,
  mimeFromAssetPath,
} from "./core/asset";
import {
  applySettings,
  loadSettings,
  resolveTheme,
  saveSettings,
  type Settings,
} from "./core/settings";
import { t, useLocale } from "./i18n";
import { TitleBar, type AppMode, type Theme } from "./ui/TitleBar";
import { FileDrawer } from "./ui/FileDrawer";
import { Editor, type DocStats, type EditorHandle, type EditorMode } from "./ui/Editor";
import { SideDrawer, type PanelTab } from "./ui/SideDrawer";
import { StatusBar } from "./ui/StatusBar";
import { UpdateNotice } from "./ui/UpdateNotice";
import { useUpdater } from "./ui/useUpdater";
import { CommandPalette } from "./ui/CommandPalette";
import { ExportDialog, type ExportScope } from "./ui/ExportDialog";
import { TableDialog } from "./ui/TableDialog";
import { SettingsDialog } from "./ui/SettingsDialog";
import { IconSprite } from "./ui/Icon";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { FaultProbe } from "./ui/FaultProbe";
import { commands as commandItems, type PluginInfo, type CommandItem } from "./ui/data";

/** Tauri command errors are strings; local exceptions use their message. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** File name from a path (with the file backend, the id is an absolute path). */
function baseName(path: string): string {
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

/** Open tabs (order + pins + active) survive restarts — G10. */
const TABS_KEY = "vellink:tabs:v1";

function readStoredTabs(): string | null {
  try {
    return window.localStorage.getItem(TABS_KEY);
  } catch {
    return null;
  }
}

const RECENTS_KEY = "vellink:recents:v1";
const RECENTS_LIMIT = 8;

function loadRecents(): RecentEntry[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(RECENTS_KEY) ?? "[]");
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

function rememberRecent(entry: { path: string; kind: "file" | "folder" }): void {
  const name = baseName(entry.path);
  const next = [
    { ...entry, name, at: Date.now() },
    ...loadRecents().filter((e) => e.path !== entry.path),
  ].slice(0, RECENTS_LIMIT);
  try {
    window.localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {
    /* in-memory only */
  }
}

export default function App() {
  const { locale } = useLocale();
  const [mode, setMode] = useState<AppMode>("focus");
  const [editorMode, setEditorMode] = useState<EditorMode>("wysiwyg");
  const [stats, setStats] = useState<DocStats>({
    line: 1,
    chars: 0,
    pm: 1,
    source: 0,
    sourceText: "",
  });
  /** Latest stats for callbacks that must not be rebuilt on every keystroke (tab sessions). */
  const statsRef = useRef(stats);
  statsRef.current = stats;
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Bumped when a built-in renderer's settings change so the editor refreshes its diagrams. */
  const [rendererVersion, setRendererVersion] = useState(0);
  useEffect(() => {
    setPlantUmlServer(settings.plantUmlServer);
    setRendererVersion((version) => version + 1);
  }, [settings.plantUmlServer]);

  // 智能标点随时可开关：标记写在模块里，切换不需要重建编辑器（不丢光标）
  useEffect(() => {
    setSmartPunctuation(settings.smartPunctuation);
  }, [settings.smartPunctuation]);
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
  const themePacks = useMemo(() => allThemePacks(userPacks), [userPacks]);
  /** The pack in effect; a deleted id falls back to the built-in stylesheet. */
  const activePack = effectivePack(themePacks, settings.themePack);

  const importThemePack = useCallback((pack: ThemePack) => {
    setUserPacks((previous) => {
      const next = upsertThemePack(previous, pack);
      saveThemePacks(next);
      return next;
    });
    // Importing is also "I want to try this": select it, rather than making the user hunt for it
    setSettings((previous) => ({ ...previous, themePack: pack.id }));
  }, []);

  const deleteThemePack = useCallback((id: string) => {
    setUserPacks((previous) => {
      const next = removePackFrom(previous, id);
      saveThemePacks(next);
      return next;
    });
  }, []);
  /**
   * The one-time startup effect (workspace setup) needs the latest settings.
   * Use a ref instead of putting settings in the deps: that would reinitialize the whole workspace.
   */
  const settingsRef = useRef(settings);
  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<PanelTab>("outline");
  const [pluginSummaries, setPluginSummaries] = useState<PluginSummary[]>([]);
  const [pluginErrors, setPluginErrors] = useState<string[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [toast, setToast] = useState("");
  /** Export dialog and a snapshot of the selection when it opened (the selection can change, so snapshot it on open). */
  const [exportOpen, setExportOpen] = useState(false);
  const [exportSelection, setExportSelection] = useState<{
    from: number;
    to: number;
  } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  /** Document body queued for printing: PDFs are rendered by the system print dialog, not encoded here. */
  const [printSheet, setPrintSheet] = useState<{
    html: string;
    title: string;
  } | null>(null);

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
  /** Where documents live: a local folder or browser localStorage. */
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
  /** Daily writing-goal log (date → chars written), persisted in localStorage. */
  const [dailyLog, setDailyLog] = useState<DailyLog>(() => {
    try {
      return normalizeLog(JSON.parse(window.localStorage.getItem("vellink:daily-log:v1") ?? "[]"));
    } catch {
      return {};
    }
  });
  /** Last-seen source length per document: the baseline daily deltas are measured against. */
  const seenCharsRef = useRef<Map<string, number>>(new Map());
  if (!revisionStoreRef.current) revisionStoreRef.current = createRevisionStore();
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [propsOpen, setPropsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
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
   *
   * Scans are async: if a file is renamed mid-scan, the snapshot shows the old path
   * present and the new one missing, which would misclassify the renamed document as
   * externally deleted. Any change to this counter discards the current round.
   */
  const mutationRef = useRef(0);
  const [liveWatch, setLiveWatch] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 1800);
  }, []);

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
      try {
        window.localStorage.setItem("vellink:daily-log:v1", JSON.stringify(next));
      } catch {
        /* in-memory only is fine */
      }
      return next;
    });
  }, []);

  const handleStats = useCallback((next: DocStats) => setStats(next), []);

  /* ------------------------------ Workspace startup ------------------------------ */

  useEffect(() => {
    let cancelled = false;
    let unsubscribe = () => undefined as void;

    void (async () => {
      // Desktop reads/writes a local folder; the browser falls back to localStorage; all backends expose the same methods
      const env = await resolveWorkspaceEnv();
      if (cancelled) return;

      backendRef.current = env.backend;
      filesRef.current = env.files;
      setStorage({ kind: env.kind, root: env.root, singleFile: env.singleFile });

      const autosave = new Autosave(
        env.backend,
        {
          onState: (id, state) =>
            setSaveStates((prev) => (prev[id] === state ? prev : { ...prev, [id]: state })),
          onSaved: (id, source) => {
            workspaceRef.current?.markSaved(id, source);
            setSavedAt(Date.now());
            // Our own writes also fire watch events: mark them so we don't reread them as external changes
            detectorRef.current?.markOwn(id);
            // Snapshots follow saved content, not keystrokes: at most one per autosave cycle.
            revisionStoreRef.current?.record(id, source);
            recordDailyProgress(id, source.length);
          },
          onError: (error: unknown) =>
            showToast(
              error instanceof Error && /quota|storage/i.test(error.name + error.message)
                ? t("toast.storageFull")
                : t("toast.saveFailed"),
            ),
        },
        // Read through the ref: this effect runs once, so closing over settings would capture a stale first-frame value
        settingsRef.current.autosaveMs,
      );
      autosaveRef.current = autosave;

      const stored = await env.backend.load();
      if (cancelled) return;

      // Empty folder: seed two documents on first use, otherwise start with a single blank doc (no repeated seeding)
      let initial = stored ?? [];
      if (initial.length === 0) {
        const now = Date.now();
        initial = env.fresh
          ? seedDocuments(now, (title) => env.files?.pathFor(title) ?? title)
          : [
              fallbackDocument(
                now,
                env.files?.pathFor(t("doc.untitled")) ?? undefined,
                t("doc.untitled"),
              ),
            ];
        for (const doc of initial) await env.backend.save(doc);
        if (cancelled) return;
      }

      const workspace = new Workspace(initial);
      workspaceRef.current = workspace;

      // Seed a baseline snapshot for every loaded document, so the first edit
      // can always be rolled back even before the first autosave fires.
      for (const doc of initial) {
        revisionStoreRef.current?.record(doc.id, doc.source);
        // Baseline for the daily-goal counter: the first save counts only what changed since load.
        seenCharsRef.current.set(doc.id, doc.source.length);
      }
      setRevisionTick((n) => n + 1);

      // File backend only: rename the corresponding file when the title changes
      if (env.files) {
        renamerRef.current = new TitleRenamer({
          files: env.files,
          workspace,
          autosave,
          beforeRename: (from, to) => {
            detectorRef.current?.markOwn(from, to);
            mutationRef.current += 1;
          },
          afterRename: (from, to) => {
            // File-backed ids are paths: move the document's revision history with it.
            revisionStoreRef.current?.rekey(from, to);
            // …and its tab, or the note would vanish from the strip and pop back at the end
            setTabs((prev) => rekeyTab(prev, from, to));
            const session = sessionsRef.current.get(from);
            if (session) {
              sessionsRef.current.delete(from);
              sessionsRef.current.set(to, session);
            }
            // Keep the goal baseline so post-rename saves don't count pre-rename text again.
            const seen = seenCharsRef.current.get(from);
            if (seen !== undefined) {
              seenCharsRef.current.delete(from);
              seenCharsRef.current.set(to, seen);
            }
          },
          onError: (error) => showToast(t("toast.renameFailed", { message: errorMessage(error) })),
        });
      }

      // Restore the tabs from last session: drop documents that no longer exist and
      // bring the active one back into the strip, then re-activate it before the
      // subscription starts so the first render already shows the right document.
      const storedTabs = parseTabs(readStoredTabs());
      // Re-activate first: `reconcileTabs` pulls the workspace's *current* document in,
      // and the constructor's default (the first loaded file) is not what the user left open.
      if (storedTabs.activeId && workspace.get(storedTabs.activeId)) {
        workspace.setActive(storedTabs.activeId);
      }
      setTabs(
        reconcileTabs(
          { ids: storedTabs.ids, pinned: storedTabs.pinned },
          (id) => workspace.get(id) !== undefined,
          workspace.activeId,
        ),
      );

      const sync = () => {
        const nextDocs = workspace.summaries();
        setDocs(nextDocs);
        setActiveId(workspace.activeId);
        const known = new Set(nextDocs.map((doc) => doc.id));
        setTabs((prev) => reconcileTabs(prev, (id) => known.has(id), workspace.activeId));
      };
      sync();
      unsubscribe = workspace.subscribe(sync);
      setReady(true);
    })();

    return () => {
      cancelled = true;
      unsubscribe();
      renamerRef.current?.dispose();
      renamerRef.current = null;
      autosaveRef.current?.dispose();
    };
  }, [showToast]);

  // Active document → authoritative undo instance
  useEffect(() => {
    if (!ready || !activeId) {
      activeStoreRef.current = null;
      setActive(null);
      return;
    }
    const store = workspaceRef.current?.store(activeId) ?? null;
    activeStoreRef.current = store;
    setActive(store ? { id: activeId, store } : null);
  }, [ready, activeId]);

  // Queue anything with unsaved changes (debouncing happens inside Autosave)
  useEffect(() => {
    const workspace = workspaceRef.current;
    const autosave = autosaveRef.current;
    if (!workspace || !autosave) return;
    for (const summary of docs) {
      if (!summary.dirty) continue;
      const doc = workspace.get(summary.id);
      if (doc) autosave.schedule(doc);
    }
  }, [docs]);

  // Tab strip persistence: order, pins and the active document survive a restart.
  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(TABS_KEY, serializeTabs(tabs, activeId));
    } catch {
      /* private mode / quota — the session still works, it just will not restore */
    }
  }, [tabs, activeId, ready]);

  // Disk changes: filesystem events first; 30-second polling is a fallback (network drives / lost events)
  useEffect(() => {
    const files = filesRef.current;
    if (!ready || storage.kind !== "files" || !files) return;

    let stopped = false;
    let debounce: number | null = null;
    const detector = new FileChangeDetector();
    detectorRef.current = detector;

    const scan = async () => {
      if (stopped) return;
      const generation = mutationRef.current;
      try {
        const entries = await files.listMeta();
        if (stopped) return;
        // Files were renamed / deleted locally during the scan: this snapshot is no longer trustworthy
        if (generation !== mutationRef.current) {
          schedule();
          return;
        }
        const { candidates, present } = detector.diff(entries);
        const changed: ExternalFile[] = [];
        for (const candidate of candidates) {
          const doc = workspaceRef.current?.get(candidate.path);
          // Unsaved in-memory changes win: keep them and let the user save explicitly
          if (doc && doc.source !== doc.savedSource) continue;
          changed.push({
            id: candidate.path,
            source: await files.read(candidate.path),
            updatedAt: candidate.modified,
          });
        }
        if (stopped || generation !== mutationRef.current) {
          if (!stopped) schedule();
          return;
        }
        const result = workspaceRef.current?.syncExternal(changed, present);
        if (result && result.updated.length > 0) showToast(t("toast.externalUpdated"));
      } catch {
        // Folder unplugged / permissions changed: skip this round, retry next time
      }
    };

    const schedule = () => {
      if (stopped) return;
      if (debounce) window.clearTimeout(debounce);
      // One save fires several events; coalesce them into a single scan window
      debounce = window.setTimeout(() => {
        debounce = null;
        void scan();
      }, 200);
    };

    let unlisten = () => undefined as void;
    void (async () => {
      // Record a baseline first: on startup we shouldn't reread the whole library as external changes
      const initial = await files.listMeta().catch(() => []);
      if (stopped) return;
      detector.rebaseline(initial);

      try {
        unlisten = await onFsChanged(() => schedule());
        if (stopped) {
          unlisten();
          return;
        }
        await desktopFs.watch(files.root);
        if (!stopped) setLiveWatch(true);
      } catch (error) {
        // If watching is unavailable, fall back to polling so the feature still works
        log.warn("fs", "folder watching unavailable, falling back to polling", error);
      }
    })();

    const onVisible = () => {
      if (document.visibilityState === "visible") schedule();
    };
    // FSEvents may drop events while the lid is closed or after switching back; scan again
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(() => void scan(), 30_000);

    return () => {
      stopped = true;
      if (debounce) window.clearTimeout(debounce);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
      unlisten();
      detectorRef.current = null;
    };
  }, [ready, storage.kind, showToast]);

  // Follow title changes with file renames (file backend only; debouncing is inside TitleRenamer)
  useEffect(() => {
    const renamer = renamerRef.current;
    if (!renamer || !activeId) return;
    const summary = docs.find((doc) => doc.id === activeId);
    if (!summary) return;
    // Only local edits trigger a rename: an external tool changing H1 leaves the file name alone
    renamer.observe(summary.id, summary.uid, summary.title, summary.dirty);
  }, [docs, activeId]);

  // Outline follows the active document, debounced while typing to avoid a full parse per keystroke
  const activeSource = useMemo(
    () => (activeId ? (workspaceRef.current?.get(activeId)?.source ?? "") : ""),
    // Every docs change implies a body change (source isn't in summaries; updatedAt triggers it)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeId, docs],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => setOutline(buildOutline(activeSource)), 200);
    return () => window.clearTimeout(timer);
  }, [activeSource]);

  // 标签索引：遍历工作区每篇文档的源码，防抖后再算（打字时不做全库扫描）
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const workspace = workspaceRef.current;
      if (!workspace) return;
      const perDoc = new Map<string, string[]>();
      for (const summary of docs) {
        const source = workspace.get(summary.id)?.source ?? "";
        const tags = collectTags(source);
        if (tags.length) perDoc.set(summary.id, tags);
      }
      setTagIndex({ tree: buildTagTree([...perDoc.values()]), perDoc });
    }, 400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- docs carries the change signal
  }, [docs]);

  /* ------------------------------ Plugins ------------------------------ */

  useEffect(() => {
    let disposed = false;
    void createPluginRuntime({
      contributions: globalContributions,
      getStore: () => activeStoreRef.current,
      notify: showToast,
      credentialStore: createLocalCredentialStore(),
    }).then(({ runtime, errors }) => {
      // The runtime is an app-level singleton: don't dispose it in StrictMode's first cleanup,
      // or the second mount would get an already-disposed instance.
      if (disposed) return;
      runtimeRef.current = runtime;
      setRuntimeReady(runtime);
      setPluginSummaries(runtime.list());
      setPluginErrors(errors.map((error) => `${error.path}: ${error.message}`));
    });
    return () => {
      disposed = true;
    };
  }, [showToast]);

  const plugins = useMemo<PluginInfo[]>(
    () =>
      pluginSummaries.map((plugin, index) => ({
        id: plugin.id,
        name: plugin.name,
        desc:
          plugin.error ??
          plugin.description ??
          (plugin.active ? t("plugins.activated") : t("plugins.installedInactive")),
        tag: t("plugins.tagLine", {
          version: plugin.version,
          commands: plugin.commands.length,
          views: plugin.views.length,
        }),
        icon: (["folder", "ai", "chart"] as const)[index % 3],
        tone: (["i1", "i2", "i3"] as const)[index % 3],
        enabled: plugin.enabled,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-resolve copy when the locale changes
    [pluginSummaries, locale],
  );

  const paletteCommands = useMemo(
    () => [
      ...commandItems,
      ...loadRecents().map((entry) => ({
        id: `recent:${entry.path}`,
        label: entry.name,
        icon: entry.kind === "file" ? ("file" as const) : ("folder" as const),
        group: t("group.recents"),
        action: `open-recent:${entry.kind}:${entry.path}`,
      })),
      ...pluginSummaries.flatMap((plugin) =>
        plugin.commands.map((command) => ({
          id: command.command,
          label: command.title,
          icon: "edit" as const,
          group: t("group.plugins", { name: plugin.name }),
          action: `plugin:${command.command}`,
        })),
      ),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-resolve copy when the locale changes
    [pluginSummaries, locale],
  );

  /** Scale large images down proportionally with canvas; leave GIFs untouched (would lose animation); fall back to original bytes on failure. */
  async function shrinkImage(file: File, maxEdge: number): Promise<Uint8Array> {
    const original = new Uint8Array(await file.arrayBuffer());
    if (!maxEdge || file.type === "image/gif") return original;
    try {
      const bitmap = await createImageBitmap(file);
      const size = fitWithin({ width: bitmap.width, height: bitmap.height }, maxEdge);
      if (!needsResize({ width: bitmap.width, height: bitmap.height }, maxEdge)) {
        bitmap.close();
        return original;
      }
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        bitmap.close();
        return original;
      }
      ctx.drawImage(bitmap, 0, 0, size.width, size.height);
      bitmap.close();
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, file.type, 0.92),
      );
      return blob ? new Uint8Array(await blob.arrayBuffer()) : original;
    } catch {
      return original;
    }
  }

  /* ------------------------------ Document actions ------------------------------ */

  const createDoc = useCallback(
    async (template?: DocTemplate, folder?: string) => {
      const workspace = workspaceRef.current;
      const files = filesRef.current;
      if (!workspace) return;
      // Single-file mode exposes exactly one document: creating expands the workspace to
      // the file's folder so nothing lands outside the visible workspace.
      if (!folder && storage.singleFile) {
        await switchToFolderRoot(storage.root ?? "");
        rememberRecent({ path: storage.root ?? "", kind: "folder" });
        showToast(t("toast.expandedToFolder"));
        window.location.reload();
        return;
      }
      const title = template?.name ?? t("doc.untitled");
      // File backend: reserve a disk path (avoiding existing names) before creating the document
      const id = files
        ? folder && "newPathIn" in files
          ? await files.newPathIn(folder, title)
          : await files.newPath(title)
        : undefined;
      const doc = workspace.create(title, id, template?.source);
      // A new doc starts at its template size: the first save should only count what the user adds.
      seenCharsRef.current.set(doc.id, doc.source.length);
      showToast(t("toast.docCreated"));
    },
    [showToast, storage.singleFile, storage.root],
  );

  /**
   * Move a document to another folder (desktop file tree drag & drop).
   * The file rename does the real move; then the same re-keying as a title rename runs,
   * so autosave, revisions and the goal baseline follow the new path.
   */
  const moveDoc = useCallback(
    async (id: string, targetDir: string) => {
      const files = filesRef.current;
      const workspace = workspaceRef.current;
      if (!files || !workspace) return;
      const fileName = id.split(/[\\/]/).filter(Boolean).pop();
      if (!fileName) return;
      const to = `${targetDir.replace(/[\\/]+$/, "")}/${fileName}`;
      if (to === id) return;
      try {
        // Flush pending writes for this doc first, or the debounce resurrects the old path.
        await renamerRef.current?.flush();
        await autosaveRef.current?.flush();
        detectorRef.current?.markOwn(id, to);
        mutationRef.current += 1;
        await files.rename(id, to);
        workspace.rekey(id, to);
        revisionStoreRef.current?.rekey(id, to);
        const seen = seenCharsRef.current.get(id);
        if (seen !== undefined) {
          seenCharsRef.current.delete(id);
          seenCharsRef.current.set(to, seen);
        }
        showToast(t("toast.moved"));
      } catch (error) {
        showToast(t("toast.moveFailed", { message: errorMessage(error) }));
      }
    },
    [showToast],
  );

  /**
   * Trash a whole folder from the desktop file tree (two-step confirm in the drawer).
   *
   * Every open document inside the folder leaves the workspace the same way `deleteDoc`
   * does (cancel pending writes first so nothing resurrects a trashed file). If the folder
   * holds every document, a fresh one is created at the root first — the workspace always
   * keeps at least one document, and the trashed content stays recoverable in
   * `.vellink-trash/`.
   */
  const deleteFolder = useCallback(
    async (dir: string) => {
      const files = filesRef.current;
      const workspace = workspaceRef.current;
      if (!files || !workspace) return;
      const norm = dir.replace(/[\\/]+$/, "");
      if (norm === files.root.replace(/[\\/]+$/, "")) return;
      const ids = docs
        .map((doc) => doc.id)
        .filter((id) => id.startsWith(`${norm}/`) || id.startsWith(`${norm}\\`));
      if (ids.length === 0) return;
      try {
        // Folder holds every document: park a fresh one at the root first so the
        // workspace never drops to zero (Workspace.remove refuses the last doc).
        if (ids.length >= docs.length) {
          const id = await files.newPath(t("doc.untitled"));
          workspace.create(t("doc.untitled"), id);
          seenCharsRef.current.set(id, 0);
        }
        for (const id of ids) {
          renamerRef.current?.cancel(id);
          autosaveRef.current?.cancel(id);
        }
        await Promise.all(ids.map((id) => autosaveRef.current?.settled(id)));
        mutationRef.current += 1;
        await files.trashFolder(dir);
        for (const id of ids) {
          workspace.remove(id);
          revisionStoreRef.current?.removeDoc(id);
          seenCharsRef.current.delete(id);
        }
        showToast(t("toast.folderDeleted"));
      } catch (error) {
        showToast(t("toast.folderDeleteFailed", { message: errorMessage(error) }));
      }
    },
    [docs, showToast],
  );

  /** Persist the current document as a reusable template. */
  const saveCurrentAsTemplate = useCallback(
    (name: string, source: string) => {
      setCustomTemplates((list) => {
        const next = addCustomTemplate(list, name, source);
        saveCustomTemplates(next);
        return next;
      });
      showToast(t("tpl.saved"));
    },
    [showToast],
  );

  const deleteTemplate = useCallback(
    (id: string) => {
      setCustomTemplates((list) => {
        const next = list.filter((entry) => entry.id !== id);
        saveCustomTemplates(next);
        return next;
      });
      showToast(t("tpl.deleted"));
    },
    [showToast],
  );

  /** Insert an empty table via insertMarkdown's block mode so the current line isn't split. */
  const insertTable = useCallback(
    (rows: number, cols: number) => {
      editorRef.current?.insertMarkdown(buildTable(rows, cols), { block: true });
      setTableOpen(false);
      showToast(t("table.inserted"));
    },
    [showToast],
  );

  /**
   * Import Markdown files.
   *
   * On desktop, write each file into the current workspace folder (via newPath to avoid
   * name clashes), then add it to the workspace as already saved. In the browser there
   * are no real files, so autosave persists to localStorage. Picked files already contain
   * full Markdown, so don't wrap them in the newDocumentSource title template.
   */
  const importDocs = useCallback(async () => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    try {
      const picked = await pickMarkdownFiles();
      if (picked.length === 0) return;

      const plan = planImports(
        picked,
        workspace.summaries().map((doc) => doc.title),
        t("doc.untitled"),
      );
      const files = filesRef.current;
      // Writing triggers the watcher; this batch is a user-initiated import, so invalidate any stale scan in flight
      if (files) mutationRef.current += 1;
      const entries: { title: string; source: string; id?: string; saved?: boolean }[] = [];

      for (const item of plan.items) {
        if (files) {
          // Relative-path images: copy them from the source folder into the workspace's
          // .vellink-assets/ and rewrite references. The browser has no source folder, so skip.
          let text = item.text;
          const refs = findRelativeImages(text);
          if (refs.length && item.path && files.root) {
            const sourceDir = item.path.slice(0, item.path.lastIndexOf("/"));
            text = await rewriteImagePathsAsync(text, refs, async (ref) => {
              try {
                const bytes = new Uint8Array(
                  await desktopAssets.readImage(`${sourceDir}/${ref.path.replace(/^\.\//, "")}`),
                );
                const mime = mimeFromAssetPath(ref.fileName);
                const name = assetName(ref.fileName, mime ?? "image/png", bytes);
                if (!name || bytes.length > MAX_IMAGE_BYTES) return null;
                await desktopAssets.write(files.root, name, bytes);
                return assetRelativePath(name);
              } catch {
                return null;
              }
            });
          }

          const path = await files.newPath(titleFromFileName(item.sourceName, t("doc.untitled")));
          await desktopFs.write(path, text);
          detectorRef.current?.markOwn(path);
          entries.push({ title: item.title, source: text, id: path, saved: true });
        } else {
          entries.push({ title: item.title, source: item.text });
        }
      }

      const added = workspace.importDocs(entries);
      if (added.length > 0) {
        showToast(
          t("toast.imported", {
            count: added.length,
            skipped: plan.skipped.length,
          }),
        );
      } else {
        showToast(t("toast.importFailed", { message: t("toast.importBadFile") }));
      }
    } catch (error) {
      showToast(t("toast.importFailed", { message: errorMessage(error) }));
    }
  }, [showToast]);

  /** Async wrapper for imported image migration: resolve all target paths, then rewrite the source once. */
  const rewriteImagePathsAsync = useCallback(
    async (
      source: string,
      refs: ReturnType<typeof findRelativeImages>,
      targetFor: (ref: (typeof refs)[number]) => Promise<string | null>,
    ) => {
      const targets = new Map<number, string>();
      for (const ref of refs) {
        const target = await targetFor(ref);
        if (target) targets.set(ref.from, target);
      }
      return rewriteImagePaths(source, refs, (ref) => targets.get(ref.from) ?? null);
    },
    [],
  );

  /** Drag-to-reorder in the browser; on desktop the disk dictates order, so this isn't offered. */
  const reorderDocs = useCallback((ids: string[]) => {
    workspaceRef.current?.reorder(ids);
    void backendRef.current?.reorder?.(ids);
  }, []);

  /** Switch the workspace folder: persist, reload the page, and rebuild everything for the new folder. */
  const switchFolder = useCallback(async () => {
    if (!isDesktop()) {
      showToast(t("toast.desktopOnly"));
      return;
    }
    try {
      const picked = await pickFolder();
      if (!picked) return;
      // Before switching, flush pending renames and unsaved edits so nothing is lost in a debounce window
      await renamerRef.current?.flush();
      await autosaveRef.current?.flush();
      await switchToFolderRoot(picked);
      rememberRecent({ path: picked, kind: "folder" });
      window.location.reload();
    } catch (error) {
      showToast(t("toast.folderPickFailed", { message: errorMessage(error) }));
    }
  }, [showToast]);

  /**
   * Open a single .md file as the whole workspace: persist and reload, the same rebuild
   * path as switching folders. Creating a document while in single-file mode switches to
   * the file's folder instead, so nothing lands outside the visible workspace.
   */
  const openFile = useCallback(async () => {
    if (!isDesktop()) {
      showToast(t("toast.desktopOnly"));
      return;
    }
    try {
      const picked = await pickMarkdownFile();
      if (!picked) return;
      await renamerRef.current?.flush();
      await autosaveRef.current?.flush();
      await openSingleFile(picked);
      rememberRecent({ path: picked, kind: "file" });
      window.location.reload();
    } catch (error) {
      showToast(t("toast.filePickFailed", { message: errorMessage(error) }));
    }
  }, [showToast]);

  /** Reveal the current workspace folder in the system file manager. */
  const revealFolder = useCallback(async () => {
    const root = filesRef.current?.root;
    if (!root) return;
    try {
      await desktopFs.reveal(root);
    } catch (error) {
      showToast(t("toast.revealFailed", { message: errorMessage(error) }));
    }
  }, [showToast]);

  const deleteDoc = useCallback(
    async (id: string) => {
      const workspace = workspaceRef.current;
      const autosave = autosaveRef.current;
      if (!workspace) return;
      if (!workspace.remove(id)) {
        showToast(t("toast.cannotDeleteLast"));
        return;
      }
      // Cancel pending renames and writes, wait for any in-flight write, then touch the file:
      // otherwise a debounce timer or ongoing write could recreate the just-deleted file.
      renamerRef.current?.cancel(id);
      autosave?.cancel(id);
      await autosave?.settled(id);
      mutationRef.current += 1;
      void backendRef.current?.remove(id);
      // Drop that document's snapshots too — no orphan history accumulates.
      revisionStoreRef.current?.removeDoc(id);

      // Desktop: after deletion, trash images no document references (move to trash, don't delete outright)
      const files = filesRef.current;
      if (files?.root) {
        void (async () => {
          try {
            const names = await desktopAssets.list(files.root);
            if (!names.length) return;
            const sources = workspace
              .summaries()
              .map((summary) => workspace.get(summary.id)?.source ?? "");
            const orphans = findOrphanAssets(sources, names);
            for (const name of orphans) {
              await desktopAssets.trash(files.root, name, `${files.root}/.vellink-trash/assets`);
            }
          } catch {
            // Cleanup failure shouldn't override the primary result: the document was deleted
          }
        })();
      }
      showToast(t("toast.docDeleted"));
    },
    [showToast],
  );

  const saveNow = useCallback(async () => {
    const workspace = workspaceRef.current;
    const autosave = autosaveRef.current;
    const id = activeIdRef.current;
    if (!workspace || !autosave || !id) return;
    const doc = workspace.get(id);
    if (!doc) return;
    autosave.schedule(doc);
    await autosave.flush(id);
    // ⌘S also flushes pending renames: a manual save should align the file name immediately
    await renamerRef.current?.flush();
    showToast(t("toast.savedNow"));
  }, [showToast]);

  /* ------------------------------ Image assets ------------------------------ */

  /** Pasted/dropped images: write to the workspace folder on desktop, fall back to data URIs in the browser. */
  const handleImages = useCallback(
    async (files: File[]) => {
      for (const file of files) {
        if (!isImageType(file.type)) continue;
        if (file.size > MAX_IMAGE_BYTES) {
          showToast(t("toast.imageTooLarge"));
          continue;
        }
        try {
          const bytes = await shrinkImage(file, settingsRef.current.maxImageEdge);
          const name = assetName(file.name, file.type, bytes);
          if (!name) {
            showToast(t("toast.imageFailed"));
            continue;
          }
          const root = filesRef.current?.root;
          let target: string | null = null;
          const host = settingsRef.current.imageHost;
          // Optional image host: upload first, fall back to local on any failure so a
          // misconfigured host never interrupts writing. Only POST is wired here; S3
          // needs a SigV4 adapter supplied by the host environment.
          if (host.enabled && host.endpoint && host.kind === "post") {
            try {
              target = await uploadImage(postProvider, host, name, bytes, fetch);
            } catch {
              target = null;
            }
          }
          if (!target) {
            target =
              isDesktop() && root
                ? await desktopAssets.write(root, name, bytes)
                : dataUriOf(bytes, file.type);
          }
          editorRef.current?.insertMarkdown(imageMarkdown(file.name, target), { block: true });
          showToast(
            host.enabled && host.endpoint && target.startsWith("http")
              ? t("toast.imageUploaded")
              : t("toast.imageInserted"),
          );
        } catch (error) {
          showToast(t("toast.imageFailed", { message: errorMessage(error) }));
        }
      }
    },
    [showToast],
  );

  /** Inline local images before HTML/PDF export; Markdown keeps relative paths. */
  const inlineImagesForExport = useCallback(async (source: string) => {
    const root = filesRef.current?.root;
    // Images pasted in the browser are already data URIs; there's no local path to resolve
    if (!isDesktop() || !root) return source;
    return inlineLocalImages(source, async (path) => {
      if (!isAssetPath(path)) return null;
      const name = path.slice(ASSET_DIR.length + 1);
      if (!name || name.includes("/")) return null;
      const mime = mimeFromAssetPath(path);
      if (!mime) return null;
      try {
        const bytes = await desktopAssets.read(root, name);
        return dataUriOf(Uint8Array.from(bytes), mime);
      } catch {
        // Image deleted externally: keep the original path rather than losing the document body
        return null;
      }
    });
  }, []);

  /**
   * Turn diagram fences into inlined image data URIs for HTML / PDF / EPUB export.
   * Renderer failures (offline server, bad syntax) keep the original source block.
   */
  const inlineDiagramsForExport = useCallback(
    async (source: string) => inlineDiagramBlocks(source, resolveDiagramDataUri),
    [],
  );

  /* ------------------------------ Export ------------------------------ */

  const openExport = useCallback(() => {
    // Snapshot the selection when opening: the dialog is modal, so it can't change afterwards
    setExportSelection(editorRef.current?.selectionRange() ?? null);
    setExportOpen(true);
  }, []);

  /** Take a named manual snapshot of the current document. */
  const snapshotNow = useCallback(() => {
    const id = activeIdRef.current;
    const doc = id ? workspaceRef.current?.get(id) : undefined;
    if (!id || !doc) return;
    revisionStoreRef.current?.record(id, doc.source, true);
    setRevisionTick((n) => n + 1);
    showToast(t("toast.revisionSaved"));
  }, [showToast]);

  /** Restore a revision through the editor's single undo stack. */
  const restoreRevision = useCallback(
    (revision: Revision) => {
      const ok = editorRef.current?.replaceAll(revision.source);
      if (!ok) {
        showToast(t("toast.revisionFailed"));
        return;
      }
      setRevisionOpen(false);
      showToast(t("toast.revisionRestored"));
    },
    [showToast],
  );

  /** 全库搜索的数据源：每次查询时现取快照，避免把整库文本塞进 state。 */
  const getLibraryDocs = useCallback((): LibraryDoc[] => {
    const workspace = workspaceRef.current;
    if (!workspace) return [];
    return docsRef.current.map((summary) => ({
      id: summary.id,
      title: summary.title,
      source: workspace.get(summary.id)?.source ?? "",
    }));
  }, []);

  /** 全库替换：逐篇走各自的 store，于是每篇都留下一步可撤销的记录。 */
  const applyLibraryReplace = useCallback(
    (plans: ReplacePlan[]) => {
      const workspace = workspaceRef.current;
      if (!workspace) return;
      let docsChanged = 0;
      let total = 0;
      for (const plan of plans) {
        const store = workspace.store(plan.id);
        if (!store) continue;
        const ir = parseMarkdown({ source: plan.source }).ir;
        store.apply([{ type: "replaceDocument", children: ir.children, source: plan.source }]);
        docsChanged += 1;
        total += plan.count;
      }
      setSearchOpen(false);
      showToast(t("toast.replacedInLibrary", { count: total, docs: docsChanged }));
    },
    [showToast],
  );

  /** 属性面板保存：整篇替换源码，走编辑器句柄 = 一步撤销 + 两个视图同步 + 自动保存。 */
  const saveProperties = useCallback(
    (nextSource: string) => {
      const ok = editorRef.current?.replaceAll(nextSource);
      if (!ok) {
        showToast(t("toast.propsFailed"));
        return;
      }
      setPropsOpen(false);
      showToast(t("toast.propsSaved"));
    },
    [showToast],
  );

  /** AI selection ops (continue / polish / translate) through the ai-chat plugin's provider. */
  const runAIEdit = async (kind: "continue" | "polish" | "translate") => {
    const editor = editorRef.current;
    const service = runtimeRef.current?.contribution<unknown>("providers", "ai-chat.provider")
      ?.value as
      | {
          configured(): boolean;
          editAction(
            kind2: "continue" | "polish" | "translate",
            text: string,
            onDelta: (delta: string) => void,
            signal?: AbortSignal,
          ): Promise<string>;
        }
      | undefined;
    if (!editor || !service?.configured()) {
      // Point the user at the AI panel for configuration.
      setActiveTab("ai");
      if (mode === "focus") changeMode("manage");
      setRightOpen(true);
      showToast(t("ai.notConfigured"));
      return;
    }
    const sel = editor.selectionRange();
    const doc = activeIdRef.current ? workspaceRef.current?.get(activeIdRef.current) : undefined;
    const selected = sel && doc ? doc.source.slice(sel.from, sel.to) : "";
    if (!sel || sel.from === sel.to || !selected.trim()) {
      showToast(t("ai.needSelection"));
      return;
    }
    const controller = new AbortController();
    aiAbortRef.current = controller;
    setAiWorking(t("ai.working"));
    try {
      const result = await service.editAction(kind, selected, () => {}, controller.signal);
      if (kind === "continue") {
        // Continue inserts after the selection; polish/translate replace it.
        editor.replaceRange(sel.to, sel.to, result);
      } else {
        editor.replaceRange(sel.from, sel.to, result);
      }
      showToast(t("ai.done"));
    } catch (error) {
      if ((error as Error)?.name === "AbortError") showToast(t("ai.stopped"));
      else
        showToast(
          t("ai.failed", { message: error instanceof Error ? error.message : String(error) }),
        );
    } finally {
      aiAbortRef.current = null;
      setAiWorking(null);
    }
  };

  const stopAIEdit = () => aiAbortRef.current?.abort();

  /** Copy Markdown source (selection if any, else whole document) to the clipboard. */
  const copySource = useCallback(async () => {
    const doc = activeIdRef.current ? workspaceRef.current?.get(activeIdRef.current) : undefined;
    if (!doc) {
      showToast(t("toast.copyFailed"));
      return;
    }
    const text = copySlice(doc.source, editorRef.current?.selectionRange() ?? null);
    const ok = await copyText(text);
    showToast(ok ? t("toast.copiedSource") : t("toast.copyFailed"));
  }, [showToast]);

  const runExport = useCallback(
    async (format: ExportFormat, scope: ExportScope) => {
      const workspace = workspaceRef.current;
      const id = activeIdRef.current;
      const doc = id ? workspace?.get(id) : undefined;
      if (!doc) {
        showToast(t("export.failed", { message: t("export.noDoc") }));
        return;
      }
      setExporting(true);
      try {
        // Export what's on screen: include unsaved edits instead of waiting for autosave.
        //
        // Narrow the selection before inlining images: inlining replaces relative paths with
        // long data URIs, which shifts all source offsets, so buildExport can't slice by the
        // original range afterwards.
        const requested = scope === "selection" ? clampRange(doc.source, exportSelection) : null;
        const picked = requested ? doc.source.slice(requested.from, requested.to) : null;
        const selected = picked && picked.trim() ? picked : null;
        const imageReadySource =
          format === "markdown"
            ? (selected ?? doc.source)
            : await inlineImagesForExport(selected ?? doc.source);
        // Only HTML-family formats benefit: PDF reuses this HTML body, EPUB too.
        // DOCX/ODT/LaTeX keep code semantics, and Markdown keeps the original fences.
        const exportSource =
          format === "html" || format === "pdf" || format === "epub"
            ? await inlineDiagramsForExport(imageReadySource)
            : imageReadySource;
        const payload = await buildExport({
          format,
          title: doc.title,
          source: exportSource,
          partial: Boolean(selected),
          selectionSuffix: t("export.fileSuffix.selection"),
          lang: locale,
          customCss: settings.customCss,
          imageBase: settings.imageBase,
          tocTitle: t("export.contents"),
        });

        if (format === "pdf") {
          // Close the dialog before mounting the print snapshot: the dialog shouldn't appear on paper
          setExportOpen(false);
          setPrintSheet({
            html: String(payload.contents),
            // The print dialog's default filename comes from document.title
            title: payload.fileName.replace(/\.pdf$/i, ""),
          });
          return;
        }

        const result = await saveExportFile(payload, {
          defaultDir: filesRef.current?.root ?? null,
        });
        if (!result.saved) return;
        setExportOpen(false);
        showToast(t("export.done", { name: payload.fileName }));
      } catch (error) {
        showToast(t("export.failed", { message: errorMessage(error) }));
      } finally {
        setExporting(false);
      }
    },
    [exportSelection, locale, showToast, inlineImagesForExport],
  );

  /**
   * PDF: mount the body into the print sheet, then open the system print dialog two frames later.
   *
   * The two frames are intentional: the first lets React commit the DOM, the second lets
   * stylesheets and font substitution settle. Skipping one may hand the print dialog a blank,
   * unlaid-out page.
   */
  useEffect(() => {
    const sheet = printSheet;
    if (!sheet) return;
    let cancelled = false;
    const previousTitle = document.title;
    if (sheet.title) document.title = sheet.title;

    const clear = () => {
      if (cancelled) return;
      document.title = previousTitle;
      setPrintSheet(null);
    };
    window.addEventListener("afterprint", clear);

    const frame = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        void printCurrentWindow().catch((error) => {
          if (!cancelled) {
            showToast(t("export.failed", { message: errorMessage(error) }));
          }
        });
      });
    });
    // Some platforms never dispatch afterprint: clean up as a fallback so the sheet doesn't linger
    const timer = window.setTimeout(clear, 120_000);

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", clear);
      document.title = previousTitle;
    };
  }, [printSheet, showToast]);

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

  /* ------------------------------ Settings · theme and shortcuts ------------------------------ */

  /**
   * Settings take effect and are saved immediately.
   *
   * Writing CSS variables and calling Autosave.setDelay both live here: the settings dialog
   * only updates state. Keeping side effects in one place avoids drift such as changing the
   * font size in the dialog while the export preview stays unchanged.
   */
  useLayoutEffect(() => {
    settingsRef.current = settings;
    // Write CSS variables during the layout phase: a frame later, a user with a saved 20px font would briefly see 16px
    applySettings(settings);
    // Theme pack first, custom CSS second: the user's own tweaks win over a pack's colours
    applyCustomCss(document, composeStyles(themeCssFor(activePack, theme), settings.customCss));
    document.body.classList.toggle("number-headings", settings.headingNumbers);
    saveSettings(settings);
    autosaveRef.current?.setDelay(settings.autosaveMs);
  }, [settings, activePack, theme]);

  useEffect(() => {
    // When following the system, track appearance changes; with a fixed light/dark theme this listener does nothing
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!media) return;
    const sync = () => setSystemDark(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    // Both elements carry the mode: `body` because the stylesheet keys its own dark rules off it,
    // `html` because theme packs set their variables there (so any rule a user writes on body
    // still overrides them — see themeCssFor).
    document.documentElement.dataset.t = theme;
    document.body.dataset.t = theme;
  }, [theme]);

  useEffect(() => {
    document.body.classList.toggle("focus-mode", mode === "focus");
  }, [mode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) {
        if (e.key === "Escape") {
          setPaletteOpen(false);
          editorRef.current?.closeFind();
        }
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "p") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (key === "f") {
        e.preventDefault();
        if (e.shiftKey) setSearchOpen(true);
        else editorRef.current?.openFind();
      } else if (key === "z") {
        e.preventDefault();
        const ok = e.shiftKey ? editorRef.current?.redo() : editorRef.current?.undo();
        showToast(
          ok ? (e.shiftKey ? t("toast.redone") : t("toast.undone")) : t("toast.nothingToUndo"),
        );
      } else if (key === "y") {
        e.preventDefault();
        showToast(editorRef.current?.redo() ? t("toast.redone") : t("toast.nothingToRedo"));
      } else if (key === "n") {
        e.preventDefault();
        void createDoc();
      } else if (key === "o") {
        e.preventDefault();
        // ⌘⌥O: open a single file; ⌘⇧O: import copies of files; ⌘O: switch workspace folder
        if (e.altKey) void openFile();
        else if (e.shiftKey) void importDocs();
        else void switchFolder();
      } else if (key === "s") {
        e.preventDefault();
        if (e.shiftKey) {
          void runtimeRef.current?.runCommand("webdav.sync").then(({ ok, notified }) => {
            if (!notified) showToast(ok ? t("toast.syncDone") : t("toast.syncNeedConfig"));
          });
        } else {
          void saveNow();
        }
      } else if (key === "e") {
        e.preventDefault();
        openExport();
      } else if (key === "c" && e.shiftKey) {
        e.preventDefault();
        void copySource();
      } else if (key === "t" && e.shiftKey) {
        e.preventDefault();
        setTableOpen(true);
      } else if (key === "p" && e.shiftKey) {
        e.preventDefault();
        setPropsOpen(true);
      } else if (key === ",") {
        // Platform convention: ⌘, opens Preferences
        e.preventDefault();
        setSettingsOpen((v) => !v);
      } else if (key === "u") {
        e.preventDefault();
        void updater.check(true);
      } else if (e.key === "1") {
        e.preventDefault();
        setEditorMode("source");
        showToast(t("toast.sourceMode"));
      } else if (e.key === "2") {
        e.preventDefault();
        setEditorMode("wysiwyg");
        showToast(t("toast.wysiwygMode"));
      } else if (e.key === "Escape") {
        setPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    showToast,
    locale,
    createDoc,
    importDocs,
    saveNow,
    switchFolder,
    openExport,
    copySource,
    updater,
  ]);

  const changeMode = (m: AppMode) => {
    setMode(m);
    const manage = m === "manage";
    setLeftOpen(manage);
    setRightOpen(manage);
    showToast(manage ? t("toast.manageMode") : t("toast.focusMode"));
  };

  /** Explicit light/dark choice stops following the OS appearance. */
  const toggleTheme = useCallback(() => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setSettings((prev) => ({ ...prev, theme: next }));
    showToast(next === "dark" ? t("toast.darkTheme") : t("toast.lightTheme"));
  }, [theme, showToast]);

  const togglePlugin = async (id: string) => {
    const runtime = runtimeRef.current;
    const plugin = runtime?.get(id);
    if (!runtime || !plugin) return;
    const next = !plugin.enabled;
    await runtime.setEnabled(id, next);
    persistPluginEnabled(id, next);
    setPluginSummaries(runtime.list());
    showToast(t(next ? "toast.pluginEnabled" : "toast.pluginDisabled", { name: plugin.name }));
  };

  const runCommand = (cmd: CommandItem) => {
    /** Command labels/groups hold i18n keys; plugin command titles are passed through verbatim. */
    const label = cmd.label.includes(".") && !cmd.label.includes(" ") ? t(cmd.label) : cmd.label;
    // Library search hit: the last segment of the id is the offset (paths may contain colons)
    if (cmd.action.startsWith("note:")) {
      const rest = cmd.action.slice("note:".length);
      const lengthAt = rest.lastIndexOf(":");
      const offsetAt = rest.lastIndexOf(":", lengthAt - 1);
      if (offsetAt > 0) {
        openNoteHit(
          rest.slice(0, offsetAt),
          Number(rest.slice(offsetAt + 1, lengthAt)) || 0,
          Number(rest.slice(lengthAt + 1)) || 0,
        );
      }
      return;
    }
    if (cmd.action.startsWith("plugin:")) {
      const id = cmd.action.slice("plugin:".length);
      void runtimeRef.current?.runCommand(id).then(({ ok, notified }) => {
        if (!notified)
          showToast(ok ? t("toast.executed", { label }) : t("toast.executeFailed", { label }));
      });
      return;
    }
    if (cmd.action.startsWith("open-recent:")) {
      const [, kind, path] = cmd.action.split(":");
      void (async () => {
        if (kind === "file") await openSingleFile(path);
        else await switchToFolderRoot(path);
        rememberRecent({ path, kind: kind === "file" ? "file" : "folder" });
        window.location.reload();
      })();
      return;
    }
    switch (cmd.action) {
      case "source":
        setEditorMode((m) => (m === "wysiwyg" ? "source" : "wysiwyg"));
        showToast(editorMode === "wysiwyg" ? t("toast.sourceMode") : t("toast.wysiwygMode"));
        break;
      case "new-doc":
        void createDoc();
        break;
      case "new-from-template":
        setTemplateOpen(true);
        break;
      case "import":
        void importDocs();
        break;
      case "save":
        void saveNow();
        break;
      case "find":
        editorRef.current?.openFind();
        break;
      case "open-folder":
        void switchFolder();
        break;
      case "open-file":
        void openFile();
        break;
      case "undo":
        showToast(editorRef.current?.undo() ? t("toast.undone") : t("toast.nothingToUndo"));
        break;
      case "redo":
        showToast(editorRef.current?.redo() ? t("toast.redone") : t("toast.nothingToRedo"));
        break;
      case "ai-continue":
        setActiveTab("ai");
        if (mode === "focus") changeMode("manage");
        showToast(t("toast.aiContinue"));
        break;
      case "ai-selection-continue":
        void runAIEdit("continue");
        break;
      case "ai-polish":
        void runAIEdit("polish");
        break;
      case "ai-translate":
        void runAIEdit("translate");
        break;
      case "sync":
        void runtimeRef.current?.runCommand("webdav.sync").then(({ ok, notified }) => {
          if (!notified) showToast(ok ? t("toast.syncDone") : t("toast.syncNeedConfig"));
        });
        break;
      case "check-update":
        void updater.check(true);
        break;
      case "export":
        openExport();
        break;
      case "copy-source":
        void copySource();
        break;
      case "toggle-focus":
        changeMode(mode === "focus" ? "manage" : "focus");
        break;
      case "toggle-theme":
        toggleTheme();
        break;
      case "search-library":
        setSearchOpen(true);
        break;
      case "properties":
        setPropsOpen(true);
        break;
      case "revisions":
        setRevisionOpen(true);
        break;
      case "snapshot":
        snapshotNow();
        break;
      case "insert-table":
        setTableOpen(true);
        break;
      case "settings":
        setSettingsOpen(true);
        break;
      default:
        showToast(label);
    }
  };

  /* ------------------------------ Render ------------------------------ */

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

  const activeSummary = activeId ? docs.find((doc) => doc.id === activeId) : undefined;
  const activeDoc = activeId ? workspaceRef.current?.get(activeId) : undefined;
  const docTitle = activeDoc?.title ?? "Vellink";
  const chrome = windowChrome(isDesktop(), navigator.userAgent);
  // Wiki-link index: recompute when the doc list changes or the active source is edited.
  // activeDoc.source covers typing; docs covers create/delete/rename and external reloads.
  const linkSourceRevision = activeDoc?.source;
  const linkIndex = useMemo(() => {
    const ws = workspaceRef.current;
    const snapshots = docs.map((doc) => {
      const full = ws?.get(doc.id);
      return { id: doc.id, title: doc.title, source: full?.source ?? "" };
    });
    return buildLinkIndex(snapshots);
  }, [docs, linkSourceRevision]);

  // Revision list: recompute when snapshots change or the document source is edited.
  const documentRevisions = useMemo(() => {
    const all = revisionStoreRef.current?.list() ?? [];
    return activeId
      ? all.filter((r) => r.docId === activeId).sort((a, b) => b.createdAt - a.createdAt)
      : [];
  }, [activeId, linkSourceRevision, revisionTick]);

  const backlinks = activeId ? backlinksFor(linkIndex, activeId) : [];
  const outgoing = activeId ? outgoingFor(linkIndex, activeId) : [];
  /** Open a linked document by id or title (outgoing targets may be a title). */
  const openLinkTarget = useCallback(
    (target: string, offset?: number) => {
      const ws = workspaceRef.current;
      if (!ws) return;
      const direct = ws.get(target);
      const byTitle = ws.summaries().find((d) => d.title.toLowerCase() === target.toLowerCase());
      const id = direct ? target : byTitle?.id;
      if (id) openNoteHit(id, offset ?? 0, 0);
    },
    [openNoteHit],
  );
  const saveState: SaveState | "dirty" = (() => {
    if (!activeId) return "idle";
    const doc = workspaceRef.current?.get(activeId);
    if (saveStates[activeId] === "saving") return "saving";
    if (saveStates[activeId] === "error") return "error";
    return doc && doc.source !== doc.savedSource ? "dirty" : "idle";
  })();

  return (
    <div className={`app ${printSheet ? "has-print-sheet" : ""}`}>
      <IconSprite />
      <TitleBar
        mode={mode}
        theme={theme}
        chrome={chrome}
        leftOpen={mode === "manage" && leftOpen}
        rightOpen={mode === "manage" && rightOpen}
        docName={docTitle}
        onModeChange={changeMode}
        onThemeToggle={toggleTheme}
        onToggleLeft={() => setLeftOpen((v) => !v)}
        onToggleRight={() => setRightOpen((v) => !v)}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="body">
        <FileDrawer
          docs={(tagMatchedIds ? docs.filter((doc) => tagMatchedIds.has(doc.id)) : docs).map(
            (doc) => ({
              id: doc.id,
              uid: doc.uid,
              title: doc.title,
              dirty: doc.dirty,
              fileName: storage.kind === "files" ? baseName(doc.id) : undefined,
            }),
          )}
          activeId={activeId}
          collapsed={mode === "focus" || !leftOpen}
          onSelect={selectDoc}
          onNew={() => void createDoc()}
          onImport={() => void importDocs()}
          onDelete={deleteDoc}
          onReorder={storage.kind === "browser" ? reorderDocs : undefined}
          workspaceDir={storage.root}
          onNewInFolder={(dir) => void createDoc(undefined, dir)}
          onMoveDoc={(id, dir) => void moveDoc(id, dir)}
          onDeleteFolder={(dir) => void deleteFolder(dir)}
          onOpenFolder={() => void switchFolder()}
          onRevealFolder={() => void revealFolder()}
          tags={tagIndex.tree}
          activeTag={tagFilter}
          onPickTag={setTagFilter}
        />

        <div className="editor-column">
          {/* Single-file mode shows exactly one document: a tab strip would be noise */}
          {!storage.singleFile && (
            <TabBar
              tabs={tabItems}
              activeId={activeId}
              onSelect={selectDoc}
              onClose={closeDoc}
              onTogglePin={(id) => setTabs((prev) => togglePin(prev, id))}
              onMove={(from, to) => setTabs((prev) => moveTab(prev, from, to))}
            />
          )}
          {/* Editor failure stays inside the editing surface: the shell (tree, tabs, status bar,
              settings) must survive so the user can switch documents or open source view. */}
          <ErrorBoundary
            name="editor"
            title={t("crash.editorTitle")}
            variant="block"
            resetKeys={[activeId ?? "", editorMode]}
          >
            <FaultProbe slot="editor" />
            <Editor
              key={activeSummary?.uid ?? "empty"}
              ref={editorRef}
              store={active && active.id === activeId ? active.store : null}
              docId={activeId ?? ""}
              docUid={activeSummary?.uid ?? ""}
              docName={docTitle}
              mode={editorMode}
              onStats={handleStats}
              typewriter={settings.typewriter}
              focusLines={settings.focusLines}
              settingsVersion={rendererVersion}
              onNotify={showToast}
              onImages={(files) => void handleImages(files)}
              onEditProperties={() => setPropsOpen(true)}
              spellcheck={settings.spellcheck}
            />
          </ErrorBoundary>
        </div>

        <SideDrawer
          tab={activeTab}
          collapsed={mode === "focus" || !rightOpen}
          onTabChange={setActiveTab}
          outline={outline}
          onJump={jumpTo}
          backlinks={backlinks}
          outgoing={outgoing}
          unresolved={linkIndex.unresolved}
          onOpenDoc={openLinkTarget}
          plugins={plugins}
          pluginErrors={pluginErrors}
          onTogglePlugin={togglePlugin}
          runtime={runtimeReady}
          notify={showToast}
        />
      </div>

      <StatusBar
        pluginCount={plugins.filter((p) => p.enabled).length}
        stats={stats}
        saveState={saveState}
        savedAt={savedAt}
        docCount={docs.length}
        dirtyCount={docs.filter((doc) => doc.dirty).length}
        storageKind={storage.kind}
        storagePath={storage.root}
        liveWatch={liveWatch}
        version={updater.currentVersion}
        goal={goalProgress(dailyLog[dayKey(new Date())] ?? 0, settings.dailyGoal)}
        streak={streakOf(dailyLog, new Date())}
        onCheckUpdate={() => void updater.check(true)}
      />

      <CommandPalette
        open={paletteOpen}
        commands={paletteCommands}
        onClose={() => setPaletteOpen(false)}
        onRun={runCommand}
        searchNotes={searchNotes}
      />

      <UpdateNotice updater={updater} />

      {aiWorking && (
        <div className="ai-working" role="status">
          <span className="ai-working-dot" aria-hidden="true" />
          <span>{aiWorking}</span>
          <button onClick={stopAIEdit}>{t("ai.stop")}</button>
        </div>
      )}

      <TemplateDialog
        open={templateOpen}
        custom={customTemplates}
        currentSource={activeDoc?.source ?? ""}
        onPick={(tpl) => {
          setTemplateOpen(false);
          void createDoc(tpl);
        }}
        onSaveCustom={saveCurrentAsTemplate}
        onDeleteCustom={deleteTemplate}
        onClose={() => setTemplateOpen(false)}
      />

      <LibrarySearchDialog
        open={searchOpen}
        getDocs={getLibraryDocs}
        tagIndex={tagIndex.perDoc}
        onOpenHit={(id, offset) => {
          setSearchOpen(false);
          openNoteHit(id, offset, 0);
        }}
        onReplace={applyLibraryReplace}
        onClose={() => setSearchOpen(false)}
      />

      <PropertyDialog
        open={propsOpen}
        source={activeDoc?.source ?? ""}
        onSave={saveProperties}
        onClose={() => setPropsOpen(false)}
      />

      <RevisionDialog
        open={revisionOpen}
        docTitle={docTitle}
        revisions={documentRevisions}
        currentSource={activeDoc?.source ?? ""}
        onClose={() => setRevisionOpen(false)}
        onRestore={restoreRevision}
        onSnapshot={snapshotNow}
      />

      <ExportDialog
        open={exportOpen}
        title={docTitle}
        selection={exportSelection}
        busy={exporting}
        onClose={() => setExportOpen(false)}
        onExport={(format, scope) => void runExport(format, scope)}
      />

      <SettingsDialog
        open={settingsOpen}
        settings={settings}
        onChange={setSettings}
        onClose={() => setSettingsOpen(false)}
        themePacks={themePacks}
        resolvedTheme={theme}
        onImportThemePack={importThemePack}
        onRemoveThemePack={deleteThemePack}
        onNotify={showToast}
      />

      <TableDialog open={tableOpen} onClose={() => setTableOpen(false)} onInsert={insertTable} />
      {printSheet && (
        <>
          {/* Print sheet styles are isolated from the app: every selector is scoped under .print-sheet */}
          <style>{docCss(".print-sheet", { dark: false })}</style>
          <div className="print-sheet" dangerouslySetInnerHTML={{ __html: printSheet.html }} />
        </>
      )}

      <div className={`hint ${toast ? "show" : ""}`}>{toast}</div>
    </div>
  );
}
