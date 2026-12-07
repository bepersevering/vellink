/**
 * Flush pending work when the page is about to disappear.
 *
 * The autosave debounce (700ms by default) means the last keystrokes can be lost if the window
 * closes or the tab is backgrounded and discarded immediately. Tauri closes a WebView through
 * `pagehide`, and browsers fire `visibilitychange` before discarding a hidden tab, so both are
 * used. The callback returns a promise; page lifecycle events cannot await it, but starting the
 * write synchronously is enough for localStorage and gives the file backend a chance to land.
 */

export interface FlushHooks {
  /** Flush autosave and title renames. */
  flush: () => void | Promise<void>;
  /** Test/custom event target; defaults to `window` when available. */
  target?: {
    addEventListener(type: string, listener: () => void): void;
    removeEventListener(type: string, listener: () => void): void;
  };
  /** Test/custom document visibility source. */
  hidden?: () => boolean;
}

/** Register lifecycle listeners; returns a disposer that also flushes once on teardown. */
export function registerLifecycleFlush(hooks: FlushHooks): () => void {
  const target = hooks.target ?? (typeof window !== "undefined" ? window : undefined);
  if (!target) return () => undefined;

  const flush = () => void hooks.flush();
  const onVisibility = () => {
    if (hooks.hidden?.() ?? (typeof document !== "undefined" && document.hidden)) flush();
  };

  const wantVisibility = hooks.hidden !== undefined || typeof document !== "undefined";
  target.addEventListener("pagehide", flush);
  if (wantVisibility) target.addEventListener("visibilitychange", onVisibility);

  return () => {
    target.removeEventListener("pagehide", flush);
    if (wantVisibility) target.removeEventListener("visibilitychange", onVisibility);
    flush();
  };
}
