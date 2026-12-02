/**
 * Contract tests for the three bundled utility plugins: real manifests, real runtime, real store.
 * The point is not the pure helpers (tested next to them) but the wiring: permissions, command
 * names, contribution registration and the single undo stack.
 */
import { describe, expect, it } from "vitest";
import { createRegistry } from "../core/command/registry";
import { EventBus } from "../core/event/bus";
import { parseMarkdown } from "../core/parser/markdown";
import { validateManifest } from "../core/plugin/manifest";
import { PluginRuntime, type PluginModule } from "../core/plugin/runtime";
import { DocumentStore } from "../core/store";
import docHealthManifest from "./doc-health/manifest.json";
import docHealthModule from "./doc-health/index";
import markdownTidyManifest from "./markdown-tidy/manifest.json";
import markdownTidyModule from "./markdown-tidy/index";
import quickInsertManifest from "./quick-insert/manifest.json";
import quickInsertModule from "./quick-insert/index";
import type { DocHealthService } from "./doc-health/index";

const PLUGINS: Array<[unknown, PluginModule]> = [
  [quickInsertManifest, quickInsertModule],
  [markdownTidyManifest, markdownTidyModule],
  [docHealthManifest, docHealthModule],
];

function setup(source = "# Demo\n\nbody\n") {
  const registry = createRegistry();
  const eventBus = new EventBus();
  const notifications: string[] = [];
  const store = new DocumentStore(parseMarkdown({ source }).ir, registry, eventBus);
  const runtime = new PluginRuntime({
    commandRegistry: registry,
    eventBus,
    getStore: () => store,
    notify: (message) => notifications.push(message),
  });
  for (const [manifest, module] of PLUGINS) runtime.install(validateManifest(manifest), module);
  return { runtime, registry, store, notifications };
}

describe("bundled utility plugins", () => {
  it("installs all three plugins and exposes seven commands", () => {
    const { runtime } = setup();
    expect(runtime.list().map((plugin) => plugin.id)).toEqual([
      "quick-insert",
      "markdown-tidy",
      "doc-health",
    ]);
    expect(
      runtime.list().flatMap((plugin) => plugin.commands.map((command) => command.command)),
    ).toEqual([
      "quick-insert.today",
      "quick-insert.datetime",
      "quick-insert.tasks",
      "quick-insert.table",
      "quick-insert.code",
      "markdown-tidy.clean",
      "doc-health.check",
    ]);
    expect(runtime.get("doc-health")?.enabled).toBe(true);
  });

  it("inserts templates through the shared undo stack", async () => {
    const { runtime, registry, store, notifications } = setup();
    const before = store.getDocument().source;
    expect((await runtime.runCommand("quick-insert.tasks")).ok).toBe(true);
    expect(store.getDocument().source).toContain("- [ ] 待办 1");
    expect(notifications.at(-1)).toContain("已插入");
    await registry.run("doc.undo");
    expect(store.getDocument().source).toBe(before);
  });

  it("cleans the document in one step and refuses a no-op", async () => {
    const { runtime, registry, store } = setup("# T   \n\nx   \n\n\n");
    expect((await runtime.runCommand("markdown-tidy.clean")).ok).toBe(true);
    expect(store.getDocument().source).toBe("# T\n\nx\n");
    // A second run is a real no-op (the command returns false, not a fake success).
    expect((await runtime.runCommand("markdown-tidy.clean")).ok).toBe(false);
    await registry.run("doc.undo");
    expect(store.getDocument().source).toBe("# T   \n\nx   \n\n\n");
  });

  it("registers a read-only analyzer provider and reports health without writing", async () => {
    const { runtime, store, notifications } = setup("# One\n## Two\n- [ ] open\n");
    await runtime.activateStartup();
    const service = runtime.contribution("providers", "doc-health.analyzer")?.value as
      DocHealthService | undefined;
    expect(service?.id).toBe("doc-health.analyzer");
    expect(service?.current().headings).toBe(2);
    const before = store.getDocument().source;
    expect((await runtime.runCommand("doc-health.check")).ok).toBe(true);
    expect(notifications.at(-1)).toContain("待办 1/0");
    expect(store.getDocument().source).toBe(before);
  });
});
