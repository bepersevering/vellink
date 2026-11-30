/**
 * Desktop platform detection for the custom title bar (E4).
 *
 * Pure function over a user agent string so the decision can be unit-tested
 * without a real browser. The app already distinguishes mac / other in
 * main.tsx; this module makes the *title bar* decision explicit:
 *   - macOS keeps native traffic lights (no custom controls)
 *   - Windows / Linux draw our own window controls
 *   - browser (non-Tauri) draws nothing
 */

export type WindowChrome = "native" | "custom" | "none";

/** Decide which window controls to draw. */
export function windowChrome(isDesktop: boolean, userAgent: string): WindowChrome {
  if (!isDesktop) return "none";
  return /Mac|iPhone|iPad|iPod/i.test(userAgent) ? "native" : "custom";
}
