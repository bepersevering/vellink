import { describe, expect, it } from "vitest";
import { createRevisionStore } from "./revision-store";

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

describe("RevisionStore", () => {
  it("starts empty", () => {
    expect(createRevisionStore(memoryStorage()).list()).toEqual([]);
  });

  it("records a first snapshot and skips duplicates", () => {
    const store = createRevisionStore(memoryStorage());
    store.record("a.md", "# Hello");
    expect(store.list()).toHaveLength(1);
    store.record("a.md", "# Hello");
    expect(store.list()).toHaveLength(1);
  });

  it("records meaningful changes, newest first per doc", () => {
    const store = createRevisionStore(memoryStorage());
    store.record("a.md", "a".repeat(20));
    store.record("a.md", "b".repeat(20));
    const list = store.list();
    expect(list).toHaveLength(2);
    expect(list[0].source).toBe("b".repeat(20));
  });

  it("always records manual snapshots", () => {
    const store = createRevisionStore(memoryStorage());
    store.record("a.md", "short");
    store.record("a.md", "short!", true, "before edit");
    const list = store.list();
    expect(list).toHaveLength(2);
    expect(list[0].label).toBe("before edit");
  });

  it("removes only the target document", () => {
    const store = createRevisionStore(memoryStorage());
    store.record("a.md", "a".repeat(20));
    store.record("b.md", "b".repeat(20));
    store.removeDoc("a.md");
    expect(store.list().map((r) => r.docId)).toEqual(["b.md"]);
  });

  it("follows document id changes on rename", () => {
    const store = createRevisionStore(memoryStorage());
    store.record("old.md", "a".repeat(20));
    store.rekey("old.md", "new.md");
    expect(store.list()[0].docId).toBe("new.md");
  });

  it("clears everything", () => {
    const store = createRevisionStore(memoryStorage());
    store.record("a.md", "content");
    store.clear();
    expect(store.list()).toEqual([]);
  });

  it("survives reload from the same storage", () => {
    const storage = memoryStorage();
    createRevisionStore(storage).record("a.md", "persisted");
    expect(createRevisionStore(storage).list()[0].source).toBe("persisted");
  });

  it("drops corrupt entries without breaking valid ones", () => {
    const storage = memoryStorage();
    storage.setItem(
      "vellink:revisions:v1",
      JSON.stringify([
        { id: "bad" },
        { id: "ok", docId: "a.md", source: "good", createdAt: 1, manual: false },
      ]),
    );
    expect(createRevisionStore(storage).list()).toHaveLength(1);
  });

  it("works without storage (private mode fallback)", () => {
    const store = createRevisionStore(null);
    store.record("a.md", "in memory");
    expect(store.list()[0].source).toBe("in memory");
  });
});
