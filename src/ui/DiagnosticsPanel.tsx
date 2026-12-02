/**
 * Diagnostics panel — the user-visible end of the ring buffer.
 *
 * Mounted as a **sibling of App**, not inside it (`main.tsx`), for the same reason the crash
 * fallbacks exist: if the app tree is what crashed, the thing that explains the crash must still
 * be reachable. It is deliberately not part of the settings dialog for that reason; settings has
 * a button that asks for this panel (`requestDiagnostics`).
 *
 * Two entry points: ⌘⌥D (Ctrl+Alt+D) and the button in settings. Neither is in the menu bar —
 * the panel is a support tool, not a feature, and putting it in the sidebar would invite people to
 * read the log instead of writing.
 *
 * The panel polls once a second while open instead of subscribing to every counter bump:
 * keystroke latency updates on every key, and re-rendering a table 12 times a second to show
 * numbers nobody can read that fast is a cost with no benefit.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { copyText } from "../core/copy-source";
import { globalContributions } from "../core/plugin/contributions";
import { renderExtensionBlocks } from "../core/view/block-renderers";
import {
  CRASH_ANY,
  OPEN_DIAGNOSTICS_EVENT,
  armAndTrigger,
  diagnostics,
  snapshotJson,
  type DiagSnapshot,
} from "../core/diagnostics";
import { t } from "../i18n";

const REFRESH_MS = 1000;

/** Arm a slot, then close the panel so the crash is visible instead of covered by the dialog. */

/**
 * Self-check for A8: register a renderer whose `render` loops forever, run it through the same
 * pipeline as a real code block, and confirm the UI is still responsive afterwards. The renderer
 * is sandboxed in a Worker, so `terminate()` ends the loop and the placeholder falls back to
 * readable source. Everything is recorded in the diagnostics counters this panel displays.
 */
function StallRendererButton() {
  const [result, setResult] = useState("");
  const run = async () => {
    diagnostics.count("diag.selfcheck");
    diagnostics.count("diag.selfcheck.renderer");
    const lang = "fault-loop";
    const dispose = globalContributions.register("faultprobe", "blockRenderers", lang, {
      lang,
      render() {
        while (true) {
          /* intentionally never finishes: the Worker must be terminated */
        }
      },
    });
    const host = document.createElement("div");
    const node = document.createElement("div");
    node.setAttribute("data-extension-block", lang);
    node.setAttribute("data-extension-code", "self-check");
    node.setAttribute("data-extension-state", "pending");
    node.setAttribute("data-extension-state", "pending");
    host.appendChild(node);
    try {
      await renderExtensionBlocks(host);
      const stopped = node.getAttribute("data-extension-state") === "failed";
      diagnostics.count(stopped ? "diag.selfcheck.rendererPass" : "diag.selfcheck.rendererFail");
      setResult(stopped ? t("diag.stallPass") : t("diag.stallFail"));
    } catch {
      diagnostics.count("diag.selfcheck.rendererFail");
      setResult(t("diag.stallFail"));
    } finally {
      dispose();
    }
  };
  return (
    <>
      <button className="diag-btn" onClick={() => void run()}>
        {t("diag.stallRenderer")}
      </button>
      {result && <span className="diag-empty">{result}</span>}
    </>
  );
}

function ArmButton({ slot, label, onArm }: { slot: string; label: string; onArm: () => void }) {
  return (
    <button
      className="diag-btn"
      title={slot}
      onClick={() => {
        diagnostics.count("diag.selfcheck");
        armAndTrigger(slot);
        onArm();
      }}
    >
      {label}
    </button>
  );
}

function formatMs(value: number): string {
  return value >= 100 ? Math.round(value).toString() : value.toFixed(1);
}

function clock(at: number): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

interface PanelProps {
  onClose: () => void;
}

