import { describe, expect, it } from "vitest";
import {
  addCustomTemplate,
  builtinTemplates,
  loadCustomTemplates,
  MAX_CUSTOM_TEMPLATES,
  normalizeCustomTemplates,
  saveCustomTemplates,
  type CustomTemplate,
} from "./templates";

/** Minimal in-memory Storage stub. */
function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => map.delete(k),
    setItem: (k, v) => void map.set(k, v),
  };
}

describe("builtinTemplates", () => {
  it("returns the shipped set with non-empty bodies", () => {
    const list = builtinTemplates();
    expect(list.length).toBeGreaterThanOrEqual(5);
    for (const tpl of list) {
      expect(tpl.name).toBeTruthy();
      expect(tpl.source.startsWith("# ")).toBe(true);
      expect(tpl.custom).toBeUndefined();
    }
  });
  it("ids are stable builtin: prefixed", () => {
    for (const tpl of builtinTemplates()) expect(tpl.id.startsWith("builtin:")).toBe(true);
  });
});

describe("normalizeCustomTemplates", () => {
  it("drops garbage and truncates", () => {
    const out = normalizeCustomTemplates([
      null,
      { name: "  ", source: "x" },
      { name: "ok", source: "# body" },
      { name: "n".repeat(200), source: "s".repeat(60_000), createdAt: "junk" },
    ]);
    expect(out.length).toBe(2);
    expect(out[0].name).toBe("ok");
    expect(out[1].name.length).toBe(80);
    expect(out[1].source.length).toBe(50_000);
    expect(typeof out[1].createdAt).toBe("number");
  });
  it("caps the list at MAX_CUSTOM_TEMPLATES and keeps custom- ids", () => {
    const many: CustomTemplate[] = Array.from({ length: MAX_CUSTOM_TEMPLATES + 10 }, (_, i) => ({
      id: `custom-${i}`,
      name: `t${i}`,
      source: "# s",
      createdAt: i,
    }));
    const out = normalizeCustomTemplates(many);
    expect(out.length).toBe(MAX_CUSTOM_TEMPLATES);
    expect(out.every((tpl) => tpl.id.startsWith("custom-"))).toBe(true);
  });
});

describe("custom template persistence", () => {
  it("round-trips through a Storage", () => {
    const store = fakeStorage();
    expect(loadCustomTemplates(store)).toEqual([]);
    saveCustomTemplates(
      [{ id: "custom-a", name: "Weekly", source: "# Weekly", createdAt: 1 }],
      store,
    );
    expect(loadCustomTemplates(store)).toEqual([
      { id: "custom-a", name: "Weekly", source: "# Weekly", createdAt: 1 },
    ]);
    store.setItem("vellink:custom-templates:v1", "{broken");
    expect(loadCustomTemplates(store)).toEqual([]);
  });
});

describe("addCustomTemplate", () => {
  it("appends a valid entry with a generated id", () => {
    const next = addCustomTemplate([], "  My template  ", "# Hello");
    expect(next.length).toBe(1);
    expect(next[0].name).toBe("My template");
    expect(next[0].source).toBe("# Hello");
    expect(next[0].id.startsWith("custom-")).toBe(true);
  });
  it("falls back to the untitled name and caps growth", () => {
    let list: CustomTemplate[] = [];
    for (let i = 0; i < MAX_CUSTOM_TEMPLATES + 3; i += 1)
      list = addCustomTemplate(list, `t${i}`, "# x", i);
    expect(list.length).toBe(MAX_CUSTOM_TEMPLATES);
    expect(list[0].name).toBe(`t${3}`); // oldest dropped
  });
});
