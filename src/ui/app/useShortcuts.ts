/**
 * Keyboard shortcuts and the command palette dispatcher.
 *
 * This is the only hook that needs every other domain's actions: it is composed last, so the
 * callbacks it captures are all stable for the lifetime of the app.
 */

import { useEffect, useRef } from "react";
import { t } from "../../i18n";
import { openSingleFile, switchToFolderRoot } from "../../core/workspace-env";
import { desktopFs, desktopWindow, isDesktop } from "../../core/desktop/bridge";
import { requestDiagnostics } from "../../core/diagnostics";
import { copyText } from "../../core/copy-source";
import { beautifyTableBlock, findTableRange } from "../../core/table-source";
import { LIMITS } from "../../core/settings";
import { insertBlockIdAt, newBlockId } from "../../core/block-refs";
import { commands, type CommandItem } from "../data";
import { actionForBinding } from "../../core/preferences";
import { shouldIgnoreGlobalShortcut } from "../../core/shortcut-target";
import { rememberRecent, type AppModel } from "./model";
import { usePeriodic } from "./usePeriodic";
import type { Period } from "../../core/periodic";
import type { useWorkspace } from "./useWorkspace";
import type { useLibrary } from "./useLibrary";
import type { useTabs } from "./useTabs";
import type { useExportFlow } from "./useExportFlow";

/** Last WebView zoom applied in this window; Tauri 2 has no getter, so start from actual size. */
let webviewZoom = 1;

interface Domains {
  workspace: ReturnType<typeof useWorkspace>;
  tabs: ReturnType<typeof useTabs>;
  exportFlow: ReturnType<typeof useExportFlow>;
  library: ReturnType<typeof useLibrary>;
  /** G6 quick switch; optional so tests/partial hosts need no wiring. */
  quick?: {
    commands: CommandItem[];
    runAction: (action: string) => boolean;
  };
}

