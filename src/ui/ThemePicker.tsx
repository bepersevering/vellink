/**
 * Theme pack picker: the grid of cards, import, export, delete.
 *
 * The card preview is built from the pack's own variables rather than from a screenshot, so a
 * theme looks exactly like what it will do and stays correct if a colour is edited later.
 *
 * Import and export live here because both are pure file I/O on a string; the parent only needs
 * to own the pack list and the selected id.
 */

import { useRef } from "react";
import {
  coversMode,
  parseThemePack,
  serializeThemePack,
  type ResolvedTheme,
  type ThemePack,
} from "../core/theme-pack";
import { saveExportFile } from "../core/export/save";
import { t } from "../i18n";
import { Icon } from "./Icon";

interface Props {
  /** Every pack the user can pick: built-ins first, then imports. */
  packs: readonly ThemePack[];
  /** Empty string means the built-in stylesheet. */
  selectedId: string;
  /** The mode in effect right now, used for the previews and the coverage hint. */
  theme: ResolvedTheme;
  onSelect: (id: string) => void;
  onImport: (pack: ThemePack) => void;
  onRemove: (id: string) => void;
  onNotify: (message: string) => void;
}

export function ThemePicker({
  packs,
  selectedId,
  theme,
  onSelect,
  onImport,
  onRemove,
  onNotify,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const selected = packs.find((pack) => pack.id === selectedId) ?? null;
  const active = packs.find((pack) => pack.id === selectedId && coversMode(pack, theme)) ?? null;

  const openFile = () => fileRef.current?.click();

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    const result = parseThemePack(await file.text());
    if (!result.ok) {
      // One generic message: the user picked the file, they know which one failed
      onNotify(t("theme.importFailed"));
      return;
    }
    onImport(result.pack);
    onNotify(t("theme.imported", { name: result.pack.name }));
  };

  const exportPack = async () => {
    if (!selected) return;
    await saveExportFile({
      fileName: `${selected.name}.vellink-theme.json`,
      contents: serializeThemePack(selected),
      mime: "application/json",
      extension: "json",
    });
  };

  /** Accent/text/bg chips: the three colours that make a pack recognisable at a glance. */
  const swatch = (pack: ThemePack | null) => {
    const vars = pack ? pack.vars[theme] : {};
    return {
      background: vars["--bg"] ?? "var(--bg)",
      borderColor: vars["--border-strong"] ?? "var(--border-strong)",
      "--sw-text": vars["--text"] ?? "var(--text)",
      "--sw-sub": vars["--text-sub"] ?? "var(--text-sub)",
      "--sw-accent": vars["--accent"] ?? "var(--accent)",
      "--sw-soft": vars["--bg-sub"] ?? "var(--bg-sub)",
    } as React.CSSProperties;
  };

  const cards: { id: string; pack: ThemePack | null }[] = [
    { id: "", pack: null },
    ...packs.map((pack) => ({ id: pack.id, pack })),
  ];

  return (
    <div className="theme-pick">
      <div className="theme-grid" role="radiogroup" aria-label={t("settings.themePack")}>
        {cards.map(({ id, pack }) => {
          const isSelected = selectedId === id;
          const covered = !pack || coversMode(pack, theme);
          return (
            <button
              key={id || "default"}
              role="radio"
              aria-checked={isSelected}
              className={`theme-card ${isSelected ? "on" : ""} ${covered ? "" : "partial"}`}
              onClick={() => onSelect(id)}
              title={pack?.description || undefined}
            >
              <span className="theme-swatch" style={swatch(pack)}>
                <span className="theme-swatch-line" />
                <span className="theme-swatch-line short" />
                <span className="theme-swatch-accent" />
              </span>
              <span className="theme-meta">
                <span className="theme-name">
                  {pack ? pack.name : t("theme.default")}
                  {isSelected && <Icon name="check" />}
                </span>
                <span className="theme-by">
                  {pack
                    ? pack.builtin
                      ? t("theme.builtinTag")
                      : pack.author || pack.version
                    : t("theme.defaultHint")}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="theme-actions">
        <button className="service-btn" onClick={openFile}>
          <Icon name="up" />
          {t("theme.import")}
        </button>
        {selected && !selected.builtin && (
          <>
            <button className="service-btn" onClick={() => void exportPack()}>
              <Icon name="dwn" />
              {t("theme.export")}
            </button>
            <button
              className="service-btn theme-del"
              onClick={() => {
                onRemove(selected.id);
                onNotify(t("theme.removed"));
              }}
            >
              <Icon name="trash" />
              {t("theme.remove")}
            </button>
          </>
        )}
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="theme-file"
          onChange={(event) => {
            void handleFile(event.target.files?.[0]);
            // Reset so picking the same file twice still fires a change event
            event.target.value = "";
          }}
        />
      </div>

      {selected && !active && <p className="set-hint">{t("theme.modeMismatch")}</p>}
    </div>
  );
}
