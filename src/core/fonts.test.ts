import { describe, expect, it } from "vitest";
import {
  DEFAULT_FONT_FAMILY,
  FONT_PRESETS,
  fontStack,
  normalizeFontFamily,
  MONO_STACK,
} from "./fonts";
import { DEFAULT_SETTINGS, normalizeSettings } from "./settings";

describe("system font stacks", () => {
  it("ships four presets with distinct, non-empty stacks", () => {
    expect(FONT_PRESETS).toHaveLength(4);
    const stacks = FONT_PRESETS.map((preset) => preset.stack);
    expect(new Set(stacks).size).toBe(4);
    for (const stack of stacks) expect(stack.length).toBeGreaterThan(20);
  });

  it("covers all three desktop platforms in the default stack", () => {
    const system = fontStack("system");
    expect(system).toContain("-apple-system"); // macOS
    expect(system).toContain("Segoe UI"); // Windows western
    expect(system).toContain("Microsoft YaHei"); // Windows Chinese (replaces SimSun)
    expect(system).toContain("PingFang SC"); // macOS Chinese
    expect(system).toContain("Noto Sans CJK SC"); // Linux
    expect(system).toContain("system-ui");
  });

  it("keeps code monospaced independently of the body preset", () => {
    expect(MONO_STACK).toContain("ui-monospace");
    expect(MONO_STACK).toContain("Consolas");
    // "sans-serif" is fine; a bare serif fallback would bring back SimSun on Windows.
    expect(/(^|,\s*)serif/.test(MONO_STACK)).toBe(false);
    expect(/(^|,\s*)serif/.test(fontStack("system"))).toBe(false);
  });

  it("falls back to the system stack for unknown or corrupted values", () => {
    expect(normalizeFontFamily("serif")).toBe("serif");
    expect(normalizeFontFamily("SIM-SUN")).toBe(DEFAULT_FONT_FAMILY);
    expect(normalizeFontFamily(null)).toBe("system");
    expect(normalizeFontFamily({})).toBe("system");
    expect(fontStack("nope" as "system")).toBe(fontStack("system"));
  });

  it("survives a settings round-trip and respects the default", () => {
    expect(DEFAULT_SETTINGS.fontFamily).toBe("system");
    expect(normalizeSettings({ fontFamily: "mono" }).fontFamily).toBe("mono");
    expect(normalizeSettings({ fontFamily: 42 }).fontFamily).toBe("system");
  });
});
