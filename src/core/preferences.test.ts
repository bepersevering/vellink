import { describe, expect, it } from "vitest";
import {
  actionForBinding,
  bindingOf,
  DEFAULT_PREFERENCES,
  exportConfig,
  importConfig,
  normalizePreferences,
  normalizeShortcut,
  REBINDABLE_ACTIONS,
  REBINDABLE_LABELS,
} from "./preferences";

describe("key binding grammar", () => {
  it("normalises modifiers and aliases", () => {
    expect(normalizeShortcut("cmd+shift+f")).toBe("Mod+Shift+f");
    expect(normalizeShortcut("Ctrl + Alt + K")).toBe("Mod+Alt+k");
    expect(normalizeShortcut("Escape")).toBe("Esc");
  });

  it("rejects malformed shortcuts", () => {
    expect(normalizeShortcut("")).toBeNull();
    expect(normalizeShortcut("Mod+Alt+Shift+K+X")).toBeNull();
    expect(normalizeShortcut("Mod+unknown")).toBeNull();
    expect(normalizeShortcut(42)).toBeNull();
  });

  it("matches an event to its bound action", () => {
    const prefs = normalizePreferences({ keybindings: { find: "Mod+Shift+f" } });
    expect(
      actionForBinding(prefs, {
        key: "F",
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        shiftKey: true,
      }),
    ).toBe("find");
    expect(
      actionForBinding(prefs, {
        key: "f",
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBeNull();
  });

  it("renders bindings consistently", () => {
    expect(
      bindingOf({ key: "Escape", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }),
    ).toBe("Esc");
  });
});

describe("preferences normalisation", () => {
  it("keeps valid startup values and drops invalid ones", () => {
    expect(normalizePreferences({ startup: "daily" }).startup).toBe("daily");
    expect(normalizePreferences({ startup: "nonsense" }).startup).toBe("restore");
  });

  it("ignores bindings for unknown actions", () => {
    const prefs = normalizePreferences({ keybindings: { "not-an-action": "Mod+x" } });
    expect(prefs.keybindings).toEqual({});
  });
});

describe("all rebindable actions", () => {
  it("exposes exactly ten actions with a label for each", () => {
    expect(REBINDABLE_ACTIONS).toHaveLength(10);
    for (const action of REBINDABLE_ACTIONS) {
      expect(REBINDABLE_LABELS[action]).toMatch(/^cmd\./);
    }
  });

  it("normalises a binding for every action", () => {
    const bindings = Object.fromEntries(
      REBINDABLE_ACTIONS.map((action) => [action, `mod+${action[0]}`]),
    );
    const prefs = normalizePreferences({ keybindings: bindings });
    for (const action of REBINDABLE_ACTIONS) {
      expect(prefs.keybindings[action]).toBe(`Mod+${action[0]}`);
    }
  });

  it("accepts the legacy focus-mode alias", () => {
    const prefs = normalizePreferences({ keybindings: { "focus-mode": "Mod+f" } });
    expect(prefs.keybindings["toggle-focus"]).toBe("Mod+f");
  });

  it("round-trips ten bindings through the config file", () => {
    const bindings = Object.fromEntries(
      REBINDABLE_ACTIONS.map((action, i) => [action, `alt+f${i + 1}`]),
    );
    const prefs = normalizePreferences({ keybindings: bindings });
    expect(importConfig(exportConfig(prefs))).toEqual(prefs);
  });
});

describe("config file round-trip", () => {
  it("exports and imports preferences", () => {
    const prefs = normalizePreferences({ startup: "blank", keybindings: { find: "ctrl+f" } });
    const text = exportConfig(prefs);
    expect(JSON.parse(text)).toEqual(prefs);
    expect(importConfig(text)).toEqual(prefs);
  });

  it("falls back to defaults for a corrupt file", () => {
    expect(importConfig("not json")).toEqual(DEFAULT_PREFERENCES);
  });
});
