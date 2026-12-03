import { describe, expect, it } from "vitest";
import { createTableWidthStore, MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH } from "./table-width-store";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
  } as Storage;
}

describe("table width store", () => {
  it("round-trips widths per document with table order", () => {
    const store = createTableWidthStore(memoryStorage());
    store.set("/docs/a.md", [
      [180, 96, 240],
      [120, 120],
    ]);
    store.set("/docs/b.md", [[300, 300]]);
    expect(store.get("/docs/a.md")).toEqual([
      [180, 96, 240],
      [120, 120],
    ]);
    expect(store.get("/docs/b.md")).toEqual([[300, 300]]);
    expect(store.get("/docs/missing.md")).toEqual([]);
  });

  it("persists through the backend, not just the instance", () => {
    const storage = memoryStorage();
    createTableWidthStore(storage).set("d1", [[200, 300]]);
    expect(createTableWidthStore(storage).get("d1")).toEqual([[200, 300]]);
  });

  it("clamps widths and drops malformed data", () => {
    const store = createTableWidthStore(memoryStorage());
    store.set("d1", [[1, 9999, -5, Number.NaN]]);
    expect(store.get("d1")).toEqual([[MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH]]);
  });

  it("survives corrupt storage without throwing", () => {
    const storage = memoryStorage();
    storage.setItem("vellink:table-widths:v1", "{not json");
    expect(createTableWidthStore(storage).get("d1")).toEqual([]);
  });

  it("follows document id changes and deletion", () => {
    const store = createTableWidthStore(memoryStorage());
    store.set("/docs/old.md", [[100, 200]]);
    store.rekey("/docs/old.md", "/docs/new.md");
    expect(store.get("/docs/old.md")).toEqual([]);
    expect(store.get("/docs/new.md")).toEqual([[100, 200]]);
    store.removeDoc("/docs/new.md");
    expect(store.get("/docs/new.md")).toEqual([]);
  });

  it("setting empty widths clears the document entry", () => {
    const store = createTableWidthStore(memoryStorage());
    store.set("d1", [[100, 200]]);
    store.set("d1", []);
    expect(store.get("d1")).toEqual([]);
  });
});
