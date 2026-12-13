/**
 * Advisory-lock refusal panel.
 *
 * Shown when another window already holds the active document. The document is rendered read-only
 * by the caller, so this dialog only needs to explain who owns it and offer four explicit paths.
 */
import { useEffect } from "react";
import { t } from "../i18n";
import type { LockView } from "../core/file-lock";
import { Icon } from "./Icon";

interface Props {
  view: LockView | null;
  title: string;
  onReadonly: () => void;
  onEditCopy: () => void;
  onRetry: () => void;
  onClose: () => void;
}

export function LockDialog({ view, title, onReadonly, onEditCopy, onRetry, onClose }: Props) {
  useEffect(() => {
    if (!view) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, onClose]);

  if (!view || view.state !== "held") return null;
  const owner = view.info?.owner ?? "unknown";
  const host = view.info?.host ?? "unknown";

  return (
    <div className="export-backdrop" onMouseDown={onClose}>
      <div
        className="export-dialog lock-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={t("lock.title")}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="export-head">
          <div className="export-heading">
            <strong>{t("lock.title")}</strong>
            <span className="export-sub">{title}</span>
          </div>
          <button
            className="export-close"
            onClick={onClose}
            aria-label={t("lock.readonly")}
            title={t("lock.readonly")}
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="conflict-body">
          <p className="conflict-lead">{t("lock.body", { owner, host })}</p>
        </div>

        <footer className="conflict-foot">
          <button className="service-btn" onClick={onReadonly}>
            {t("lock.readonly")}
          </button>
          <button className="service-btn" onClick={onEditCopy}>
            {t("lock.editCopy")}
          </button>
          <span className="prop-spacer" />
          <button className="service-btn" onClick={onClose}>
            {t("lock.close")}
          </button>
          <button className="service-btn primary" onClick={onRetry}>
            {t("lock.retry")}
          </button>
        </footer>
      </div>
    </div>
  );
}
