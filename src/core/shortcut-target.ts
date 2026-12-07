/**
 * Decide whether a global shortcut should act on a keyboard event.
 *
 * The app-wide handler must not steal keys from text fields: Cmd+Z in a search box should undo
 * typing in that box, not undo the document. Escape is the one exception — dialogs and palettes
 * rely on it to close even while focus sits in their input.
 */

export interface KeyEventTarget {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?(name: string): string | null;
}

const TEXT_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

export function isTextEntry(target: unknown): boolean {
  const el = target as KeyEventTarget | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (TEXT_TAGS.has(tag)) return true;
  if (el.getAttribute?.("contenteditable") === "true") return true;
  return false;
}

/** The writing surface is contenteditable too, but global shortcuts must keep working there. */
export function isEditorSurface(target: unknown): boolean {
  const el = target as KeyEventTarget & { classList?: { contains(name: string): boolean } };
  if (!el) return false;
  if (el.getAttribute?.("data-editor-host") !== null && el.getAttribute?.("data-editor-host"))
    return true;
  if (el.classList?.contains("ProseMirror")) return true;
  // Walk up from a nested node (e.g. a <strong> inside a paragraph) to the editor host.
  const parent = (target as { parentElement?: unknown } | null)?.parentElement;
  return parent ? isEditorSurface(parent) : false;
}

/** True when the given key event should be ignored by the global shortcut dispatcher. */
export function shouldIgnoreGlobalShortcut(
  event: { key: string; target: unknown },
  isEntry: (target: unknown) => boolean = isTextEntry,
): boolean {
  if (event.key === "Escape") return false;
  if (isEditorSurface(event.target)) return false;
  return isEntry(event.target);
}
