import { describe, expect, it } from "vitest";
import {
  actionForBinding,
  bindingOf,
  DEFAULT_PREFERENCES,
  exportConfig,
  importConfig,
  normalizePreferences,
  normalizeShortcut,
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