function DiagnosticsPanel({ onClose }: PanelProps) {
  const [snapshot, setSnapshot] = useState<DiagSnapshot>(() => diagnostics.snapshot());
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(() => setSnapshot(diagnostics.snapshot()), []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    // Capture: the editor's own Esc handler must not see this one first.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const counters = useMemo(() => Object.entries(snapshot.counters), [snapshot]);
  const latencies = useMemo(() => Object.entries(snapshot.latencies), [snapshot]);
  const entries = useMemo(() => [...snapshot.entries].reverse(), [snapshot]);

  const uptime = (() => {
    const seconds = Math.round(snapshot.uptimeMs / 1000);
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  })();

  const copyAll = async (): Promise<void> => {
    const ok = await copyText(snapshotJson(diagnostics.snapshot()));
    setCopied(ok);
    if (ok) window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="diag-backdrop" onMouseDown={onClose}>
      <div
        className="diag-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("diag.title")}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="diag-head">
          <div className="diag-heading">
            <strong>{t("diag.title")}</strong>
            <span className="diag-meta">
              {t("diag.meta", { version: snapshot.version, uptime })}
            </span>
          </div>
          <button className="export-close" onClick={onClose} aria-label={t("diag.close")}>
            ✕
          </button>
        </header>

        <div className="diag-body">
          <section className="diag-section">
            <h4>{t("diag.counters")}</h4>
            {counters.length === 0 ? (
              <p className="diag-empty">{t("diag.empty")}</p>
            ) : (
              <div className="diag-grid">
                {counters.map(([name, value]) => (
                  <div className="diag-row" key={name}>
                    <span className="diag-key">{name}</span>
                    <span className="diag-value">{value}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="diag-section">
            <h4>{t("diag.latency")}</h4>
            {latencies.length === 0 ? (
              <p className="diag-empty">{t("diag.empty")}</p>
            ) : (
              <div className="diag-grid">
                {latencies.map(([name, stats]) => (
                  <div className="diag-row" key={name}>
                    <span className="diag-key">{name}</span>
                    <span className="diag-value">
                      p50 {formatMs(stats.p50)} · p95 {formatMs(stats.p95)} · p99{" "}
                      {formatMs(stats.p99)} · max {formatMs(stats.max)} ms · n {stats.count}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="diag-section">
            <h4>{t("diag.events")}</h4>
            {entries.length === 0 ? (
              <p className="diag-empty">{t("diag.empty")}</p>
            ) : (
              <ol className="diag-log">
                {entries.map((entry) => (
                  <li className={`diag-entry lv-${entry.level}`} key={entry.seq}>
                    <span className="diag-time">{clock(entry.at)}</span>
                    <span className="diag-scope">{entry.scope}</span>
                    <span className="diag-msg" title={entry.detail ?? entry.message}>
                      {entry.message}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="diag-section">
            <h4>{t("diag.selfCheck")}</h4>
            <p className="diag-empty">{t("diag.selfCheckHint")}</p>
            <div className="diag-actions">
              <ArmButton slot="editor" label={t("diag.crashEditor")} onArm={onClose} />
              <ArmButton slot={CRASH_ANY} label={t("diag.crashPlugin")} onArm={onClose} />
              <ArmButton slot="root" label={t("diag.crashRoot")} onArm={onClose} />
              <StallRendererButton />
            </div>
          </section>
        </div>

        <footer className="diag-foot">
          <button className="diag-btn" onClick={() => void copyAll()}>
            {copied ? t("diag.copied") : t("diag.copy")}
          </button>
          <button
            className="diag-btn"
            onClick={() => {
              diagnostics.clear();
              refresh();
            }}
          >
            {t("diag.clear")}
          </button>
          <button className="diag-btn primary" onClick={onClose}>
            {t("diag.close")}
          </button>
        </footer>
      </div>
    </div>
  );
}

/**
 * Host: mounts once at the composition root, owns the hotkey and the open state.
 * Renders a sibling of `<App>` so it survives any failure inside the app tree.
 */
export function DiagnosticsHost() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && event.altKey && key === "d") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    const onRequest = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_DIAGNOSTICS_EVENT, onRequest);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_DIAGNOSTICS_EVENT, onRequest);
    };
  }, []);

  if (!open) return null;
  return <DiagnosticsPanel onClose={() => setOpen(false)} />;
}
