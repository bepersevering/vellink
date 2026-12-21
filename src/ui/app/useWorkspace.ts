/**
 * Workspace lifecycle and document actions: startup, autosave, watcher, imports, folder switching.
 *
 * Extracted by A4 from the old 2150-line App: this hook owns the state it mutates through the
 * shared model, and nothing outside its return object should reach into its effects.
 */

import { useCallback, useEffect, useMemo } from "react";
import { t } from "../../i18n";
import { log } from "../../core/log";
import { storage as persist } from "../../core/persist";
import { Workspace, type ExternalFile } from "../../core/workspace";
import { seedDocuments, fallbackDocument } from "../../core/seed";
import { periodTitle } from "../../core/periodic";
import { registerLifecycleFlush } from "../../core/lifecycle-flush";
import {
  asConflict,
  keepBothTitle,
  type ConflictResolution,
  type ConflictView,
} from "../../core/conflict-resolution";
import { parseTabs, reconcileTabs, rekeyTab, serializeTabs } from "../../core/tabs";
import { canWriteLock } from "../../core/file-lock";
import { openSingleFile, resolveWorkspaceEnv, switchToFolderRoot } from "../../core/workspace-env";
import {
  desktopAssets,
  desktopFs,
  isDesktop,
  onFsChanged,
  pickFolder,
  pickMarkdownFile,
  pickMarkdownFiles,
} from "../../core/desktop/bridge";
import { FileChangeDetector } from "../../core/file-changes";
import { TitleRenamer } from "../../core/title-rename";
import { Autosave } from "../../core/workspace-storage";
import { buildOutline } from "../../core/outline";
import { buildTagTree, collectTags } from "../../core/tags";
import type { DocTemplate } from "../../core/templates";
import { planImports, titleFromFileName } from "../../core/import-docs";
import { isRichImportFile, richFileToMarkdown } from "../../core/import-rich";
import { findRelativeImages, rewriteImagePaths } from "../../core/import-images";
import { findOrphanAssets } from "../../core/orphan-assets";
import { MAX_IMAGE_BYTES, assetName, assetRelativePath, mimeFromAssetPath } from "../../core/asset";
import { TABS_KEY, errorMessage, readStoredTabs, rememberRecent, type AppModel } from "./model";
import { useFileLocks } from "./useFileLocks";

