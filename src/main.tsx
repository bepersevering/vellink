import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { isDesktop } from "./core/desktop/bridge";
import { windowChrome } from "./core/desktop/platform";
import { attachLogSink, installGlobalCapture } from "./core/diagnostics";
import { storage } from "./core/persist";
import { setLocalePersistence } from "./i18n";
import { setVerboseLogging } from "./core/log";
import { DiagnosticsHost } from "./ui/DiagnosticsPanel";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { FaultProbe } from "./ui/FaultProbe";
// KaTeX's htmlAndMathml output relies on its CSS to hide the MathML layer (for screen readers only);
// without it, the HTML layer and the MathML annotation stack up and render the formula twice.
import "katex/dist/katex.min.css";
import "./styles.css";

/**
 * On desktop the window controls are provided by the OS, so the app shouldn't draw a second set.
 *
 * Set the flag before the first frame so CSS can hide our own three dots in one pass;
 * adding it inside a component would flash one frame with "two sets of buttons".
 *
 * Two cases: mac / other. macOS uses an overlay title bar, with the native buttons sitting
 * over the left of the app title bar, so reserve the same amount of space; on Windows / Linux
 * the buttons are on the right, so leave no space on the left.
 */
const chrome = windowChrome(isDesktop(), navigator.userAgent);
if (isDesktop()) {
  document.body.dataset.desktop = chrome === "native" ? "mac" : "other";
  document.body.dataset.chrome = chrome;
}

/**
 * Diagnostics are wired before the first render, not inside a component:
 *
 * - `installGlobalCapture` must be listening before React mounts, or a failure in the very first
 *   render never reaches the buffer.
 * - `attachLogSink` makes the log seam a second consumer of the ring buffer, so the panel shows
 *   the same lines the console does without any call site knowing they exist.
 *
 * `<DiagnosticsHost>` sits *outside* the root boundary on purpose: when the app tree is what
 * crashed, the surface that explains the crash has to be the one thing that still opens.
 */
installGlobalCapture(window);
attachLogSink();
setLocalePersistence({
  get: () => storage.get("vellink-locale"),
  set: (value) => storage.set("vellink-locale", value),
});
setVerboseLogging(import.meta.env.DEV);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary name="root" variant="screen">
      <FaultProbe slot="root" />
      <App />
    </ErrorBoundary>
    <DiagnosticsHost />
  </React.StrictMode>,
);
