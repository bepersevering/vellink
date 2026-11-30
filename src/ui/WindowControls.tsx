/**
 * Custom window controls for frameless Windows / Linux builds (E4).
 *
 * Rendered only when windowChrome() says "custom" — macOS keeps its native
 * traffic lights, browsers render nothing. Buttons live outside any
 * data-tauri-drag-region so clicks are not swallowed by window dragging.
 *
 * The `@tauri-apps/api/window` module is imported dynamically, matching the
 * existing desktop bridge pattern: web builds must not see a static import.
 */
import { useEffect, useState } from "react";
import { t } from "../i18n";

interface WindowApi {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  onResized(callback: () => void): Promise<() => void>;
}

export function WindowControls() {
  const [api, setApi] = useState<WindowApi | null>(null);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const win = getCurrentWindow();
        const isMax = await win.isMaximized();
        if (disposed) return;
        setApi(win as unknown as WindowApi);
        setMaximized(isMax);
        unlisten = await win.onResized(() => {
          void win.isMaximized().then(setMaximized);
        });
        if (disposed) unlisten?.();
      } catch {
        // No Tauri runtime (browser preview) or permission denied: controls stay inert
      }
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  return (
    <div className="window-controls" role="group" aria-label={t("titlebar.windowControls")}>
      <button
        className="win-ctl"
        title={t("titlebar.minimize")}
        aria-label={t("titlebar.minimize")}
        onClick={() => void api?.minimize()}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2 8h8" />
        </svg>
      </button>
      <button
        className="win-ctl"
        title={maximized ? t("titlebar.restore") : t("titlebar.maximize")}
        aria-label={maximized ? t("titlebar.restore") : t("titlebar.maximize")}
        onClick={() => void api?.toggleMaximize()}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          {maximized ? (
            <path d="M3 4h6v5H3z M2 3h6v1" />
          ) : (
            <rect x="2.5" y="2.5" width="7" height="7" />
          )}
        </svg>
      </button>
      <button
        className="win-ctl close"
        title={t("titlebar.close")}
        aria-label={t("titlebar.close")}
        onClick={() => void api?.close()}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 2.5l7 7 M9.5 2.5l-7 7" />
        </svg>
      </button>
    </div>
  );
}
