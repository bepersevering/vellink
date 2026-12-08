/** G16 library sync: review a plan, choose conflict sides, then apply. */

import { useEffect, useState } from "react";
import { t } from "../i18n";
import { Icon } from "./Icon";
import type { LibraryDoc, LibraryPlan } from "../core/sync/library";
import type { ConflictChoice } from "../core/sync/library";
import { mergeThreeWay } from "../core/sync/merge3";
import { unifiedDiff } from "../core/sync/diff-view";

interface SyncService {
  configured(): boolean;
  planLibrary(docs: readonly LibraryDoc[]): Promise<LibraryPlan>;
  applyPlan(
    plan: LibraryPlan,
    docs: readonly LibraryDoc[],
    choices: Record<string, ConflictChoice>,
    edits?: Record<string, string>,
  ): Promise<LibraryPlan>;
}

interface Props {
  open: boolean;
  service: SyncService | null;
  docs: () => LibraryDoc[];
  onClose: () => void;
  onNotify: (message: string) => void;
  onRefresh: () => void;
}

export function SyncDialog({ open, service, docs, onClose, onNotify, onRefresh }: Props) {
  const [plan, setPlan] = useState<LibraryPlan | null>(null);
  const [choices, setChoices] = useState<Record<string, ConflictChoice>>({});
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setPlan(null);
      setChoices({});
      setEdits({});
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const makePlan = async () => {
    if (!service?.configured()) return;
    setBusy(true);
    try {
      const next = await service.planLibrary(docs());
      setPlan(next);
      const picked: Record<string, ConflictChoice> = {};
      const nextEdits: Record<string, string> = {};
      for (const action of next.actions) {
        if (action.type !== "conflict") continue;
        picked[action.path] = action.conflict?.base ? "merge" : "local";
        if (action.conflict)
          nextEdits[action.path] = mergeThreeWay(
            action.conflict.base ?? "",
            action.conflict.local,
            action.conflict.remote,
            0,
          ).merged;
      }
      setChoices(picked);
      setEdits(nextEdits);
    } catch (error) {
      onNotify(
        t("service.sync.planFailed", {
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!service || !plan) return;
    setBusy(true);
    try {
      const result = await service.applyPlan(plan, docs(), choices, edits);
      const conflicts = result.actions.filter((a) => a.type === "conflict").length;
      onNotify(t("service.sync.applied", { count: result.actions.length, conflicts }));
      onRefresh();
      setPlan(null);
      onClose();
    } catch (error) {
      onNotify(
        t("service.sync.applyFailed", {
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const conflicts = (plan?.actions ?? []).filter((action) => action.type === "conflict");

  return (
    <div className="export-backdrop" onMouseDown={onClose}>
      <div
        className="settings-dialog sync-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("service.sync.title")}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="export-head">
          <div className="export-heading">
            <strong>{t("service.sync.title")}</strong>
            <span className="export-sub">{t("service.sync.sub")}</span>
          </div>
          <button className="export-close" onClick={onClose} aria-label={t("settings.done")}>
            <Icon name="close" />
          </button>
        </header>

        <section className="set-row">
          {!service?.configured() ? (
            <div className="service-empty">{t("service.sync.notConfigured")}</div>
          ) : !plan ? (
            <div className="set-hint">{t("service.sync.planHint")}</div>
          ) : (
            <>
              <div className="sync-counts">
                <span>{t("service.sync.upload", { count: plan.counts.upload })}</span>
                <span>{t("service.sync.download", { count: plan.counts.download })}</span>
                <span>{t("service.sync.merge", { count: plan.counts.merge })}</span>
                <span>{t("service.sync.conflict", { count: plan.counts.conflict })}</span>
                <span>{t("service.sync.unchanged", { count: plan.counts.unchanged })}</span>
              </div>
              {conflicts.map((action) => (
                <div className="sync-conflict" key={action.path}>
                  <div className="sync-conflict-path">{action.path}</div>
                  <div className="set-hint">{action.reason}</div>
                  {action.conflict && (
                    <>
                      <div className="sync-diff-label">{t("service.sync.diffLocal")}</div>
                      <div className="sync-diff">
                        {unifiedDiff(action.conflict.base ?? "", action.conflict.local).map(
                          (line, i) => (
                            <div className={`sync-diff-${line.kind}`} key={i}>
                              {line.text}
                            </div>
                          ),
                        )}
                      </div>
                      <div className="sync-diff-label">{t("service.sync.diffRemote")}</div>
                      <div className="sync-diff">
                        {unifiedDiff(action.conflict.base ?? "", action.conflict.remote).map(
                          (line, i) => (
                            <div className={`sync-diff-${line.kind}`} key={i}>
                              {line.text}
                            </div>
                          ),
                        )}
                      </div>
                      {action.conflict.base !== undefined && (
                        <div className="sync-merge">
                          <div className="sync-diff-label">{t("service.sync.mergedText")}</div>
                          <textarea
                            className="sync-merge-editor"
                            value={edits[action.path] ?? ""}
                            onChange={(event) =>
                              setEdits((prev) => ({ ...prev, [action.path]: event.target.value }))
                            }
                            aria-label={t("service.sync.mergedText")}
                          />
                        </div>
                      )}
                    </>
                  )}
                  <div className="sync-choices">
                    {(["merge", "local", "remote", "keep-both"] as const).map((choice) => (
                      <button
                        key={choice}
                        className={`btn ${choices[action.path] === choice ? "primary" : ""}`}
                        disabled={choice === "merge" && action.conflict?.base === undefined}
                        onClick={() => setChoices((prev) => ({ ...prev, [action.path]: choice }))}
                      >
                        {t(`service.sync.choice.${choice}`)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </>
          )}
        </section>

        <div className="export-actions">
          <button className="btn" onClick={onClose}>
            {t("settings.done")}
          </button>
          {!plan ? (
            <button
              className="btn primary"
              disabled={busy || !service?.configured()}
              onClick={() => void makePlan()}
            >
              {busy ? t("service.sync.planning") : t("service.sync.makePlan")}
            </button>
          ) : (
            <button className="btn primary" disabled={busy} onClick={() => void apply()}>
              {busy ? t("service.sync.applying") : t("service.sync.apply")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