export function useShortcuts(app: AppModel, domains: Domains) {
  const {
    createDoc,
    importDocs,
    importRichDocs,
    saveNow,
    saveAll,
    switchFolder,
    openFile,
    moveDoc,
  } = domains.workspace;
  const { openNoteHit, closeDoc } = domains.tabs;
  const { openExport, runExport } = domains.exportFlow;
  const { copySource, copyHtml, runAIEdit, snapshotNow } = domains.library;
  /** Forward to the freshest command dispatcher without re-registering the keydown listener. */
  const runCommandRef = useRef<(cmd: CommandItem) => void>(() => undefined);
  const createPeriodic = usePeriodic(createDoc, (title) =>
    app.docs.some((doc) => doc.title === title),
  );
  /**
   * Insert commands that have no PM node of their own: they share the store's undo stack
   * through the editor's Markdown insertion path, so the source view and WYSIWYG stay in sync.
   */
  const insertSnippet = (kind: string): boolean => {
    const editor = editorRef.current;
    if (!editor) return false;
    const range = editor.selectionRange();
    const source = activeId ? (app.workspaceRef.current?.get(activeId)?.source ?? "") : "";
    const selected = range && range.to > range.from ? source.slice(range.from, range.to) : "";
    switch (kind) {
      case "insert-link": {
        const url = window.prompt(t("toast.setName"), "https://");
        if (!url) return false;
        return editor.insertMarkdown(`[${selected || "link"}](${url})`);
      }
      case "insert-image": {
        const url = window.prompt(t("toast.setName"), "https://");
        if (!url) return false;
        return editor.insertMarkdown(`![${selected || "image"}](${url})`);
      }
      case "insert-footnote": {
        const next = (source.match(/\[\^\d+\]/g) ?? []).length + 1;
        return editor.insertMarkdown(`[^${next}]\n\n[^${next}]: `, { block: true });
      }
      case "insert-inline-math":
        return editor.insertMarkdown("$x$");
      case "insert-toc":
        return editor.insertMarkdown("[TOC]", { block: true });
      case "insert-frontmatter":
        return editor.replaceRange(0, 0, "---\ntitle: \n---\n\n");
      case "insert-link-ref": {
        const id = window.prompt(t("toast.setName"));
        if (!id) return false;
        const url = window.prompt("URL", "https://");
        if (!url) return false;
        return editor.insertMarkdown(`[${id}]: ${url}`, { block: true });
      }
      case "insert-comment":
        return editor.insertMarkdown("<!--  -->");
      case "insert-block-id": {
        const at = range?.from ?? source.length;
        const result = insertBlockIdAt(source, at, newBlockId());
        if (!result) {
          showToast(t("toast.formatNotApplicable"));
          return false;
        }
        // One undo step: replace the whole line region, then place the caret after the id.
        editor.replaceRange(0, source.length, result.source);
        editor.seek(result.caret);
        return true;
      }
      default:
        return false;
    }
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else
      void document.documentElement.requestFullscreen().catch(() => {
        showToast(t("toast.executeFailed", { label: t("cmd.fullscreen") }));
      });
  };

  const {
    locale,
    mode,
    settings,
    setSettings,
    toggleSplit,
    activeId,
    storage,
    editorMode,
    setEditorMode,
    setPaletteOpen,
    setShortcutsOpen,
    setAboutOpen,
    setMarkdownRefOpen,
    setQuickStartOpen,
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
      // Let text fields own their own keys (Cmd+Z in a search box undoes typing, not the doc).
      if (shouldIgnoreGlobalShortcut(e)) return;
      // Custom bindings take precedence over the defaults; an unknown action is ignored.
      const custom = actionForBinding(settings.preferences, e);
      if (custom) {
        const item = commands.find((cmd) => cmd.action === custom);
        if (item) {
          e.preventDefault();
          runCommandRef.current(item);
          return;
        }
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) {
        if (e.key === "Escape") {
          setPaletteOpen(false);
          editorRef.current?.closeFind();
        } else if (e.key === "F8") {
          e.preventDefault();
          changeMode(mode === "focus" ? "manage" : "focus");
        } else if (e.key === "F9") {
          e.preventDefault();
          setSettings((s) => ({ ...s, typewriter: !s.typewriter }));
        } else if (e.key === "F11") {
          e.preventDefault();
          toggleFullscreen();
        }
        return;
      }
      const key = e.key.toLowerCase();
      if (e.key === "Tab") {
        // Ctrl+Tab cycles open documents, matching the multi-document editor convention.
        e.preventDefault();
        const items = domains.tabs.tabItems;
        if (items.length > 1) {
          const at = items.findIndex((item) => item.id === activeId);
          const step = e.shiftKey ? -1 : 1;
          const next = items[(at + step + items.length) % items.length];
          if (next) domains.tabs.selectDoc(next.id);
        }
        return;
      }
      if (e.key === "Home" || e.key === "End") {
        // Jump to document start/end in either view (Typora: Ctrl+Home / Ctrl+End).
        e.preventDefault();
        const length = activeId ? (app.workspaceRef.current?.get(activeId)?.source.length ?? 0) : 0;
        editorRef.current?.seek(e.key === "Home" ? 0 : length);
        return;
      }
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
      } else if (key === "e" && e.shiftKey) {
        // ⌘E is Export; ⌘⇧E selects the contiguous run with the same inline style.
        e.preventDefault();
        if (!editorRef.current?.runFormat("select-style-range"))
          showToast(t("toast.formatNotApplicable"));
      } else if (key === "e") {
        e.preventDefault();
        openExport();
      } else if (key === "k") {
        // ⌘K belongs to G6 quick switch (registered in useQuickSwitch). Keep link insertion
        // reachable from the keyboard, but one modifier away: ⌘⌥K. ⌘⇧K stays the code block.
        if (e.altKey) {
          e.preventDefault();
          insertSnippet("insert-link");
        }
      } else if (key === "m" && e.shiftKey) {
        e.preventDefault();
        editorRef.current?.runFormat("math-block");
      } else if (key === "q" && e.shiftKey) {
        e.preventDefault();
        editorRef.current?.runFormat("blockquote");
      } else if (e.key === "[" && e.shiftKey) {
        e.preventDefault();
        editorRef.current?.runFormat("ordered-list");
      } else if (e.key === "]" && e.shiftKey) {
        e.preventDefault();
        editorRef.current?.runFormat("bullet-list");
      } else if (["=", "+", "-", "_"].includes(e.key) && e.shiftKey) {
        e.preventDefault();
        const up = e.key === "=" || e.key === "+";
        setSettings((s) => ({
          ...s,
          fontSize: Math.max(
            LIMITS.fontSize.min,
            Math.min(LIMITS.fontSize.max, s.fontSize + (up ? 1 : -1)),
          ),
        }));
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
      } else if (e.key === "3" && !e.shiftKey) {
        e.preventDefault();
        toggleSplit();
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
    toggleSplit,
    mode,
    settings,
    activeId,
    storage,
    createDoc,
    importDocs,
    importRichDocs,
    saveNow,
    saveAll,
    switchFolder,
    openExport,
    copySource,
    copyHtml,
    moveDoc,
    closeDoc,
    runExport,
    updater,
  ]);

  const runCommand = (cmd: CommandItem) => {
    if (domains.quick?.runAction(cmd.action)) return;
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
      const id = cmd.action.slice("format:".length);
      const ok = editorRef.current?.runFormat(id) ?? false;
      if (!ok && id.startsWith("insert-")) insertSnippet(id);
      else if (!ok) showToast(t("toast.formatNotApplicable"));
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
      case "split":
        toggleSplit();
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
      case "copy-table":
      case "beautify-table": {
        const source = activeId ? (app.workspaceRef.current?.get(activeId)?.source ?? "") : "";
        const range = findTableRange(source, editorRef.current?.selectionRange()?.from ?? 0);
        if (!range) {
          showToast(t("toast.formatNotApplicable"));
          break;
        }
        const block = source.slice(range.from, range.to);
        if (cmd.action === "copy-table") {
          void copyText(block).then((ok) => {
            showToast(t(ok ? "toast.copiedTable" : "toast.copyFailed"));
          });
        } else {
          const formatted = beautifyTableBlock(block);
          editorRef.current?.replaceRange(range.from, range.to, formatted);
          showToast(t("toast.tableBeautified"));
        }
        break;
      }
      case "settings":
        setSettingsOpen(true);
        break;
      case "shortcuts":
        setShortcutsOpen(true);
        break;
      case "about":
        setAboutOpen(true);
        break;
      case "save-as":
        void runExport("markdown", "all");
        break;
      case "save-all":
        void saveAll();
        break;
      case "print":
        showToast(t("toast.printStarted"));
        void runExport("pdf", "all");
        break;
      case "reveal-doc":
        if (!activeId || storage.kind !== "files") {
          showToast(t("toast.revealFailed", { message: t("export.noDoc") }));
          break;
        }
        void desktopFs.reveal(activeId).catch((error: unknown) => {
          showToast(t("toast.revealFailed", { message: String(error) }));
        });
        break;
      case "rename-doc": {
        const doc = activeId ? app.workspaceRef.current?.get(activeId) : undefined;
        if (!doc) break;
        const name = window.prompt(t("toast.setName"), doc.title);
        if (!name || name === doc.title) break;
        const heading = doc.source.match(/^#\s+.*$/m);
        if (heading) {
          const at = heading.index ?? 0;
          editorRef.current?.replaceRange(at, at + heading[0].length, `# ${name}`);
        } else {
          editorRef.current?.replaceRange(0, 0, `# ${name}\n\n`);
        }
        showToast(t("toast.renamed"));
        break;
      }
      case "move-doc":
        if (activeId) {
          const dir = window.prompt(t("cmd.moveDoc"));
          if (dir) {
            void moveDoc(activeId, dir).then(() => showToast(t("toast.moved")));
          }
        }
        break;
      case "close-doc":
        if (activeId) closeDoc(activeId);
        break;
      case "restore":
        setRevisionOpen(true);
        break;
      case "import-rich":
        void importRichDocs();
        break;
      case "copy-html":
        void copyHtml();
        break;
      case "paste-plain":
        void editorRef.current?.pastePlain().then((ok) => {
          showToast(t(ok ? "toast.pastedPlain" : "toast.noClipboard"));
        });
        break;
      case "spellcheck":
        setSettings((s) => ({ ...s, spellcheck: !s.spellcheck }));
        break;
      case "word-count": {
        const source = activeId ? (app.workspaceRef.current?.get(activeId)?.source ?? "") : "";
        const words =
          (source.match(/[A-Za-z0-9'’-]+/g) ?? []).length + (source.match(/[㐀-鿿]/g) ?? []).length;
        showToast(t("toast.wordCount", { words, chars: source.replace(/\s/g, "").length }));
        break;
      }
      case "delete-word":
        if (!editorRef.current?.runFormat("delete-word")) showToast(t("toast.formatNotApplicable"));
        break;
      case "select-style-range":
        if (!editorRef.current?.runFormat("select-style-range"))
          showToast(t("toast.formatNotApplicable"));
        break;
      case "jump-top":
        editorRef.current?.seek(0);
        break;
      case "jump-bottom":
        editorRef.current?.seek(
          activeId ? (app.workspaceRef.current?.get(activeId)?.source.length ?? 0) : 0,
        );
        break;
      case "find-replace":
        editorRef.current?.openFind();
        break;
      case "palette":
        setPaletteOpen(true);
        break;
      case "outline":
        changeMode("manage");
        setRightOpen(true);
        setActiveTab("outline");
        break;
      case "file-list":
      case "file-tree":
        changeMode("manage");
        setLeftOpen(true);
        break;
      case "typewriter":
        setSettings((s) => ({ ...s, typewriter: !s.typewriter }));
        break;
      case "fullscreen":
        toggleFullscreen();
        break;
      case "new-window":
      case "always-on-top":
      case "devtools":
      case "webview-zoom-in":
      case "webview-zoom-out":
      case "webview-zoom-reset": {
        if (!isDesktop()) {
          showToast(t("toast.desktopOnly"));
          break;
        }
        void (async () => {
          try {
            if (cmd.action === "new-window") await desktopWindow.newWindow();
            else if (cmd.action === "always-on-top") {
              const on = await desktopWindow.toggleAlwaysOnTop();
              showToast(t(on ? "toast.alwaysOnTopOn" : "toast.alwaysOnTopOff"));
            } else if (cmd.action === "devtools") await desktopWindow.openDevtools();
            else {
              const step =
                cmd.action === "webview-zoom-in"
                  ? 0.1
                  : cmd.action === "webview-zoom-out"
                    ? -0.1
                    : 0;
              const next = await desktopWindow.setZoom(step === 0 ? 1 : webviewZoom + step);
              webviewZoom = next;
              showToast(t("toast.zoomLevel", { value: `${Math.round(next * 100)}%` }));
            }
          } catch {
            showToast(t("toast.executeFailed", { label: t(cmd.label) }));
          }
        })();
        break;
      }
      case "zoom-in":
      case "zoom-out":
      case "actual-size":
        setSettings((s) => ({
          ...s,
          fontSize:
            cmd.action === "actual-size"
              ? LIMITS.fontSize.default
              : Math.max(
                  LIMITS.fontSize.min,
                  Math.min(LIMITS.fontSize.max, s.fontSize + (cmd.action === "zoom-in" ? 1 : -1)),
                ),
        }));
        break;
      case "diagnostics":
        requestDiagnostics();
        break;
      case "theme:light":
      case "theme:dark":
      case "theme:system":
        setSettings((s) => ({
          ...s,
          theme: cmd.action.slice("theme:".length) as "light" | "dark" | "system",
        }));
        break;
      case "theme:manage":
      case "theme:more":
        setSettingsOpen(true);
        break;
      case "markdown-ref":
        setMarkdownRefOpen(true);
        break;
      case "quick-start":
        setQuickStartOpen(true);
        break;
      case "feedback":
        window.open("https://github.com/bepersevering/vellink/issues", "_blank", "noopener");
        break;
      default:
        showToast(label);
    }
  };

  runCommandRef.current = runCommand;

  return { runCommand };
}
