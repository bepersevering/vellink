/** ZIP plugin installation with an explicit permission gate. No plugin code runs until confirm. */

import { useRef, useState } from "react";
import { Icon } from "./Icon";
import { t } from "../i18n";
import { permissionLabels } from "../core/plugin/installed";
import type { PluginPackage } from "../core/plugin/package";
import { inspectPluginPackage } from "../core/plugin/package";

interface Props {
  open: boolean;
  installedIds: readonly string[];
  onClose: () => void;
  onInstall: (pkg: PluginPackage) => Promise<void>;
  onNotify: (message: string) => void;
}

type Stage = "pick" | "review" | "busy";

export function PluginInstallDialog({ open, installedIds, onClose, onInstall, onNotify }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<Stage>("pick");
  const [pkg, setPkg] = useState<PluginPackage | null>(null);
  const [error, setError] = useState("");

  if (!open) return null;

  const reset = () => {
    setStage("pick");
    setPkg(null);
    setError("");
    if (fileRef.current) fileRef.current.value = "";
  };

  const close = () => {
    reset();
    onClose();
  };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    try {
      const parsed = await inspectPluginPackage(new Uint8Array(await file.arrayBuffer()));
      setPkg(parsed);
      setStage("review");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  const confirm = async () => {
    if (!pkg) return;
    setStage("busy");
    setError("");
    try {
      await onInstall(pkg);
      close();
      onNotify(t("toast.pluginInstalled", { name: pkg.manifest.name }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setStage("review");
    }
  };

  const labels = pkg ? permissionLabels(pkg.manifest.permissions ?? []) : [];
  const duplicate = pkg ? installedIds.includes(pkg.manifest.id) : false;

  return (
    <div className="export-backdrop" onMouseDown={close}>
      <div
        className="settings-dialog plugin-install-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("plugins.installTitle")}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="export-head">
          <div className="export-heading">
            <strong>{t("plugins.installTitle")}</strong>
            <span className="export-sub">{t("plugins.installHintLong")}</span>
          </div>
          <button className="export-close" onClick={close} aria-label={t("settings.done")}>
            <Icon name="close" />
          </button>
        </header>

        <section className="set-row">
          <input
            ref={fileRef}
            type="file"
            accept=".zip,application/zip"
            aria-label={t("plugins.chooseZip")}
            onChange={(event) => void pick(event.target.files?.[0])}
          />
          {stage === "review" && pkg && (
            <div className="plugin-review">
              <div className="plugin-review-name">
                {pkg.manifest.name} <small>v{pkg.manifest.version}</small>
              </div>
              <div className="plugin-review-id">{pkg.manifest.id}</div>
              {pkg.manifest.description && <p className="set-hint">{pkg.manifest.description}</p>}
              <div className="link-section-head">{t("plugins.permissions")}</div>
              {labels.length === 0 ? (
                <div className="panel-empty">{t("plugins.noPermissions")}</div>
              ) : (
                labels.map((label) => (
                  <div className="plugin-permission" key={label}>
                    <Icon name="plug" /> {label}
                  </div>
                ))
              )}
              <div className="set-hint">{t("plugins.permissionWarning")}</div>
              {duplicate && <div className="plugin-error">{t("plugins.willReplace")}</div>}
            </div>
          )}
          {error && <div className="plugin-error">{error}</div>}
        </section>

        <div className="export-actions">
          <button className="btn" onClick={close}>
            {t("settings.done")}
          </button>
          <button
            className="btn primary"
            disabled={stage !== "review" || !pkg}
            onClick={() => void confirm()}
          >
            {stage === "busy" ? t("plugins.installing") : t("plugins.confirmInstall")}
          </button>
        </div>
      </div>
    </div>
  );
}
