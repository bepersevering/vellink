import { describe, expect, it } from "vitest";
import { builtinThemePacks, parseThemePack, type ThemePack } from "./theme-pack";
import {
  allThemePacks,
  effectivePack,
  loadThemePacks,
  removeThemePack,
  saveThemePacks,
  upsertThemePack,
} from "./theme-pack-store";

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

function pack(name: string): ThemePack {
  const result = parseThemePack(JSON.stringify({ name, vars: { "--bg": "#ffffff" } }));
  if (!result.ok) throw new Error(`bad fixture: ${name}`);
  return result.pack;
}

describe("theme pack storage", () => {
  it("round-trips installed packs", () => {
    const storage = memoryStorage();
    const packs = [pack("墨 Ink"), pack("Ocean")];
    expect(saveThemePacks(packs, storage)).toBe(true);
    const loaded = loadThemePacks(storage);
    expect(loaded.map((item) => item.name)).toEqual(["墨 Ink", "Ocean"]);
    expect(loaded[0].vars.light["--bg"]).toBe("#ffffff");
  });

  it("treats a corrupt payload as nothing installed", () => {
    expect(loadThemePacks(memoryStorage({ "vellink-themes:v1": "{oops" }))).toEqual([]);
    expect(loadThemePacks(memoryStorage({ "vellink-themes:v1": '{"a":1}' }))).toEqual([]);
    expect(loadThemePacks(memoryStorage())).toEqual([]);
  });

  it("skips entries that are no longer valid instead of failing the whole load", () => {
    const storage = memoryStorage({
      "vellink-themes:v1": JSON.stringify([
        { name: "Good", vars: { light: { "--bg": "#fff" } } },
        { name: "" },
        { noName: true },
        { name: "No content" },
      ]),
    });
    expect(loadThemePacks(storage).map((item) => item.name)).toEqual(["Good"]);
  });

  it("keeps only the first of two entries sharing an id", () => {
    const storage = memoryStorage({
      "vellink-themes:v1": JSON.stringify([
        { id: "user:dup", name: "A", vars: { light: { "--bg": "#111" } } },
        { id: "user:dup", name: "B", vars: { light: { "--bg": "#222" } } },
      ]),
    });
    const loaded = loadThemePacks(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].name).toBe("A");
  });

  it("never persists built-in packs", () => {
    const storage = memoryStorage();
    const builtinLike: ThemePack = { ...pack("Copy"), builtin: true };
    saveThemePacks([builtinLike, pack("Mine")], storage);
    const raw = storage.getItem("vellink-themes:v1") ?? "";
    expect(raw).toContain("Mine");
    expect(raw).not.toContain("Copy");
  });
});

describe("installing and removing", () => {
  it("replaces a pack with the same id and moves it to the front", () => {
    const first = pack("Ocean");
    const other = pack("Sand");
    const updated: ThemePack = { ...first, version: "2.0.0" };
    const next = upsertThemePack([other, first], updated);
    expect(next.map((item) => item.name)).toEqual(["Ocean", "Sand"]);
    expect(next[0].version).toBe("2.0.0");
  });

  it("caps the collection so the grid stays usable", () => {
    let packs: ThemePack[] = [];
    for (let i = 0; i < 30; i += 1) packs = upsertThemePack(packs, pack(`P${i}`));
    expect(packs).toHaveLength(24);
    // Newest survives, the oldest is the one that got dropped
    expect(packs[0].name).toBe("P29");
    expect(packs.some((item) => item.name === "P0")).toBe(false);
  });

  it("removes by id and ignores unknown ids", () => {
    const packs = [pack("A"), pack("B")];
    expect(removeThemePack(packs, pack("A").id).map((item) => item.name)).toEqual(["B"]);
    expect(removeThemePack(packs, "user:nope")).toHaveLength(2);
  });
});

describe("resolving the active pack", () => {
  it("lists built-ins before imports", () => {
    const all = allThemePacks([pack("Mine")]);
    expect(all[0].id.startsWith("builtin:")).toBe(true);
    expect(all[all.length - 1].name).toBe("Mine");
  });

  it("places plugin-contributed packs between built-ins and imports", () => {
    const pluginPack: ThemePack = { ...pack("Plugin"), id: "theme-x.paper" };
    const all = allThemePacks([pack("Mine")], [pluginPack]);
    expect(all.map((item) => item.name)).toEqual([
      ...builtinThemePacks().map((item) => item.name),
      "Plugin",
      "Mine",
    ]);
    expect(effectivePack(all, "theme-x.paper")?.name).toBe("Plugin");
  });

  it("falls back to the built-in stylesheet when the stored id is gone", () => {
    const all = allThemePacks([]);
    expect(effectivePack(all, "user:deleted")).toBeNull();
    expect(effectivePack(all, "")).toBeNull();
    expect(effectivePack(all, "builtin:ink")?.name).toContain("Ink");
  });
});
