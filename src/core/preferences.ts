/**
 * Power-user preferences: custom key bindings, a portable config file and startup behaviour.
 *
 * Everything here is pure so it can be unit-tested without React or storage. The keybinding
 * grammar is deliberately small — `Mod`, `Alt`, `Shift` plus one key — because the existing
 * dispatcher only handles that shape; binding to a nonexistent action is ignored rather than
 * throwing, so an imported config file can never lock the user out of the app.
 */

export type StartupBehavior = "blank" | "restore" | "daily";

/** Actions that may be rebound. Kept in sync with the command table's `action` ids. */
export const REBINDABLE_ACTIONS = [
  "find",
  "find-replace",
  "search-library",
  "palette",
  "settings",
  "source",
  "typewriter",
  "toggle-focus",
  "export",
  "print",
] as const;

export type RebindableAction = (typeof REBINDABLE_ACTIONS)[number];

/**
 * i18n key for each action, taken from the shared command table. Kept here as an explicit
 * map (rather than deriving `cmd.${action}`) because several action ids and label keys differ.
 */
export const REBINDABLE_LABELS: Readonly<Record<RebindableAction, string>> = {
  find: "cmd.find",
  "find-replace": "cmd.findReplace",
  "search-library": "cmd.searchLibrary",
  palette: "cmd.palette",
  settings: "cmd.settings",
  source: "cmd.toggleSource",
  typewriter: "cmd.typewriter",
  "toggle-focus": "cmd.toggleFocusMode",
  export: "cmd.export",
  print: "cmd.print",
};

export type KeyBindings = Partial<Record<RebindableAction, string>>;

export interface Preferences {
  /** Startup document selection. */
  startup: StartupBehavior;
  /** User overrides for the command palette / shortcut dispatcher. */
  keybindings: KeyBindings;
}

export const DEFAULT_PREFERENCES: Preferences = {
  startup: "restore",
  keybindings: {},
};

/** Normalise a shortcut string. Returns null for anything the dispatcher cannot represent. */
export function normalizeShortcut(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const parts = value
    .trim()
    .split("+")
    .map((part) => part.trim().toLowerCase());
  if (parts.length < 1 || parts.length > 3) return null;
  const modifiers = new Set<string>();
  let key = "";
  for (const part of parts) {
    if (part === "mod" || part === "cmd" || part === "ctrl") modifiers.add("Mod");
    else if (part === "alt" || part === "option") modifiers.add("Alt");
    else if (part === "shift") modifiers.add("Shift");
    else if (part.length === 1 || /^(f\d{1,2}|enter|escape|tab|home|end)$/.test(part)) key = part;
    else return null;
  }
  if (!key) return null;
  const order = ["Mod", "Alt", "Shift"].filter((m) => modifiers.has(m));
  return [...order, key === "escape" ? "Esc" : key].join("+");
}

export function normalizePreferences(raw: unknown): Preferences {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const startup: StartupBehavior =
    input.startup === "blank" || input.startup === "daily" || input.startup === "restore"
      ? input.startup
      : DEFAULT_PREFERENCES.startup;
  const bindings: KeyBindings = {};
  const source =
    input.keybindings && typeof input.keybindings === "object" ? input.keybindings : {};
  for (const action of REBINDABLE_ACTIONS) {
    // Early config files used `focus-mode`; accept it as an alias of the command-table id.
    const raw =
      (source as Record<string, unknown>)[action] ??
      (action === "toggle-focus" ? (source as Record<string, unknown>)["focus-mode"] : undefined);
    const key = normalizeShortcut(raw);
    if (key) bindings[action] = key;
  }
  return { startup, keybindings: bindings };
}

/** Serialise a portable config file. Unknown keys are dropped by `normalizePreferences` on load. */
export function exportConfig(preferences: Preferences): string {
  return `${JSON.stringify(normalizePreferences(preferences), null, 2)}\n`;
}

/** Parse a config file. Bad JSON falls back to defaults instead of throwing at the caller. */
export function importConfig(text: string): Preferences {
  try {
    return normalizePreferences(JSON.parse(text));
  } catch {
    return { ...DEFAULT_PREFERENCES, keybindings: {} };
  }
}

/** Render a binding as the compact string the keydown handler compares against. */
export function bindingOf(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): string {
  const modifiers: string[] = [];
  if (event.metaKey || event.ctrlKey) modifiers.push("Mod");
  if (event.altKey) modifiers.push("Alt");
  if (event.shiftKey) modifiers.push("Shift");
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  return [...modifiers, key === "Escape" ? "Esc" : key].join("+");
}

/** Find a rebindable action for a keyboard event, if the user assigned one. */
export function actionForBinding(preferences: Preferences, event: Parameters<typeof bindingOf>[0]) {
  const pressed = bindingOf(event);
  for (const [action, binding] of Object.entries(preferences.keybindings)) {
    if (binding === pressed) return action as RebindableAction;
  }
  return null;
}
