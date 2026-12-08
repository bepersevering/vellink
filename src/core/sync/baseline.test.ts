import { describe, expect, it } from "vitest";
import { hashContent } from "./engine";
import { createBaselineStore, normalizeBaselines, type BaselineMap } from "./baseline";
import type { Store } from "../persist";

function memoryStore(initial: BaselineMap = {}): Store<BaselineMap> {
  let value = initial;
  return {
    get: () => value,
    set: (next) => {
      value = next;
    },
    clear: () => {
      value = {};
    },
  };
}

describe("sync baselines", () => {
  it("normalises malformed persisted data", () => {
    expect(normalizeBaselines(null)).toEqual({});
    expect(normalizeBaselines([])).toEqual({});
    expect(
      normalizeBaselines({
        "/ok.md": { path: "/ok.md", content: "hello", etag: "e1" },
        "/bad.md": { content: 42 },
        "/hashless.md": { path: "/hashless.md", content: "x" },
      }),
    ).toEqual({
      "/ok.md": { path: "/ok.md", content: "hello", etag: "e1", hash: hashContent("hello") },
      "/hashless.md": {
        path: "/hashless.md",
        content: "x",
        hash: hashContent("x"),
      },
    });
  });

  it("rejects traversal paths during normalisation", () => {
    expect(normalizeBaselines({ "/../evil.md": { content: "x" } })).toEqual({});
  });

  it("records a baseline with content and etag", () => {
    const store = createBaselineStore(memoryStore());
    store.record("/note.md", "body", "etag-1");
    expect(store.get("/note.md")).toEqual({
      path: "/note.md",
      content: "body",
      hash: hashContent("body"),
      etag: "etag-1",
    });
  });

  it("overwrites an older baseline on the next successful sync", () => {
    const store = createBaselineStore(memoryStore());
    store.record("/note.md", "v1", "e1");
    store.record("/note.md", "v2", "e2");
    expect(store.get("/note.md")?.content).toBe("v2");
    expect(store.get("/note.md")?.etag).toBe("e2");
  });

  it("forgets and clears", () => {
    const store = createBaselineStore(memoryStore());
    store.record("/a.md", "a");
    store.record("/b.md", "b");
    store.forget("/a.md");
    expect(store.get("/a.md")).toBeUndefined();
    expect(store.all()["/b.md"]?.content).toBe("b");
    store.clear();
    expect(store.all()).toEqual({});
  });

  it("does not mutate callers through all()", () => {
    const store = createBaselineStore(memoryStore());
    store.record("/a.md", "a");
    const snapshot = store.all();
    delete snapshot["/a.md"];
    expect(store.get("/a.md")?.content).toBe("a");
  });

  it("handles malformed paths without throwing", () => {
    const store = createBaselineStore(memoryStore());
    expect(store.get("https://evil/x")).toBeUndefined();
    expect(() => store.forget("https://evil/x")).not.toThrow();
  });
});
