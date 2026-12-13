/**
 * Conflict resolution — the pure data and decisions behind the external-edit panel.
 *
 * A save is refused when the file on disk changed since we last read it. The UI needs a stable
 * view of *both* versions plus three choices; all of that is decided here so the dialog stays a
 * dumb renderer and the rules are testable without React.
 */

/** What the user chose to do about an external edit. */
export type ConflictResolution = "use-disk" | "overwrite" | "keep-both";

/** Everything the resolution panel needs, captured once when the conflict was detected. */
export interface ConflictView {
  /** Document id (absolute path in file mode). */
  id: string;
  title: string;
  /** The user's in-memory draft (what would have been written). */
  localSource: string;
  /** The conflicting text found on disk at detection time. */
  diskSource: string;
  /** Hidden side copy where the user's draft was preserved. */
  copyPath: string;
}

/** Shape of the error payload we care about; `name` identifies it without importing the class. */
interface ConflictErrorPayload {
  name: string;
  diskSource: unknown;
  copyPath: unknown;
}

/**
 * Extract structured conflict data from an autosave error.
 *
 * The UI deliberately does not import `ExternalConflictError` — it checks the discriminant and
 * validates the two payload fields, so a renamed/restructured error can never feed garbage into
 * the panel.
 */
export function asConflict(error: unknown): { diskSource: string; copyPath: string } | null {
  if (!(error instanceof Error)) return null;
  const payload = error as unknown as ConflictErrorPayload;
  if (payload.name !== "ExternalConflictError") return null;
  if (typeof payload.diskSource !== "string" || typeof payload.copyPath !== "string") return null;
  return { diskSource: payload.diskSource, copyPath: payload.copyPath };
}

/** Title for the "keep both" copy; `suffix` is localized by the caller. */
export function keepBothTitle(title: string, suffix: string): string {
  const base = title.trim() || "Untitled";
  return `${base} ${suffix}`;
}
