/**
 * Version history dialog.
 *
 * Lists saved snapshots for the current document, previews a selected one,
 * and restores it through the editor's single undo stack (so a restore is
 * itself undoable). The dialog holds no business logic: snapshots come from
 * RevisionStore, restoration is delegated to the parent.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Revision } from "../core/revisions";
import { deltaBetween, diffLines, groupByDay, sourceStats } from "../core/revisions";
import { t, useLocale } from "../i18n";
import { Icon } from "./Icon";

interface Props {
  open: boolean;
  docTitle: string;
  revisions: Revision[];
  currentSource: string;
  onClose: () => void;
  onRestore: (revision: Revision) => void;
  onSnapshot: () => void;
}

function timeLabel(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function dayLabel(ts: number): string {
  const date = new Date(ts);
  const today = new Date();
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  if (sameDay(date, today)) return t("revision.today");
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameDay(date, yesterday)) return t("revision.yesterday");
  return date.toLocaleDateString();
}

export function RevisionDialog({
  open,
  docTitle,
  revisions,
  currentSource,
  onClose,
  onRestore,
  onSnapshot,
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const { locale } = useLocale();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [showDiff, setShowDiff] = useState(true);

  useEffect(() => {
    if (!open) return;
    dialogRef.current?.focus();
    setSelectedId(revisions[0]?.id ?? null);
    setConfirming(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, revisions]);

  const selected = useMemo(
    () => revisions.find((r) => r.id === selectedId) ?? null,
    [revisions, selectedId],
  );
  const groups = useMemo(() => groupByDay(revisions, dayLabel), [revisions, locale]);
  const stats = useMemo(() => (selected ? sourceStats(selected.source) : null), [selected]);

  if (!open) return null;

  const delta = selected ? deltaBetween(selected.source, currentSource) : 0;

  return (
    <div className="export-backdrop" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="revision-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("revision.title")}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="export-head">
          <div className="export-heading">
            <strong>{t("revision.title")}</strong>
            <span className="export-sub">{docTitle}.md</span>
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

        <div className="revision-body">
          <div className="revision-list">
            {revisions.length === 0 && <div className="panel-empty">{t("revision.empty")}</div>}
            {groups.map((group) => (
              <div key={group.label} className="revision-group">
                <div className="revision-group-label">{group.label}</div>
                {group.items.map((rev) => {
                  const revStats = sourceStats(rev.source);
                  return (
                    <button
                      key={rev.id}
                      className={`revision-item ${rev.id === selectedId ? "on" : ""}`}
                      onClick={() => {
                        setSelectedId(rev.id);
                        setConfirming(false);
                      }}
                    >
                      <span className="revision-time">{timeLabel(rev.createdAt)}</span>
                      <span className="revision-meta">
                        {rev.manual ? (
                          <span className="revision-badge">
                            {rev.label || t("revision.manual")}
                          </span>
                        ) : null}
                        {t("revision.stats", { chars: revStats.chars, lines: revStats.lines })}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="revision-preview">
            {selected ? (
              <>
                <div className="revision-preview-head">
                  <span>
                    {t("revision.charsDelta", { delta })}
                    {stats
                      ? ` · ${t("revision.snapshotStats", { chars: stats.chars, lines: stats.lines })}`
                      : ""}
                  </span>
                  <button
                    className="revision-diff-toggle"
                    onClick={() => setShowDiff((v) => !v)}
                    aria-pressed={showDiff}
                  >
                    {showDiff ? t("revision.showSource") : t("revision.showDiff")}
                  </button>
                </div>
                {showDiff ? (
                  <div className="revision-source revision-diff">
                    {diffLines(selected.source, currentSource).map((line, i) => (
                      <div key={i} className={`diff-line ${line.kind}`}>
                        <span className="diff-mark">
                          {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : " "}
                        </span>
                        <span>{line.text || " "}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <pre className="revision-source">{selected.source}</pre>
                )}
              </>
            ) : (
              <div className="panel-empty">{t("revision.selectHint")}</div>
            )}
          </div>
        </div>

        <footer className="export-actions">
          <button className="service-btn" onClick={onSnapshot}>
            {t("revision.snapshotNow")}
          </button>
          <button
            className={`service-btn ${confirming ? "danger" : "primary"}`}
            disabled={!selected}
            onClick={() => {
              if (!selected) return;
              if (!confirming) {
                setConfirming(true);
                return;
              }
              onRestore(selected);
              setConfirming(false);
            }}
          >
            {confirming ? t("revision.confirmRestore") : t("revision.restore")}
          </button>
        </footer>
      </div>
    </div>
  );
}
