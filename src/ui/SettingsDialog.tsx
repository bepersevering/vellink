/**
 * 设置面板：字号、行宽、主题、自动保存间隔。
 *
 * 交互取舍：改完立即生效、立即保存，没有「取消」。
 * 理由是这个面板里每一项都能当场看见结果（字变大、栏变窄、主题切换），
 * 让用户先试再确认，比「改完发现没保存」更符合预期；「恢复默认」负责兜底。
 */
import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_SETTINGS,
  LIMITS,
  isDefaultSettings,
  secondsOf,
  type Settings,
  type ThemeMode,
} from "../core/settings";
import { listLocales, setLocale, t, useLocale } from "../i18n";
import { normalizeImageHost } from "../core/image-host";
import { normalizeExportPage, type PaperSize } from "../core/export/page-options";
import { FONT_PRESETS } from "../core/fonts";
import { requestDiagnostics } from "../core/diagnostics";
import type { ResolvedTheme, ThemePack } from "../core/theme-pack";
import { Icon } from "./Icon";
import { ThemePicker } from "./ThemePicker";
import { PluginSettings } from "./PluginSettings";
import type { PluginSettingField } from "../core/plugin/runtime";
import {
  exportConfig,
  importConfig,
  normalizeShortcut,
  REBINDABLE_ACTIONS,
  REBINDABLE_LABELS,
} from "../core/preferences";

type SettingsTab = "writing" | "appearance" | "files" | "export" | "advanced";

const SETTINGS_TABS: ReadonlyArray<{ id: SettingsTab; label: string }> = [
  { id: "writing", label: "settings.tab.writing" },
  { id: "appearance", label: "settings.tab.appearance" },
  { id: "files", label: "settings.tab.files" },
  { id: "export", label: "settings.tab.export" },
  { id: "advanced", label: "settings.tab.advanced" },
];

const THEMES: ReadonlyArray<{ id: ThemeMode; label: string }> = [
  { id: "light", label: "settings.theme.light" },
  { id: "dark", label: "settings.theme.dark" },
  { id: "system", label: "settings.theme.system" },
];

interface Props {
  open: boolean;
  settings: Settings;
  onChange: (next: Settings) => void;
  onClose: () => void;
  /** Installed packs (built-ins included); only the parent touches storage. */
  themePacks: readonly ThemePack[];
  /** Light/dark actually in effect, for the card previews. */
  resolvedTheme: ResolvedTheme;
  onImportThemePack: (pack: ThemePack) => void;
  onRemoveThemePack: (id: string) => void;
  onNotify: (message: string) => void;
  pluginFields: readonly PluginSettingField[];
  onPluginSetting: (pluginId: string, key: string, value: boolean | string | number) => void;
}

