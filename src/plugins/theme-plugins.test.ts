/**
 * Contract tests for the bundled theme plugins: each manifest must install cleanly, contribute
 * exactly one pack, cover both modes, and produce CSS the host can apply without running plugin
 * code (theme plugins intentionally ship an empty module).
 */
import { describe, expect, it } from "vitest";
import { createRegistry } from "../core/command/registry";
import { EventBus } from "../core/event/bus";
import { validateManifest } from "../core/plugin/manifest";
import { PluginRuntime } from "../core/plugin/runtime";
import { coversMode, themeCssFor, type ThemePack } from "../core/theme-pack";
import contrast from "./theme-contrast/manifest.json";
import mist from "./theme-mist/manifest.json";
import rose from "./theme-rose/manifest.json";
import terminal from "./theme-terminal/manifest.json";

const MANIFESTS = [contrast, terminal, mist, rose];

function setup() {
  const runtime = new PluginRuntime({
    commandRegistry: createRegistry(),
    eventBus: new EventBus(),
  });
  for (const raw of MANIFESTS) runtime.install(validateManifest(raw), {});
  return { runtime };
}

describe("bundled theme plugins", () => {
  it("installs four theme-only plugins and contributes one pack each", () => {
    const { runtime } = setup();
    expect(runtime.list().map((plugin) => plugin.id)).toEqual([
      "theme-contrast",
      "theme-terminal",
      "theme-mist",
      "theme-rose",
    ]);
    const packs = runtime.listContributions<ThemePack>("themes");
    expect(packs.map((entry) => entry.id)).toEqual([
      "theme-contrast.contrast",
      "theme-terminal.terminal",
      "theme-mist.mist",
      "theme-rose.rose",
    ]);
    for (const entry of packs) {
      expect(entry.pluginId).toBe(entry.id.split(".")[0]);
      expect(entry.value.id).toBe(entry.id);
    }
  });

  it("every pack covers light and dark and emits scoped CSS for both", () => {
    const { runtime } = setup();
    for (const entry of runtime.listContributions<ThemePack>("themes")) {
      const pack = entry.value;
      expect(coversMode(pack, "light")).toBe(true);
      expect(coversMode(pack, "dark")).toBe(true);
      for (const mode of ["light", "dark"] as const) {
        const css = themeCssFor(pack, mode);
        expect(css).toContain(`html[data-t="${mode}"]`);
        expect(css).toContain("--bg:");
        expect(css).toContain("--text:");
        expect(css).toContain("--doc-text:");
      }
      expect(pack.css).not.toMatch(/@import|url\(http/);
    }
  });

  it("keeps theme contributions registered across enable toggles", async () => {
    const { runtime } = setup();
    await runtime.setEnabled("theme-rose", false);
    expect(runtime.get("theme-rose")?.enabled).toBe(false);
    // The host filters by plugin.enabled when building the picker, so re-enabling restores the
    // stored selection without a storage migration.
    expect(runtime.contribution("themes", "theme-rose.rose")).toBeDefined();
    await runtime.setEnabled("theme-rose", true);
    expect(runtime.get("theme-rose")?.enabled).toBe(true);
  });
});
