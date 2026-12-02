/**
 * "New from template" dialog.
 *
 * Lists built-in + custom templates with a live source preview, and lets the user save
 * the current document as a reusable template. Picking one hands the DocTemplate back to
 * the App, which owns document creation.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../i18n";
import { builtinTemplates, type CustomTemplate, type DocTemplate } from "../core/templates";
import { resolvedTemplate } from "./app/usePeriodic";
import { Icon } from "./Icon";

/** Shown verbatim in the dialog: the registry in core/periodic.ts resolves these. */
function labels(): Record<string, string> {
  const out: Record<string, string> = {};
  for (let day = 0; day < 7; day += 1) out[`weekday.${day}`] = t(`weekday.${day}`);
  return out;
}

const TEMPLATE_VARIABLES =
  "{{date}} {{time}} {{datetime}} {{year}} {{month}} {{monthName}} {{day}} {{weekday}} {{week}} {{quarter}} {{yesterday}} {{tomorrow}} {{title}}";

interface Props {
  open: boolean;
  /** Saved custom templates, owned by the App (persisted there). */
  custom: CustomTemplate[];
  /** Current document source, for "save as template". */
  currentSource: string;
  onPick: (tpl: DocTemplate) => void;
  onSaveCustom: (name: string, source: string) => void;
  onDeleteCustom: (id: string) => void;
  onClose: () => void;
}

export function TemplateDialog({
  open,
  custom,
  currentSource,
  onPick,
  onSaveCustom,
  onDeleteCustom,
  onClose,
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState("");

  const templates: DocTemplate[] = useMemo(
    () => [
      ...custom.map((entry) => ({
        id: entry.id,
        name: entry.name,
        source: entry.source,
        custom: true,
      })),
      ...builtinTemplates(),
    ],
    [custom],
  );
  const selected = templates.find((tpl) => tpl.id === selectedId) ?? null;

  // Reset transient state whenever the dialog opens.
  useEffect(() => {
    if (open) {
      setSelectedId(null);
      setName("");
    }
  }, [open]);

  // Escape closes; clicking the backdrop closes (same pattern as ExportDialog).
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const previewLines = selected ? selected.source.split("\n").slice(0, 14) : [];

  return (
    <div className="export-backdrop" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="export-dialog template-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("tpl.dialogTitle")}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="export-head">
          <div className="export-heading">
            <strong>{t("tpl.dialogTitle")}</strong>
            <span className="export-sub">{t("tpl.saveCurrentHint")}</span>
          </div>
          <button
            className="export-close"
            onClick={onClose}
            aria-label={t("export.cancel")}
            title={t("export.cancel")}
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="template-save">
          <input
            className="set-text"
            type="text"
            value={name}
            placeholder={t("tpl.namePlaceholder")}
            aria-label={t("tpl.namePlaceholder")}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && name.trim() && currentSource) {
                onSaveCustom(name, currentSource);
                setName("");
              }
            }}
          />
          <button
            className="service-btn primary template-save-btn"
            disabled={!currentSource || !name.trim()}
            onClick={() => {
              onSaveCustom(name, currentSource);
              setName("");
            }}
            title={t("tpl.saveCurrentHint")}
          >
            {t("tpl.saveCurrent")}
          </button>
        </div>

        <div className="template-body">
          <ul className="template-list" role="listbox" aria-label={t("tpl.dialogTitle")}>
            {templates.map((tpl) => (
              <li key={tpl.id}>
                <button
                  role="option"
                  aria-selected={selectedId === tpl.id}
                  className={`template-item ${selectedId === tpl.id ? "on" : ""}`}
                  onClick={() => setSelectedId(tpl.id)}
                >
                  <span className="template-name">{tpl.name}</span>
                  {tpl.custom && (
                    <span
                      className="template-del"
                      role="button"
                      tabIndex={0}
                      aria-label={t("tpl.delete")}
                      title={t("tpl.delete")}
                      onClick={(event) => {
                        event.stopPropagation();
                        onDeleteCustom(tpl.id);
                        if (selectedId === tpl.id) setSelectedId(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.stopPropagation();
                          onDeleteCustom(tpl.id);
                          if (selectedId === tpl.id) setSelectedId(null);
                        }
                      }}
                    >
                      ×
                    </span>
                  )}
                </button>
              </li>
            ))}
            {custom.length === 0 && (
              <li className="panel-empty template-empty">{t("tpl.customEmpty")}</li>
            )}
          </ul>
          <div className="template-preview">
            <div className="template-vars">
              <strong>{t("tpl.variables")}</strong>
              <code>{TEMPLATE_VARIABLES}</code>
              <small>{t("tpl.variablesHint")}</small>
            </div>
            {selected ? (
              <>
                <pre className="template-source">
                  {resolvedTemplate(previewLines.join("\n"), selected.name, labels()).slice(
                    0,
                    2000,
                  )}
                </pre>
                <button
                  className="service-btn primary template-use"
                  onClick={() => onPick(selected)}
                >
                  {t("tpl.use")}
                </button>
              </>
            ) : (
              <div className="panel-empty" style={{ padding: "24px 16px" }}>
                {templates.length > 0 ? "" : t("tpl.customEmpty")}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
