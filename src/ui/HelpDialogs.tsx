/**
 * Host-rendered help dialogs: keyboard shortcut sheet and About.
 *
 * Shortcuts are listed from a single static table that mirrors useShortcuts.ts; keeping them
 * visible in-app means users don't need to hunt source code or an external manual. Mod shows
 * as ⌘ on Apple platforms and Ctrl elsewhere, matching what the app actually binds.
 */
import { useEffect } from "react";
import { t } from "../i18n";

/** Minimal shell state slice: App passes its model directly (structural typing keeps App lean). */
interface ShellState {
  shortcutsOpen: boolean;
  setShortcutsOpen: (value: boolean) => void;
  aboutOpen: boolean;
  setAboutOpen: (value: boolean) => void;
  markdownRefOpen: boolean;
  setMarkdownRefOpen: (value: boolean) => void;
  quickStartOpen: boolean;
  setQuickStartOpen: (value: boolean) => void;
}

interface Props {
  state: ShellState;
  version: string;
}

const SHORTCUTS: Array<{ group: string; items: Array<[string, string]> }> = [
  {
    group: "menu.file",
    items: [
      ["⌘N", "cmd.newDoc"],
      ["⌘O", "titlebar.fileTree"],
      ["⌘⌥O", "cmd.openFile"],
      ["⌘⇧O", "cmd.import"],
      ["⌘S", "cmd.save"],
      ["⌘E", "cmd.export"],
    ],
  },
  {
    group: "menu.edit",
    items: [
      ["⌘Z", "cmd.undo"],
      ["⌘⇧Z", "cmd.redo"],
      ["⌘F", "cmd.find"],
      ["⌘⇧F", "cmd.searchLibrary"],
      ["⌘⇧C", "cmd.copySource"],
      ["⌘⌫", "cmd.deleteWord"],
      ["⌘Home / ⌘End", "cmd.jumpTop"],
      ["⌘⇧E", "cmd.selectStyleRange"],
    ],
  },
  {
    group: "menu.view",
    items: [
      ["⌘1", "cmd.toggleSource"],
      ["⌘2", "cmd.toggleSource"],
      ["⌘\\", "titlebar.fileTree"],
      ["⌘⇧\\", "titlebar.sidePanel"],
    ],
  },
  {
    group: "menu.tools",
    items: [
      ["⌘P", "titlebar.palette"],
      ["⌘⇧P", "cmd.properties"],
      ["⌘⇧T", "cmd.insertTable"],
      ["⌘⇧U", "cmd.checkUpdate"],
      ["⌘,", "cmd.settings"],
    ],
  },
  {
    group: "menu.paragraph",
    items: [
      ["⌘1–⌘6", "menu.heading"],
      ["⌘0", "format.paragraph"],
      ["⌘⌥K", "format.insertLink"],
      ["⌘B / ⌘I / ⌘U", "menu.format"],
    ],
  },
  {
    group: "menu.view",
    items: [
      ["F8", "cmd.toggleFocusMode"],
      ["F11", "cmd.fullscreen"],
      ["⌘⇧= / ⌘⇧-", "cmd.actualSize"],
    ],
  },
];

function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
}

export function HelpDialogs({ state, version }: Props) {
  const {
    shortcutsOpen,
    aboutOpen,
    markdownRefOpen,
    quickStartOpen,
    setShortcutsOpen,
    setAboutOpen,
    setMarkdownRefOpen,
    setQuickStartOpen,
  } = state;
  const closeShortcuts = () => setShortcutsOpen(false);
  const closeAbout = () => setAboutOpen(false);
  const closeMarkdown = () => setMarkdownRefOpen(false);
  const closeQuickStart = () => setQuickStartOpen(false);
  useEscape(shortcutsOpen, closeShortcuts);
  useEscape(aboutOpen, closeAbout);
  useEscape(markdownRefOpen, closeMarkdown);
  useEscape(quickStartOpen, closeQuickStart);

  if (!shortcutsOpen && !aboutOpen && !markdownRefOpen && !quickStartOpen) return null;

  if (quickStartOpen) {
    return (
      <div
        className="palette-back"
        onPointerDown={(e) => e.target === e.currentTarget && closeQuickStart()}
      >
        <div
          className="dlg shortcuts-dlg"
          role="dialog"
          aria-modal="true"
          aria-label={t("help.quickStartTitle")}
        >
          <div className="dlg-head">
            <strong>{t("help.quickStartTitle")}</strong>
            <button className="icon-btn" onClick={closeQuickStart} aria-label={t("help.close")}>
              ×
            </button>
          </div>
          <div className="dlg-body shortcuts-body">
            <pre className="markdown-ref">{t("help.quickStartBody")}</pre>
          </div>
        </div>
      </div>
    );
  }

  if (markdownRefOpen) {
    return (
      <div
        className="palette-back"
        onPointerDown={(e) => e.target === e.currentTarget && closeMarkdown()}
      >
        <div
          className="dlg shortcuts-dlg"
          role="dialog"
          aria-modal="true"
          aria-label={t("help.markdownTitle")}
        >
          <div className="dlg-head">
            <strong>{t("help.markdownTitle")}</strong>
            <button className="icon-btn" onClick={closeMarkdown} aria-label={t("help.close")}>
              ×
            </button>
          </div>
          <div className="dlg-body shortcuts-body">
            <pre className="markdown-ref">{t("help.markdownBody")}</pre>
          </div>
        </div>
      </div>
    );
  }

  if (aboutOpen) {
    return (
      <div
        className="palette-back"
        onPointerDown={(e) => e.target === e.currentTarget && closeAbout()}
      >
        <div className="dlg about-dlg" role="dialog" aria-modal="true" aria-label={t("cmd.about")}>
          <div className="dlg-head">
            <strong>{t("cmd.about")}</strong>
            <button className="icon-btn" onClick={closeAbout} aria-label={t("help.close")}>
              ×
            </button>
          </div>
          <div className="dlg-body about-body">
            <div className="about-logo">V</div>
            <div className="about-name">Vellink</div>
            <div className="about-ver">
              {t("help.version")} {version}
            </div>
            <p>{t("guide.plugin.what")}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="palette-back"
      onPointerDown={(e) => e.target === e.currentTarget && closeShortcuts()}
    >
      <div
        className="dlg shortcuts-dlg"
        role="dialog"
        aria-modal="true"
        aria-label={t("help.title")}
      >
        <div className="dlg-head">
          <strong>{t("help.title")}</strong>
          <button className="icon-btn" onClick={closeShortcuts} aria-label={t("help.close")}>
            ×
          </button>
        </div>
        <div className="dlg-body shortcuts-body">
          {SHORTCUTS.map((section, index) => (
            <div className="shortcuts-section" key={`${section.group}-${index}`}>
              <h4>{t(section.group)}</h4>
              {section.items.map(([kbd, label]) => (
                <div className="shortcuts-row" key={kbd + label}>
                  <span>{t(label)}</span>
                  <kbd>{kbd}</kbd>
                </div>
              ))}
            </div>
          ))}
          <p className="shortcuts-note">{t("help.kbdNote")}</p>
        </div>
      </div>
    </div>
  );
}
