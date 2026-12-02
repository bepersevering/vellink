import { Icon } from "./Icon";
import { t } from "../i18n";
import { WindowControls } from "./WindowControls";
import { MenuBar } from "./MenuBar";
import type { CommandItem } from "./data";
import type { WindowChrome } from "../core/desktop/platform";

export type AppMode = "focus" | "manage";
export type Theme = "light" | "dark";

interface Props {
  mode: AppMode;
  theme: Theme;
  /** Which window controls to draw (E4). */
  chrome: WindowChrome;
  leftOpen: boolean;
  rightOpen: boolean;
  docName: string;
  onModeChange: (m: AppMode) => void;
  onThemeToggle: () => void;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onOpenPalette: () => void;
  onOpenSettings: () => void;
  onRunCommand: (cmd: CommandItem) => void;
}

export function TitleBar({
  mode,
  theme,
  chrome,
  leftOpen,
  rightOpen,
  docName,
  onModeChange,
  onThemeToggle,
  onToggleLeft,
  onToggleRight,
  onOpenPalette,
  onOpenSettings,
  onRunCommand,
}: Props) {
  return (
    // data-tauri-drag-region makes the bar draggable and, with the
    // allow-internal-toggle-maximize permission, enables double-click maximize
    // on Windows/Linux. macOS keeps its native traffic lights.
    <header className="titlebar" data-tauri-drag-region data-window-chrome={chrome}>
      <div className="win-dots" aria-hidden="true" data-tauri-drag-region>
        <span className="dot r" />
        <span className="dot y" />
        <span className="dot g" />
      </div>

      <MenuBar onRun={onRunCommand} />

      <div className="tb-center" data-tauri-drag-region>
        <span className="saved" title={t("titlebar.saved")} data-tauri-drag-region />
        <span className="doc-name" data-tauri-drag-region>
          {docName}.md
        </span>
        <div className="mode-switch" role="tablist" aria-label={t("titlebar.modeSwitch")}>
          <button
            className={`mode-btn ${mode === "focus" ? "on" : ""}`}
            onClick={() => onModeChange("focus")}
            role="tab"
            aria-selected={mode === "focus"}
          >
            {t("titlebar.focusMode")}
          </button>
          <button
            className={`mode-btn ${mode === "manage" ? "on" : ""}`}
            onClick={() => onModeChange("manage")}
            role="tab"
            aria-selected={mode === "manage"}
          >
            {t("titlebar.manageMode")}
          </button>
        </div>
      </div>

      <div className="tb-right">
        <button
          className="icon-btn"
          onClick={onOpenPalette}
          title={t("titlebar.palette")}
          aria-label={t("titlebar.palette")}
        >
          <Icon name="cmd" />
        </button>
        <button
          className={`icon-btn ${leftOpen ? "on" : ""}`}
          onClick={onToggleLeft}
          title={t("titlebar.fileTree")}
          aria-label={t("titlebar.toggleFileTree")}
          aria-pressed={leftOpen}
        >
          <Icon name="left" />
        </button>
        <button
          className={`icon-btn ${rightOpen ? "on" : ""}`}
          onClick={onToggleRight}
          title={t("titlebar.sidePanel")}
          aria-label={t("titlebar.toggleSidePanel")}
          aria-pressed={rightOpen}
        >
          <Icon name="right" />
        </button>
        <button
          className="icon-btn"
          onClick={onOpenSettings}
          title={t("titlebar.language")}
          aria-label={t("titlebar.language")}
        >
          <Icon name="lang" />
        </button>
        <button
          className="icon-btn"
          onClick={onThemeToggle}
          title={t("titlebar.toggleTheme")}
          aria-label={t("titlebar.toggleTheme")}
        >
          <Icon name={theme === "dark" ? "sun" : "moon"} />
        </button>
        <button
          className="icon-btn"
          onClick={onOpenSettings}
          title={t("titlebar.settings")}
          aria-label={t("titlebar.settings")}
        >
          <Icon name="set" />
        </button>
        {chrome === "custom" && <WindowControls />}
      </div>
    </header>
  );
}
