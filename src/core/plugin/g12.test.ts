/** G12 contracts: settings schema, host-rendered views, and clean uninstall. */
import { describe, expect, it } from "vitest";
import { createRegistry } from "../command/registry";
import { EventBus } from "../event/bus";
import { parseMarkdown } from "../parser/markdown";
import { DocumentStore } from "../store";
import { validateManifest, type PluginManifest } from "./manifest";
import { createMemoryStorage, PluginRuntime, type PluginModule } from "./runtime";

function setup() {
  const registry = createRegistry();
  const eventBus = new EventBus();
  const store = new DocumentStore(
    parseMarkdown({ source: "# Hello\n\nworld" }).ir,
    registry,
    eventBus,
  );
  const changes: string[] = [];
  eventBus.on("plugin:settings-changed", (event) => changes.push(event.id));
  const runtime = new PluginRuntime({
    commandRegistry: registry,
    eventBus,
    getStore: () => store,
    storage: createMemoryStorage(),
  });
  return { runtime, registry, changes };
}

const declared: PluginManifest = validateManifest({
  id: "panel-demo",
  name: "Panel Demo",
  version: "1.0.0",
  entry: "index.js",
  permissions: ["storage"],
  activationEvents: ["onStartup"],
  contributes: {
    views: [{ id: "panel-demo.stats", title: "Stats", location: "rightDrawer" }],
    settings: [
      {
        key: "panel-demo.density",
        title: "Density",
        type: "select",
        default: "cozy",
        options: [
          { value: "cozy", label: "Cozy" },
          { value: "dense", label: "Dense" },
        ],
      },
      { key: "panel-demo.on", title: "Enabled", type: "boolean", default: true },
      { key: "panel-demo.limit", title: "Limit", type: "number", default: 12 },
    ],
  },
});

const mod: PluginModule = {
  views: {
    stats: (ctx) => ({
      title: "Stats",
      lines: [`limit=${String(ctx.storage.get("setting:panel-demo.limit"))}`, "line 2"],
    }),
  },
};

describe("G12 settings and views", () => {
  it("manifest validates all setting field types", () => {
    expect(declared.contributes?.settings).toHaveLength(3);
    expect(() =>
      validateManifest({
        id: "bad",
        name: "Bad",
        version: "1.0.0",
        entry: "index.js",
        contributes: { settings: [{ key: "bad.x", title: "X", type: "select" }] },
      }),
    ).toThrow(/options/);
    expect(() =>
      validateManifest({
        id: "bad",
        name: "Bad",
        version: "1.0.0",
        entry: "index.js",
        contributes: { settings: [{ key: "other.x", title: "X", type: "boolean" }] },
      }),
    ).toThrow(/plugin namespace/);
  });

  it("fields expose defaults, coerce stored JSON and reject invalid values", async () => {
    const { runtime, changes } = setup();
    runtime.install(declared, mod);
    expect(runtime.list()[0].settings).toBe(3);
    expect(runtime.listSettingFields().map((f) => f.value)).toEqual(["cozy", true, 12]);
    expect(runtime.setSetting("panel-demo", "panel-demo.density", "dense")).toBe(true);
    expect(runtime.setSetting("panel-demo", "panel-demo.on", "not-a-boolean")).toBe(true);
    expect(runtime.setSetting("panel-demo", "other.key", 1)).toBe(false);
    const fields = runtime.listSettingFields();
    expect(fields.map((f) => f.value)).toEqual(["dense", true, 12]);
    expect(changes).toEqual(["panel-demo", "panel-demo"]);
    await runtime.activate("panel-demo");
  });

  it("renders a view as plain text and cleans up all contributions on uninstall", async () => {
    const { runtime } = setup();
    runtime.install(declared, mod);
    expect(runtime.listViews()).toEqual([
      {
        id: "panel-demo.stats",
        pluginId: "panel-demo",
        title: "Stats",
        location: "rightDrawer",
        renderable: true,
      },
    ]);
    // Force a bad stored number through the public setter: coercion restores the default.
    runtime.setSetting("panel-demo", "panel-demo.limit", "NaN");
    await expect(runtime.renderView("panel-demo.stats")).resolves.toMatchObject({
      title: "Stats",
      lines: ["limit=12", "line 2"],
    });
    await runtime.uninstall("panel-demo");
    expect(runtime.listViews()).toEqual([]);
    expect(runtime.listSettingFields()).toEqual([]);
    expect(runtime.listContributions("settings")).toEqual([]);
  });
});
