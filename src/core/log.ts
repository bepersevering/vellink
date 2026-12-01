/**
 * Logging seam.
 *
 * Everything that wants to say "something went wrong but we kept going" comes through here, so
 * that `core/diagnostics` can attach a ring buffer and the diagnostics panel can show it without
 * touching thirty call sites. The console remains the primary sink for development; the buffer is
 * a second consumer (`setLogSink`), wired once at startup.
 *
 * Rules that keep this honest:
 * - `warn`/`error` are for recoverable failures the user might need to report;
 * - `info` is for lifecycle events (plugin loaded, update checked);
 * - `debug` only prints in development builds.
 */

type Level = "debug" | "info" | "warn" | "error";

export interface LogRecord {
  level: Level;
  scope: string;
  message: string;
  detail?: unknown;
}

/** Set once at startup by the composition root; keeps library code free of `import.meta.env`. */
let verbose = false;

export function setVerboseLogging(enabled: boolean): void {
  verbose = enabled;
}

/**
 * Second consumer, registered by `core/diagnostics` through the composition root.
 *
 * It receives exactly what the console receives — `debug` is filtered before the sink, so the
 * panel cannot show lines the console hid. One filter, one source of truth.
 */
let sink: ((record: LogRecord) => void) | null = null;

export function setLogSink(next: ((record: LogRecord) => void) | null): void {
  sink = next;
}

function emit(level: Level, scope: string, message: string, detail?: unknown): void {
  if (level === "debug" && !verbose) return;
  if (sink) {
    try {
      sink({ level, scope, message, detail });
    } catch {
      // A broken sink must not break the caller that was only trying to log.
    }
  }
  const label = `[vellink:${scope}]`;
  // The one module allowed to touch console (see scripts/lint.mjs, CONSOLE_ALLOWED)
  const print =
    level === "debug"
      ? console.debug
      : level === "info"
        ? console.info
        : level === "warn"
          ? console.warn
          : console.error;
  if (detail === undefined) print(label, message);
  else print(label, message, detail);
}

export const log = {
  debug: (scope: string, message: string, detail?: unknown) =>
    emit("debug", scope, message, detail),
  info: (scope: string, message: string, detail?: unknown) => emit("info", scope, message, detail),
  warn: (scope: string, message: string, detail?: unknown) => emit("warn", scope, message, detail),
  error: (scope: string, message: string, detail?: unknown) =>
    emit("error", scope, message, detail),
};