export function SettingsDialog({
  open,
  settings,
  onChange,
  onClose,
  themePacks,
  resolvedTheme,
  onImportThemePack,
  onRemoveThemePack,
  onNotify,
  pluginFields,
  onPluginSetting,
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const configInputRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<SettingsTab>("writing");
  const { locale } = useLocale();

  const downloadConfig = () => {
    const blob = new Blob([exportConfig(settings.preferences)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "vellink-config.json";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const uploadConfig = (file: File | undefined) => {
    if (!file) return;
    void file.text().then((text) => {
      const imported = importConfig(text);
      patch({ preferences: imported });
      onNotify(t("toast.configImported"));
    });
  };

  useEffect(() => {
    if (!open) return;
    dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const patch = (next: Partial<Settings>) => onChange({ ...settings, ...next });

  return (
    <div className="export-backdrop" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("settings.title")}
        tabIndex={-1}
        data-settings-tab={tab}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="export-head">
          <div className="export-heading">
            <strong>{t("settings.title")}</strong>
            <span className="export-sub">{t("settings.sub")}</span>
          </div>
          <button
            className="export-close"
            onClick={onClose}
            aria-label={t("settings.done")}
            title={t("settings.done")}
          >
            <Icon name="close" />
          </button>
        </header>

        <nav className="set-tabs" aria-label={t("settings.tabLabel")}>
          {SETTINGS_TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`set-tab ${tab === item.id ? "on" : ""}`}
              onClick={() => setTab(item.id)}
              aria-pressed={tab === item.id}
            >
              {t(item.label)}
            </button>
          ))}
        </nav>

        <section className="set-row" data-tab="writing">
          <div className="set-head">
            <span className="set-label">{t("settings.fontSize")}</span>
            <span className="set-value">{t("settings.px", { value: settings.fontSize })}</span>
          </div>
          <input
            className="set-range"
            type="range"
            min={LIMITS.fontSize.min}
            max={LIMITS.fontSize.max}
            step={LIMITS.fontSize.step}
            value={settings.fontSize}
            onChange={(event) => patch({ fontSize: Number(event.target.value) })}
            aria-label={t("settings.fontSize")}
          />
          <p className="set-hint">{t("settings.fontSizeHint")}</p>
        </section>

        <section className="set-row" data-tab="writing">
          <div className="set-head">
            <span className="set-label">{t("settings.fontFamily")}</span>
          </div>
          <div className="font-picker" role="radiogroup" aria-label={t("settings.fontFamily")}>
            {FONT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                role="radio"
                aria-checked={settings.fontFamily === preset.id}
                className={`font-card ${settings.fontFamily === preset.id ? "on" : ""}`}
                onClick={() => patch({ fontFamily: preset.id })}
              >
                <span className="font-sample" style={{ fontFamily: preset.stack }}>
                  Ag 文字 123
                </span>
                <span className="font-name">{t(preset.label)}</span>
              </button>
            ))}
          </div>
          <p className="set-hint">
            {t(
              FONT_PRESETS.find((p) => p.id === settings.fontFamily)?.hint ??
                "settings.font.systemHint",
            )}
          </p>
        </section>

        <section className="set-row" data-tab="writing">
          <div className="set-head">
            <span className="set-label">{t("settings.lineWidth")}</span>
            <span className="set-value">{t("settings.px", { value: settings.lineWidth })}</span>
          </div>
          <input
            className="set-range"
            type="range"
            min={LIMITS.lineWidth.min}
            max={LIMITS.lineWidth.max}
            step={LIMITS.lineWidth.step}
            value={settings.lineWidth}
            onChange={(event) => patch({ lineWidth: Number(event.target.value) })}
            aria-label={t("settings.lineWidth")}
          />
          <p className="set-hint">{t("settings.lineWidthHint")}</p>
        </section>

        <section className="set-row" data-tab="appearance">
          <div className="set-head">
            <span className="set-label">{t("settings.theme")}</span>
          </div>
          <div className="set-seg" role="radiogroup" aria-label={t("settings.theme")}>
            {THEMES.map((item) => (
              <button
                key={item.id}
                role="radio"
                aria-checked={settings.theme === item.id}
                className={`set-seg-btn ${settings.theme === item.id ? "on" : ""}`}
                onClick={() => patch({ theme: item.id })}
              >
                {t(item.label)}
              </button>
            ))}
          </div>
          <p className="set-hint">{t("settings.themeHint")}</p>
        </section>

        <section className="set-row" data-tab="appearance">
          <div className="set-head">
            <span className="set-label">{t("settings.themePack")}</span>
          </div>
          <ThemePicker
            packs={themePacks}
            selectedId={settings.themePack}
            theme={resolvedTheme}
            onSelect={(id) => patch({ themePack: id })}
            onImport={onImportThemePack}
            onRemove={(id) => {
              // Selecting nothing is the only sane state once the active pack is gone
              if (settings.themePack === id) patch({ themePack: "" });
              onRemoveThemePack(id);
            }}
            onNotify={onNotify}
          />
          <p className="set-hint">{t("settings.themePackHint")}</p>
        </section>

        <section className="set-row" data-tab="files">
          <div className="set-head">
            <span className="set-label">{t("settings.autosave")}</span>
            <span className="set-value">
              {t("settings.seconds", { value: secondsOf(settings.autosaveMs) })}
            </span>
          </div>
          <input
            className="set-range"
            type="range"
            min={LIMITS.autosaveMs.min}
            max={LIMITS.autosaveMs.max}
            step={LIMITS.autosaveMs.step}
            value={settings.autosaveMs}
            onChange={(event) => patch({ autosaveMs: Number(event.target.value) })}
            aria-label={t("settings.autosave")}
          />
          <p className="set-hint">{t("settings.autosaveHint")}</p>
        </section>

        <section className="set-row" data-tab="writing">
          <div className="set-head">
            <span className="set-label">{t("settings.dailyGoal")}</span>
            <span className="set-value">
              {settings.dailyGoal > 0
                ? t("settings.dailyGoalValue", { goal: settings.dailyGoal })
                : t("settings.dailyGoalOff")}
            </span>
          </div>
          <input
            className="set-range"
            type="range"
            min={LIMITS.dailyGoal.min}
            max={LIMITS.dailyGoal.max}
            step={LIMITS.dailyGoal.step}
            value={settings.dailyGoal}
            onChange={(event) => patch({ dailyGoal: Number(event.target.value) })}
            aria-label={t("settings.dailyGoal")}
          />
          <p className="set-hint">{t("settings.dailyGoalHint")}</p>
        </section>

        <section className="set-row set-toggle-row">
          <label className="set-toggle">
            <input
              type="checkbox"
              checked={settings.typewriter}
              onChange={(e) => patch({ typewriter: e.target.checked })}
            />
            <span className="set-label">{t("settings.typewriter")}</span>
          </label>
          <p className="set-hint">{t("settings.typewriterHint")}</p>
        </section>

        <section className="set-row set-toggle-row">
          <label className="set-toggle">
            <input
              type="checkbox"
              checked={settings.smartPunctuation}
              onChange={(e) => patch({ smartPunctuation: e.target.checked })}
            />
            <span className="set-label">{t("settings.smartPunctuation")}</span>
          </label>
          <p className="set-hint">{t("settings.smartPunctuationHint")}</p>
        </section>

        <section className="set-row set-toggle-row">
          <label className="set-toggle">
            <input
              type="checkbox"
              checked={settings.spellcheck}
              onChange={(e) => patch({ spellcheck: e.target.checked })}
            />
            <span className="set-label">{t("settings.spellcheck")}</span>
          </label>
          <p className="set-hint">{t("settings.spellcheckHint")}</p>
        </section>

        <section className="set-row set-toggle-row">
          <label className="set-toggle">
            <input
              type="checkbox"
              checked={settings.headingNumbers}
              onChange={(e) => patch({ headingNumbers: e.target.checked })}
            />
            <span className="set-label">{t("settings.headingNumbers")}</span>
          </label>
          <p className="set-hint">{t("settings.headingNumbersHint")}</p>
        </section>

        <section className="set-row set-toggle-row">
          <label className="set-toggle">
            <input
              type="checkbox"
              checked={settings.mathNumbering}
              onChange={(e) => patch({ mathNumbering: e.target.checked })}
            />
            <span className="set-label">{t("settings.mathNumbering")}</span>
          </label>
          <p className="set-hint">{t("settings.mathNumberingHint")}</p>
        </section>

        <section className="set-row set-toggle-row">
          <label className="set-toggle">
            <input
              type="checkbox"
              checked={settings.mathDisplaylines}
              onChange={(e) => patch({ mathDisplaylines: e.target.checked })}
            />
            <span className="set-label">{t("settings.mathDisplaylines")}</span>
          </label>
          <p className="set-hint">{t("settings.mathDisplaylinesHint")}</p>
        </section>

        <section className="set-row set-toggle-row">
          <label className="set-toggle">
            <input
              type="checkbox"
              checked={settings.mathPhysics}
              onChange={(e) => patch({ mathPhysics: e.target.checked })}
            />
            <span className="set-label">{t("settings.mathPhysics")}</span>
          </label>
          <p className="set-hint">{t("settings.mathPhysicsHint")}</p>
        </section>

        <section className="set-row set-toggle-row">
          <label className="set-toggle">
            <input
              type="checkbox"
              checked={settings.mathPhysicsDiv}
              onChange={(e) => patch({ mathPhysicsDiv: e.target.checked })}
            />
            <span className="set-label">{t("settings.mathPhysicsDiv")}</span>
          </label>
          <p className="set-hint">{t("settings.mathPhysicsDivHint")}</p>
        </section>

        <section className="set-row set-toggle-row">
          <label className="set-toggle">
            <input
              type="checkbox"
              checked={settings.focusLines}
              onChange={(e) => patch({ focusLines: e.target.checked })}
            />
            <span className="set-label">{t("settings.focusLines")}</span>
          </label>
          <p className="set-hint">{t("settings.focusLinesHint")}</p>
        </section>

        <section className="set-row" data-tab="files">
          <div className="set-head">
            <span className="set-label">{t("settings.maxImageEdge")}</span>
            <span className="set-value">
              {settings.maxImageEdge === 0
                ? t("settings.maxImageEdgeOff")
                : t("settings.px", { value: settings.maxImageEdge })}
            </span>
          </div>
          <input
            className="set-range"
            type="range"
            min={0}
            max={4096}
            step={256}
            value={settings.maxImageEdge}
            onChange={(e) => patch({ maxImageEdge: Number(e.target.value) })}
            aria-label={t("settings.maxImageEdge")}
          />
          <p className="set-hint">{t("settings.maxImageEdgeHint")}</p>
        </section>

        <section className="set-row" data-tab="files">
          <div className="set-head">
            <span className="set-label">{t("settings.imageFolder")}</span>
          </div>
          <input
            className="set-text"
            type="text"
            value={settings.imageFolder}
            onChange={(e) => patch({ imageFolder: e.target.value })}
            placeholder=".vellink-assets"
            aria-label={t("settings.imageFolder")}
          />
          <p className="set-hint">{t("settings.imageFolderHint")}</p>
        </section>

        <section className="set-row" data-tab="files">
          <div className="set-head">
            <span className="set-label">{t("settings.imageBase")}</span>
          </div>
          <input
            className="set-text"
            type="text"
            value={settings.imageBase}
            onChange={(e) => patch({ imageBase: e.target.value })}
            placeholder={t("settings.imageBasePlaceholder")}
            aria-label={t("settings.imageBase")}
          />
          <p className="set-hint">{t("settings.imageBaseHint")}</p>
        </section>

        <section className="set-row" data-tab="files">
          <div className="set-head">
            <span className="set-label">{t("settings.plantUmlServer")}</span>
          </div>
          <input
            className="set-text"
            type="url"
            value={settings.plantUmlServer}
            onChange={(e) => patch({ plantUmlServer: e.target.value })}
            placeholder={t("settings.plantUmlServerPlaceholder")}
            aria-label={t("settings.plantUmlServer")}
          />
          <p className="set-hint">{t("settings.plantUmlServerHint")}</p>
        </section>

        <section className="set-row" data-tab="appearance">
          <div className="set-head">
            <span className="set-label">{t("settings.customCss")}</span>
          </div>
          <textarea
            className="set-css"
            value={settings.customCss}
            onChange={(e) => patch({ customCss: e.target.value })}
            placeholder={t("settings.customCssPlaceholder")}
            aria-label={t("settings.customCss")}
            spellCheck={false}
          />
          <p className="set-hint">{t("settings.customCssHint")}</p>
        </section>

        <section className="set-row set-toggle-row">
          <label className="set-toggle">
            <input
              type="checkbox"
              checked={settings.imageHost.enabled}
              onChange={(e) =>
                patch({ imageHost: { ...settings.imageHost, enabled: e.target.checked } })
              }
            />
            <span className="set-label">{t("settings.imageHost.enable")}</span>
          </label>
          <p className="set-hint">{t("settings.imageHost.hint")}</p>
        </section>

        {settings.imageHost.enabled && (
          <section className="set-row set-toggle-row">
            <label className="set-toggle">
              <input
                type="checkbox"
                checked={settings.imageHost.autoUpload}
                onChange={(e) =>
                  patch({
                    imageHost: { ...settings.imageHost, autoUpload: e.target.checked },
                  })
                }
              />
              <span className="set-label">{t("settings.imageHost.autoUpload")}</span>
            </label>
            <p className="set-hint">{t("settings.imageHost.autoUploadHint")}</p>
          </section>
        )}

        {settings.imageHost.enabled && (
          <div className="image-host-config">
            <section className="set-row" data-tab="files">
              <div className="set-head">
                <span className="set-label">{t("settings.imageHost.provider")}</span>
              </div>
              <select
                className="set-select"
                value={settings.imageHost.kind}
                onChange={(e) =>
                  patch({
                    imageHost: normalizeImageHost({
                      ...settings.imageHost,
                      kind: e.target.value,
                    }),
                  })
                }
                aria-label={t("settings.imageHost.provider")}
              >
                <option value="post">{t("settings.imageHost.kind.post")}</option>
                <option value="s3">{t("settings.imageHost.kind.s3")}</option>
                <option value="local">{t("settings.imageHost.kind.local")}</option>
              </select>
            </section>

            <section className="set-row" data-tab="files">
              <div className="set-head">
                <span className="set-label">{t("settings.imageHost.endpoint")}</span>
              </div>
              <input
                className="set-text"
                type="url"
                value={settings.imageHost.endpoint}
                onChange={(e) =>
                  patch({ imageHost: { ...settings.imageHost, endpoint: e.target.value } })
                }
                placeholder="https://img.example.com"
                aria-label={t("settings.imageHost.endpoint")}
              />
            </section>

            <section className="set-row" data-tab="files">
              <div className="set-head">
                <span className="set-label">{t("settings.imageHost.bucket")}</span>
              </div>
              <input
                className="set-text"
                type="text"
                value={settings.imageHost.bucket}
                onChange={(e) =>
                  patch({ imageHost: { ...settings.imageHost, bucket: e.target.value } })
                }
                placeholder={t("settings.imageHost.bucketPlaceholder")}
                aria-label={t("settings.imageHost.bucket")}
              />
            </section>

            <section className="set-row" data-tab="files">
              <div className="set-head">
                <span className="set-label">{t("settings.imageHost.urlTemplate")}</span>
              </div>
              <input
                className="set-text"
                type="text"
                value={settings.imageHost.urlTemplate}
                onChange={(e) =>
                  patch({ imageHost: { ...settings.imageHost, urlTemplate: e.target.value } })
                }
                placeholder="{host}/{bucket}/{name}"
                aria-label={t("settings.imageHost.urlTemplate")}
              />
              <p className="set-hint">{t("settings.imageHost.urlTemplateHint")}</p>
            </section>

            <section className="set-row" data-tab="files">
              <div className="set-head">
                <span className="set-label">{t("settings.imageHost.headers")}</span>
              </div>
              <textarea
                className="set-css"
                value={settings.imageHost.headersJson}
                onChange={(e) =>
                  patch({ imageHost: { ...settings.imageHost, headersJson: e.target.value } })
                }
                placeholder='{"X-Api-Key": "..."}'
                aria-label={t("settings.imageHost.headers")}
                spellCheck={false}
              />
              <p className="set-hint">{t("settings.imageHost.headersHint")}</p>
            </section>

            <p className="set-hint image-host-note">{t("settings.imageHost.note")}</p>
          </div>
        )}

        <section className="set-row" data-tab="export">
          <div className="set-head">
            <span className="set-label">{t("settings.export.paper")}</span>
          </div>
          <select
            className="set-select"
            value={settings.exportPage.paper}
            onChange={(e) =>
              patch({
                exportPage: normalizeExportPage({
                  ...settings.exportPage,
                  paper: e.target.value,
                }),
              })
            }
            aria-label={t("settings.export.paper")}
          >
            {(["a4", "letter", "legal", "a5"] as PaperSize[]).map((size) => (
              <option key={size} value={size}>
                {t(`settings.export.paper.${size}`)}
              </option>
            ))}
          </select>
        </section>

        <section className="set-row" data-tab="export">
          <div className="set-head">
            <span className="set-label">{t("settings.export.margin")}</span>
            <span className="set-value">
              {t("settings.mm", { value: settings.exportPage.marginMm })}
            </span>
          </div>
          <input
            className="set-range"
            type="range"
            min={0}
            max={40}
            step={1}
            value={settings.exportPage.marginMm}
            onChange={(e) =>
              patch({
                exportPage: normalizeExportPage({
                  ...settings.exportPage,
                  marginMm: Number(e.target.value),
                }),
              })
            }
            aria-label={t("settings.export.margin")}
          />
        </section>

        <section className="set-row set-toggle-row">
          <label className="set-toggle">
            <input
              type="checkbox"
              checked={settings.exportPage.darkPrint}
              onChange={(e) =>
                patch({
                  exportPage: normalizeExportPage({
                    ...settings.exportPage,
                    darkPrint: e.target.checked,
                  }),
                })
              }
            />
            <span className="set-label">{t("settings.export.darkPrint")}</span>
          </label>
          <p className="set-hint">{t("settings.export.darkPrintHint")}</p>
        </section>

        <section className="set-row set-toggle-row">
          <label className="set-toggle">
            <input
              type="checkbox"
              checked={settings.exportPage.includeCss}
              onChange={(e) =>
                patch({
                  exportPage: normalizeExportPage({
                    ...settings.exportPage,
                    includeCss: e.target.checked,
                  }),
                })
              }
            />
            <span className="set-label">{t("settings.export.includeCss")}</span>
          </label>
          <p className="set-hint">{t("settings.export.includeCssHint")}</p>
        </section>

        <section className="set-row" data-tab="export">
          <div className="set-head">
            <span className="set-label">{t("settings.export.imageWidth")}</span>
            <span className="set-value">
              {t("settings.px", { value: settings.imageExportWidth })}
            </span>
          </div>
          <input
            className="set-range"
            type="range"
            min={600}
            max={2400}
            step={100}
            value={settings.imageExportWidth}
            onChange={(e) => patch({ imageExportWidth: Number(e.target.value) })}
            aria-label={t("settings.export.imageWidth")}
          />
          <p className="set-hint">{t("settings.export.imageHint")}</p>
        </section>

        <section className="set-row" data-tab="export">
          <div className="set-head">
            <span className="set-label">{t("settings.export.imageScale")}</span>
            <span className="set-value">×{settings.imageExportScale}</span>
          </div>
          <input
            className="set-range"
            type="range"
            min={1}
            max={3}
            step={1}
            value={settings.imageExportScale}
            onChange={(e) => patch({ imageExportScale: Number(e.target.value) })}
            aria-label={t("settings.export.imageScale")}
          />
        </section>

        <section className="set-row" data-tab="export">
          <div className="set-head">
            <span className="set-label">{t("settings.export.imageFormat")}</span>
          </div>
          <select
            className="set-select"
            value={settings.imageExportFormat}
            onChange={(event) =>
              patch({ imageExportFormat: event.target.value as Settings["imageExportFormat"] })
            }
            aria-label={t("settings.export.imageFormat")}
          >
            <option value="png">PNG</option>
            <option value="jpeg">JPEG</option>
          </select>
          <p className="set-hint">{t("settings.export.imageFormatHint")}</p>
        </section>

        {settings.imageExportFormat === "jpeg" && (
          <section className="set-row" data-tab="export">
            <div className="set-head">
              <span className="set-label">{t("settings.export.imageQuality")}</span>
              <span className="set-value">{Math.round(settings.imageExportQuality * 100)}%</span>
            </div>
            <input
              className="set-range"
              type="range"
              min={0.5}
              max={1}
              step={0.01}
              value={settings.imageExportQuality}
              onChange={(e) => patch({ imageExportQuality: Number(e.target.value) })}
              aria-label={t("settings.export.imageQuality")}
            />
            <p className="set-hint">{t("settings.export.imageQualityHint")}</p>
          </section>
        )}

        <section className="set-row" data-tab="export">
          <div className="set-head">
            <span className="set-label">{t("settings.export.header")}</span>
          </div>
          <input
            className="set-text"
            type="text"
            value={settings.exportPage.header}
            onChange={(e) =>
              patch({
                exportPage: normalizeExportPage({
                  ...settings.exportPage,
                  header: e.target.value,
                }),
              })
            }
            placeholder="{title}"
            aria-label={t("settings.export.header")}
          />
        </section>

        <section className="set-row" data-tab="export">
          <div className="set-head">
            <span className="set-label">{t("settings.export.footer")}</span>
          </div>
          <input
            className="set-text"
            type="text"
            value={settings.exportPage.footer}
            onChange={(e) =>
              patch({
                exportPage: normalizeExportPage({
                  ...settings.exportPage,
                  footer: e.target.value,
                }),
              })
            }
            placeholder="{date}"
            aria-label={t("settings.export.footer")}
          />
          <p className="set-hint">{t("settings.export.headerHint")}</p>
        </section>

        <section className="set-row" data-tab="advanced">
          <div className="set-head">
            <span className="set-label">{t("settings.startup")}</span>
          </div>
          <select
            className="set-select"
            value={settings.preferences.startup}
            onChange={(event) =>
              patch({
                preferences: {
                  ...settings.preferences,
                  startup: event.target.value as Settings["preferences"]["startup"],
                },
              })
            }
            aria-label={t("settings.startup")}
          >
            <option value="restore">{t("settings.startup.restore")}</option>
            <option value="blank">{t("settings.startup.blank")}</option>
            <option value="daily">{t("settings.startup.daily")}</option>
          </select>
          <p className="set-hint">{t("settings.startupHint")}</p>
        </section>

        {REBINDABLE_ACTIONS.map((action) => (
          <section className="set-row" data-tab="advanced" key={action}>
            <div className="set-head">
              <span className="set-label">{t(REBINDABLE_LABELS[action])}</span>
            </div>
            <input
              className="set-text"
              type="text"
              value={settings.preferences.keybindings[action] ?? ""}
              placeholder={t("settings.keybindingPlaceholder")}
              onChange={(event) => {
                const normalized = normalizeShortcut(event.target.value);
                const next = { ...settings.preferences.keybindings };
                if (normalized) next[action] = normalized;
                else delete next[action];
                patch({ preferences: { ...settings.preferences, keybindings: next } });
              }}
              aria-label={t(REBINDABLE_LABELS[action])}
            />
          </section>
        ))}
        <p className="set-hint">{t("settings.keybindingsHint")}</p>

        <section className="set-row" data-tab="advanced">
          <div className="set-head">
            <span className="set-label">{t("settings.configFile")}</span>
          </div>
          <div className="set-inline-buttons">
            <button type="button" className="set-button" onClick={downloadConfig}>
              {t("settings.configExport")}
            </button>
            <button
              type="button"
              className="set-button"
              onClick={() => configInputRef.current?.click()}
            >
              {t("settings.configImport")}
            </button>
            <input
              ref={configInputRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(event) => {
                uploadConfig(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </div>
          <p className="set-hint">{t("settings.configHint")}</p>
        </section>

        <section className="set-row" data-tab="advanced">
          <div className="set-head">
            <span className="set-label">{t("settings.language")}</span>
          </div>
          <select
            className="set-select"
            value={locale}
            onChange={(event) => setLocale(event.target.value as typeof locale)}
            aria-label={t("settings.language")}
          >
            {listLocales().map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
          <p className="set-hint">{t("settings.languageHint")}</p>
        </section>

        {/* The panel itself lives outside <App> (it has to survive a crashed app tree); this is
            only the second entry point, next to ⌘⌥D. */}
        <section className="set-row" data-tab="advanced">
          <div className="set-head">
            <span className="set-label">{t("settings.diagnostics")}</span>
          </div>
          <button className="service-btn" onClick={() => requestDiagnostics()}>
            {t("settings.diagnosticsOpen")}
          </button>
          <p className="set-hint">{t("settings.diagnosticsHint")}</p>
        </section>

        <PluginSettings fields={pluginFields} onChange={onPluginSetting} />

        <footer className="export-actions">
          <button
            className="service-btn"
            onClick={() => onChange({ ...DEFAULT_SETTINGS })}
            disabled={isDefaultSettings(settings)}
          >
            {t("settings.reset")}
          </button>
          <button className="service-btn primary" onClick={onClose}>
            {t("settings.done")}
          </button>
        </footer>
      </div>
    </div>
  );
}
