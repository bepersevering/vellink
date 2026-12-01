/**
 * Logging seam.
 *
 * Everything that wants to say "something went wrong but we kept going" comes through here, so
 * that A2 can attach a ring buffer and a diagnostics panel without touching thirty call sites.
 * Until then it forwards to the console with a stable prefix, which is what the four scattered
 * `console.warn` calls already did — just without the seam.
 *
 * Rules that keep this honest:
 * - `warn`/`error` are for recoverable failures the user might need to report;
 * - `info` is for lifecycle events (plugin loaded, update checked);
 * - `debug` only prints in development builds.
 */

type Level = "debug" | "info" | "warn" | "error";

/** Set once at startup by the composition root; keeps library code free of `import.meta.env`. */
let verbose = false;

export function setVerboseLogging(enabled: boolean): void {
  verbose = enabled;
}

function emit(level: Level, scope: string, message: string, detail?: unknown): void {
  if (level === "debug" && !verbose) return;
  const label = `[vellink:${scope}]`;
  // The one module allowed to touch console (see scripts/lint.mjs, CONSOLE_ALLOWED)
  const sink =
    level === "debug"
      ? console.debug
      : level === "info"
        ? console.info
        : level === "warn"
          ? console.warn
          : console.error;
  if (detail === undefined) sink(label, message);
  else sink(label, message, detail);
}

export const log = {
  debug: (scope: string, message: string, detail?: unknown) =>
    emit("debug", scope, message, detail),
  info: (scope: string, message: string, detail?: unknown) => emit("info", scope, message, detail),
  warn: (scope: string, message: string, detail?: unknown) => emit("warn", scope, message, detail),
  error: (scope: string, message: string, detail?: unknown) =>
    emit("error", scope, message, detail),
};
