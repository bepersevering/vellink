/**
 * Library search/replace, revisions, templates, properties, AI edits and link index.
 *
 * Extracted by A4 from the old 2150-line App: this hook owns the state it mutates through the
 * shared model, and nothing outside its return object should reach into its effects.
 */

import { useCallback, useMemo } from "react";
import { t } from "../../i18n";
import { parseMarkdown } from "../../core/parser/markdown";
import { buildTable } from "../../core/table-insert";
import { copyHtmlText, copySlice, copyText } from "../../core/copy-source";
import { renderBody } from "../../core/export/html";
import { addCustomTemplate, saveCustomTemplates } from "../../core/templates";
import { backlinksFor, buildLinkIndex, outgoingFor } from "../../core/links";
import { parseRefTarget, resolveRef, type RefDoc } from "../../core/block-refs";
import type { Revision } from "../../core/revisions";
import type { LibraryDoc, ReplacePlan } from "../../core/library-search";
import type { AppModel } from "./model";
import type { useTabs } from "./useTabs";

export function useLibrary(app: AppModel, tabs: ReturnType<typeof useTabs>) {
  const { openNoteHit } = tabs;
  const {
    mode,
    setRightOpen,
    setActiveTab,
    setTableOpen,
    docs,
    activeId,
    editorRef,
    workspaceRef,
    revisionStoreRef,
    setRevisionOpen,
    setPropsOpen,
    setSearchOpen,
    setCustomTemplates,
    setAiWorking,
    aiAbortRef,
    revisionTick,
    setRevisionTick,
    runtimeRef,
    activeIdRef,
    docsRef,
    showToast,
    changeMode,
  } = app;
  const activeDoc = activeId ? workspaceRef.current?.get(activeId) : undefined;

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
  /** Open a linked document by id or title; `[[note#anchor]]` also jumps to the heading/block. */
  const openLinkTarget = useCallback(
    (target: string, offset?: number) => {
      const ws = workspaceRef.current;
      if (!ws) return;
      const parsed = parseRefTarget(target);
      const docTarget = parsed?.doc ?? target;
      const direct = ws.get(docTarget);
      const byTitle = ws.summaries().find((d) => d.title.toLowerCase() === docTarget.toLowerCase());
      const id = direct ? docTarget : byTitle?.id;
      if (!id) return;
      let hit = offset ?? 0;
      if (parsed?.anchor && offset === undefined) {
        const docs: RefDoc[] = ws
          .summaries()
          .map((doc) => ({ id: doc.id, title: doc.title, source: ws.get(doc.id)?.source ?? "" }));
        const resolved = resolveRef(parsed, docs);
        if (resolved?.docId === id) hit = resolved.offset;
      }
      openNoteHit(id, hit, 0);
    },
    [openNoteHit],
  );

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

  /** Copy rendered HTML (selection if any) with the Markdown source as plain-text fallback. */
  const copyHtml = useCallback(async () => {
    const doc = activeIdRef.current ? workspaceRef.current?.get(activeIdRef.current) : undefined;
    if (!doc) {
      showToast(t("toast.copyFailed"));
      return;
    }
    const source = copySlice(doc.source, editorRef.current?.selectionRange() ?? null);
    const ok = await copyHtmlText(renderBody(parseMarkdown({ source }).ir), source);
    showToast(ok ? t("toast.copiedHtml") : t("toast.copyFailed"));
  }, [showToast]);

  return {
    copySource,
    copyHtml,
    saveCurrentAsTemplate,
    deleteTemplate,
    insertTable,
    snapshotNow,
    restoreRevision,
    getLibraryDocs,
    applyLibraryReplace,
    saveProperties,
    runAIEdit,
    stopAIEdit,
    activeDoc,
    linkIndex,
    backlinks,
    outgoing,
    openLinkTarget,
    documentRevisions,
  };
}