export function useWorkspace(app: AppModel) {
  const {
    locale,
    settingsRef,
    ready,
    setReady,
    docs,
    setDocs,
    activeId,
    setActiveId,
    tabs,
    setTabs,
    sessionsRef,
    setActive,
    setOutline,
    setSaveStates,
    setSavedAt,
    storage,
    setStorage,
    workspaceRef,
    backendRef,
    filesRef,
    autosaveRef,
    revisionStoreRef,
    tableWidthStoreRef,
    seenCharsRef,
    setTagIndex,
    setRevisionTick,
    activeStoreRef,
    activeIdRef,
    renamerRef,
    detectorRef,
    mutationRef,
    setLiveWatch,
    showToast,
    recordDailyProgress,
    setConflict,
    locksRef,
  } = app;

  // Lock lifecycle shares the workspace hook's lifetime: one active lock per app instance.
  useFileLocks(app);

  /* ------------------------------ Workspace startup ------------------------------ */

  useEffect(() => {
    let cancelled = false;
    let unsubscribe = () => undefined as void;
    // A conflicted document retries on every autosave cycle; don't toast on every keystroke.
    let lastConflictToast = 0;

    void (async () => {
      // Desktop reads/writes a local folder; the browser falls back to browser storage; all backends expose the same methods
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
          onError: (id: string, error: unknown) => {
            // Autosave calls onError(id, error): the id is needed to build the resolution view.
            const conflictPayload = asConflict(error);
            if (conflictPayload) {
              setConflict((prev) => {
                // Keep the first snapshot: repeated failed autosaves must not overwrite the
                // versions the panel is currently showing.
                if (prev?.id === id) return prev;
                const doc = workspaceRef.current?.get(id);
                return {
                  id,
                  title: doc?.title ?? id,
                  localSource: doc?.source ?? "",
                  diskSource: conflictPayload.diskSource,
                  copyPath: conflictPayload.copyPath,
                };
              });
              const now = Date.now();
              if (now - lastConflictToast < 30_000) return;
              lastConflictToast = now;
              showToast(t("toast.externalConflict"));
              return;
            }
            showToast(
              error instanceof Error && /quota|storage/i.test(error.name + error.message)
                ? t("toast.storageFull")
                : t("toast.saveFailed"),
            );
          },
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
        const pathFor = (title: string) => env.files?.pathFor(title) ?? title;
        const startup = settingsRef.current.preferences.startup;
        if (startup === "blank") {
          initial = [fallbackDocument(now, pathFor(t("doc.untitled")), t("doc.untitled"))];
        } else if (startup === "daily") {
          const title = periodTitle("daily", new Date());
          initial = [fallbackDocument(now, pathFor(title), title)];
        } else {
          initial = env.fresh
            ? seedDocuments(now, pathFor, locale)
            : [fallbackDocument(now, pathFor(t("doc.untitled")), t("doc.untitled"))];
        }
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
            tableWidthStoreRef.current?.rekey(from, to);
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
      // A document held by another window must never be written, even by a queued autosave.
      if (!canWriteLock(locksRef.current[summary.id])) continue;
      const doc = workspace.get(summary.id);
      if (doc) autosave.schedule(doc);
    }
  }, [docs, locksRef]);

  // Tab strip persistence: order, pins and the active document survive a restart.
  useEffect(() => {
    if (!ready) return;
    // Private mode / quota: the session still works, it just will not restore.
    persist.set(TABS_KEY, serializeTabs(tabs, activeId));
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

  // Never lose the last keystrokes: flush pending autosave / renames before the page goes away.
  useEffect(() => {
    if (!ready) return;
    return registerLifecycleFlush({
      flush: () => {
        void renamerRef.current?.flush();
        void autosaveRef.current?.flush();
      },
    });
  }, [ready]);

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
        tableWidthStoreRef.current?.rekey(id, to);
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
          tableWidthStoreRef.current?.removeDoc(id);
          seenCharsRef.current.delete(id);
        }
        showToast(t("toast.folderDeleted"));
      } catch (error) {
        showToast(t("toast.folderDeleteFailed", { message: errorMessage(error) }));
      }
    },
    [docs, showToast],
  );

  /**
   * Import Markdown files.
   *
   * On desktop, write each file into the current workspace folder (via newPath to avoid
   * name clashes), then add it to the workspace as already saved. In the browser there
   * are no real files, so autosave persists to browser storage. Picked files already contain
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
                await desktopAssets.write(files.root, name, bytes, settingsRef.current.imageFolder);
                return assetRelativePath(name, settingsRef.current.imageFolder);
              } catch {
                return null;
              }
            });
          }

          const path = await files.newPath(titleFromFileName(item.sourceName, t("doc.untitled")));
          await desktopFs.write(path, text, undefined, files.root);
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

  /** Import HTML / DOCX files by converting them to Markdown with the clipboard pipeline. */
  const importRichDocs = useCallback(async () => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = ".html,.htm,.docx";
    input.style.display = "none";
    document.body.appendChild(input);
    const picked = await new Promise<FileList | null>((resolve) => {
      input.onchange = () => resolve(input.files);
      input.oncancel = () => resolve(null);
      input.click();
    });
    input.remove();
    if (!picked || picked.length === 0) return;

    try {
      const sources: { name: string; text: string }[] = [];
      for (const file of Array.from(picked)) {
        if (!isRichImportFile(file.name)) continue;
        const bytes = new Uint8Array(await file.arrayBuffer());
        const { markdown } = await richFileToMarkdown(bytes, file.name, document);
        const base = file.name.replace(/\.[^.]+$/, "");
        sources.push({ name: base, text: markdown });
      }
      if (sources.length === 0) {
        showToast(t("toast.importFailed", { message: t("toast.importBadFile") }));
        return;
      }

      const plan = planImports(
        sources,
        workspace.summaries().map((doc) => doc.title),
        t("doc.untitled"),
      );
      const files = filesRef.current;
      if (files) mutationRef.current += 1;
      const entries: { title: string; source: string; id?: string; saved?: boolean }[] = [];
      for (const item of plan.items) {
        if (files) {
          const path = await files.newPath(titleFromFileName(item.sourceName, t("doc.untitled")));
          await desktopFs.write(path, item.text, undefined, files.root);
          detectorRef.current?.markOwn(path);
          entries.push({ title: item.title, source: item.text, id: path, saved: true });
        } else {
          entries.push({ title: item.title, source: item.text });
        }
      }
      const added = workspace.importDocs(entries);
      if (added.length > 0) {
        showToast(t("toast.imported", { count: added.length, skipped: plan.skipped.length }));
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
      tableWidthStoreRef.current?.removeDoc(id);

      // Desktop: after deletion, trash images no document references (move to trash, don't delete outright)
      const files = filesRef.current;
      if (files?.root) {
        void (async () => {
          try {
            const names = await desktopAssets.list(files.root, settingsRef.current.imageFolder);
            if (!names.length) return;
            const sources = workspace
              .summaries()
              .map((summary) => workspace.get(summary.id)?.source ?? "");
            const orphans = findOrphanAssets(sources, names, settingsRef.current.imageFolder);
            for (const name of orphans) {
              await desktopAssets.trash(
                files.root,
                name,
                `${files.root}/.vellink-trash/assets`,
                settingsRef.current.imageFolder,
              );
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
    if (!canWriteLock(locksRef.current[id])) {
      showToast(t("toast.lockBlocked"));
      return;
    }
    const doc = workspace.get(id);
    if (!doc) return;
    autosave.schedule(doc);
    await autosave.flush(id);
    // ⌘S also flushes pending renames: a manual save should align the file name immediately
    await renamerRef.current?.flush();
    showToast(t("toast.savedNow"));
  }, [locksRef, showToast]);

  /** Flush every open document (and pending rename), not just the active one. */
  const saveAll = useCallback(async () => {
    const workspace = workspaceRef.current;
    const autosave = autosaveRef.current;
    if (!workspace || !autosave) return;
    let blocked = false;
    for (const summary of workspace.summaries()) {
      const doc = workspace.get(summary.id);
      if (!doc) continue;
      if (!canWriteLock(locksRef.current[summary.id])) {
        blocked = true;
        continue;
      }
      autosave.schedule(doc);
      await autosave.flush(summary.id);
    }
    await renamerRef.current?.flush();
    if (blocked) showToast(t("toast.lockBlocked"));
    else showToast(t("toast.savedNow"));
  }, [locksRef, showToast]);

  /** "Edit a copy" from the lock dialog: keep the locked document untouched and open a writable twin. */
  const editLockCopy = useCallback(
    async (id: string) => {
      const workspace = workspaceRef.current;
      const files = filesRef.current;
      if (!workspace) return;
      const doc = workspace.get(id);
      if (!doc) return;
      const title = keepBothTitle(doc.title, t("lock.copySuffix"));
      const path = files ? await files.newPath(title) : undefined;
      const copy = workspace.create(title, path, doc.source);
      // The copy starts with the locked draft's length: only new keystrokes count toward today's goal.
      seenCharsRef.current.set(copy.id, doc.source.length);
      showToast(t("toast.lockCopyCreated"));
    },
    [seenCharsRef, showToast],
  );

  /**
   * Resolve an external-edit conflict. The view is passed in (rather than read from state) so this
   * callback stays stable and always resolves the exact versions the user just reviewed.
   *
   * All three paths cancel any pending autosave first — otherwise the debounce would immediately
   * re-attempt the refused write — and close the panel.
   */
  const resolveConflict = useCallback(
    async (view: ConflictView, choice: ConflictResolution) => {
      const workspace = workspaceRef.current;
      const autosave = autosaveRef.current;
      const files = filesRef.current;
      if (!workspace) return;
      autosave?.cancel(view.id);
      detectorRef.current?.markOwn(view.id);
      mutationRef.current += 1;

      try {
        if (choice === "use-disk") {
          // Accept the outside version: force it into memory and reset the undo stack so the
          // discarded draft can't be undone back into existence.
          workspace.adoptExternal(view.id, view.diskSource);
          await files?.discardConflictCopy(view.id);
          showToast(t("conflict.usedDisk"));
        } else if (choice === "overwrite") {
          // Explicitly discard the outside edit and write our draft with no CAS check.
          await files?.forceWrite(view.id, view.localSource);
          workspace.markSaved(view.id, view.localSource);
          showToast(t("conflict.overwrote"));
        } else {
          // Keep both: the current document adopts the disk version, and our draft becomes a new
          // note next to it. The side copy is discarded because its content now lives in that note.
          workspace.adoptExternal(view.id, view.diskSource);
          if (files) {
            const title = keepBothTitle(view.title, t("conflict.copySuffix"));
            const path = await files.newPath(title);
            await files.forceWrite(path, view.localSource);
            detectorRef.current?.markOwn(path);
            workspace.importDocs([{ title, source: view.localSource, id: path, saved: true }]);
          }
          await files?.discardConflictCopy(view.id);
          showToast(t("conflict.keptBoth"));
        }
      } catch (error) {
        showToast(t("toast.saveFailed", { message: errorMessage(error) }));
      } finally {
        // A refused save left this document's status at "error"; every resolution path has now
        // made memory and disk consistent again, so clear the error indicator.
        setSaveStates((prev) =>
          prev[view.id] === "error" ? { ...prev, [view.id]: "idle" } : prev,
        );
        setConflict(null);
      }
    },
    [setConflict, setSaveStates, showToast],
  );

  return {
    createDoc,
    saveAll,
    resolveConflict,
    moveDoc,
    deleteFolder,
    importDocs,
    importRichDocs,
    reorderDocs,
    switchFolder,
    openFile,
    revealFolder,
    deleteDoc,
    saveNow,
    editLockCopy,
  };
}
