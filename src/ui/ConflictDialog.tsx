/**
 * External-edit conflict resolver.
 *
 * Shown when a save was refused because the file changed on disk outside the editor. Both versions
 * are captured in `view` (no racy re-read), and the user picks one of three explicit outcomes.
 * Nothing is written until a button is clicked — closing the dialog keeps the draft and the side
 * copy exactly as they were.
 */
import { useEffect } from "react";
import { t } from "../i18n";
import type { ConflictResolution, ConflictView } from "../core/conflict-resolution";
import { Icon } from "./Icon";

interface Props {
  view: ConflictView | null;
  onResolve: (view: ConflictView, choice: ConflictResolution) => void;
  onClose: () => void;
}

/** Line count for the preview; long documents are truncated so the dialog stays readable. */
const PREVIEW_LINES = 14;

function preview(source: string): string {
  const lines = source.split("\n");
  const body = lines.slice(0, PREVIEW_LINES).join("\n");
  return lines.length > PREVIEW_LINES ? `${body}\n…` : body;
}

export function ConflictDialog({ view, onResolve, onClose }: Props) {
  useEffect(() => {
    if (!view) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, onClose]);

  if (!view) return null;

  return (
    <div className="export-backdrop" onMouseDown={onClose}>
      <div
        className="export-dialog conflict-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={t("conflict.title")}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="export-head">
          <div className="export-heading">
            <strong>{t("conflict.title")}</strong>
            <span className="export-sub">{t("conflict.subtitle", { title: view.title })}</span>
          </div>
          <button
            className="export-close"
            onClick={onClose}
            aria-label={t("conflict.cancel")}
            title={t("conflict.cancel")}
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="conflict-body">
          <p className="conflict-lead">{t("conflict.lead")}</p>
          <div className="conflict-columns">
            <section className="conflict-col">
              <h4>{t("conflict.mine")}</h4>
              <pre className="conflict-preview">{preview(view.localSource)}</pre>
            </section>
            <section className="conflict-col">
              <h4>{t("conflict.disk")}</h4>
              <pre className="conflict-preview">{preview(view.diskSource)}</pre>
            </section>
          </div>
          <p className="conflict-copy-hint">{t("conflict.copyHint")}</p>
        </div>

        <footer className="conflict-foot">
          <button
            className="service-btn"
            onClick={() => onResolve(view, "use-disk")}
            title={t("conflict.useDiskHint")}
          >
            {t("conflict.useDisk")}
          </button>
          <button
            className="service-btn"
            onClick={() => onResolve(view, "keep-both")}
            title={t("conflict.keepBothHint")}
          >
            {t("conflict.keepBoth")}
          </button>
          <span className="prop-spacer" />
          <button className="service-btn" onClick={onClose}>
            {t("conflict.cancel")}
          </button>
          <button
            className="service-btn primary"
            onClick={() => onResolve(view, "overwrite")}
            title={t("conflict.overwriteHint")}
          >
            {t("conflict.overwrite")}
          </button>
        </footer>
      </div>
    </div>
  );
}
