import { describe, expect, it } from "vitest";
import { pluginContextGroups } from "./editor-plugin-menus";

function registry(
  menus: Array<{ pluginId: string; location: string; commands: string[] }>,
  commands: Array<{ command: string; title: string }> = [],
) {
  return {
    list<T>(kind: "menus" | "commands") {
      return (kind === "menus" ? menus : commands).map((value) => ({
        pluginId: (value as { pluginId?: string }).pluginId ?? "demo",
        value: value as T,
      }));
    },
  };
}

describe("plugin context menus", () => {
  it("exposes only editorContext declarations", () => {
    const groups = pluginContextGroups(
      registry([
        { pluginId: "alpha", location: "commandPalette", commands: ["alpha.palette"] },
        { pluginId: "beta", location: "editorContext", commands: ["beta.context"] },
      ]),
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toEqual([{ id: "plugin:beta.context", label: "beta.context" }]);
  });

  it("uses contributed command titles", () => {
    const groups = pluginContextGroups(
      registry(
        [{ pluginId: "alpha", location: "editorContext", commands: ["alpha.clean"] }],
        [{ command: "alpha.clean", title: "Clean formatting" }],
      ),
    );
    expect(groups[0].items[0].label).toBe("Clean formatting");
  });

  it("ignores empty declarations", () => {
    expect(
      pluginContextGroups(
        registry([{ pluginId: "alpha", location: "editorContext", commands: [] }]),
      ),
    ).toEqual([]);
  });
});
