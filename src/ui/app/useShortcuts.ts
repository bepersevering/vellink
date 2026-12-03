/**
 * Keyboard shortcuts and the command palette dispatcher.
 *
 * This is the only hook that needs every other domain's actions: it is composed last, so the
 * callbacks it captures are all stable for the lifetime of the app.
 */

import { useEffect } from "react";
import { t } from "../../i18n";
import { openSingleFile, switchToFolderRoot } from "../../core/workspace-env";
import type { CommandItem } from "../data";
import { rememberRecent, type AppModel } from "./model";
import { usePeriodic } from "./usePeriodic";
import type { Period } from "../../core/periodic";
import type { useWorkspace } from "./useWorkspace";
import type { useLibrary } from "./useLibrary";
import type { useTabs } from "./useTabs";
import type { useExportFlow } from "./useExportFlow";

interface Domains {
  workspace: ReturnType<typeof useWorkspace>;
  tabs: ReturnType<typeof useTabs>;
  exportFlow: ReturnType<typeof useExportFlow>;
  library: ReturnType<typeof useLibrary>;
}

export function useShortcuts(app: AppModel, domains: Domains) {
  const { createDoc, importDocs, saveNow, switchFolder, openFile } = domains.workspace;
  const { openNoteHit } = domains.tabs;
  const { openExport } = domains.exportFlow;
  const { copySource, runAIEdit, snapshotNow } = domains.library;
  const createPeriodic = usePeriodic(createDoc, (title) =>
    app.docs.some((doc) => doc.title === title),
  );
  const {
    locale,
    mode,
    editorMode,
    setEditorMode,
    setPaletteOpen,
    setShortcutsOpen,
    setAboutOpen,
    setSearchOpen,
    setSettingsOpen,
    setTableOpen,
    setLeftOpen,
    setRightOpen,
    setPropsOpen,
    setRevisionOpen,
    setTemplateOpen,
    setActiveTab,
    runtimeRef,
    editorRef,
    updater,
    showToast,
    changeMode,
    toggleTheme,
  } = app;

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
      // ⌘⇧P must be tested before the plain ⌘P branch: both lower-case to "p", and the
      // palette branch used to swallow it, making the properties shortcut unreachable.
      if (key === "p" && e.shiftKey) {
        e.preventDefault();
        setPropsOpen(true);
      } else if (key === "p") {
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
      } else if (key === ",") {
        // Platform convention: ⌘, opens Preferences
        e.preventDefault();
        setSettingsOpen((v) => !v);
      } else if (key === "u" && e.shiftKey) {
        // ⌘U is underline in the WYSIWYG editor; update check moved to ⌘⇧U.
        e.preventDefault();
        void updater.check(true);
      } else if (e.key === "1") {
        e.preventDefault();
        if (e.shiftKey) changeMode("focus");
        else {
          setEditorMode("source");
          showToast(t("toast.sourceMode"));
        }
      } else if (e.key === "2") {
        e.preventDefault();
        if (e.shiftKey) changeMode("manage");
        else {
          setEditorMode("wysiwyg");
          showToast(t("toast.wysiwygMode"));
        }
      } else if (key === "\\") {
        // View panes: ⌘\ toggles the file tree, ⌘⇧\ toggles the side panel.
        e.preventDefault();
        if (e.shiftKey) setRightOpen((v) => !v);
        else setLeftOpen((v) => !v);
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
    if (cmd.action.startsWith("format:")) {
      const ok = editorRef.current?.runFormat(cmd.action.slice("format:".length)) ?? false;
      if (!ok) showToast(t("toast.formatNotApplicable"));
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
    if (cmd.action.startsWith("periodic:")) {
      const period = cmd.action.slice("periodic:".length) as Period;
      void createPeriodic(period).then((title) => {
        const workspace = app.workspaceRef.current;
        const doc = app.docs.find((d) => d.title === title);
        if (doc && workspace?.get(doc.id)) {
          workspace.setActive(doc.id);
          showToast(t("toast.periodicOpened", { title }));
        }
      });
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
      case "shortcuts":
        setShortcutsOpen(true);
        break;
      case "about":
        setAboutOpen(true);
        break;
      default:
        showToast(label);
    }
  };

  return { runCommand };
}
