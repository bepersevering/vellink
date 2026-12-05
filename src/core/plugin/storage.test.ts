import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { memoryBackend } from "../persist";
import { createPersistentStorage } from "./storage";

// URL.pathname keeps a leading `/E:/` on Windows; fileURLToPath gives a real path.
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

describe("persistent plugin storage", () => {
  it("keeps values across store instances (survives reload)", () => {
    const backend = memoryBackend();
    const first = createPersistentStorage(backend);
    first.set("ai-chat", "config", { baseUrl: "https://api.example.com", model: "m1" });
    first.set("ai-chat", "nested", [1, 2, 3]);

    const reloaded = createPersistentStorage(backend);
    expect(reloaded.get("ai-chat", "config")).toEqual({
      baseUrl: "https://api.example.com",
      model: "m1",
    });
    expect(reloaded.get("ai-chat", "nested")).toEqual([1, 2, 3]);
  });

  it("isolates plugin buckets", () => {
    const backend = memoryBackend();
    const store = createPersistentStorage(backend);
    store.set("ai-chat", "config", { model: "a" });
    store.set("webdav", "config", { model: "b" });
    expect(store.get("ai-chat", "config")).toEqual({ model: "a" });
    expect(store.get("webdav", "config")).toEqual({ model: "b" });
    expect(store.all("ai-chat")).toEqual({ config: { model: "a" } });
  });

  it("supports delete and clear without touching other plugins", () => {
    const backend = memoryBackend();
    const store = createPersistentStorage(backend);
    store.set("ai-chat", "a", 1);
    store.set("ai-chat", "b", 2);
    store.set("webdav", "c", 3);
    store.delete("ai-chat", "a");
    expect(store.get("ai-chat", "a")).toBeUndefined();
    expect(store.get("ai-chat", "b")).toBe(2);
    store.clear("ai-chat");
    expect(store.all("ai-chat")).toEqual({});
    expect(store.get("webdav", "c")).toBe(3);
  });

  it("drops corrupt payloads instead of throwing", () => {
    const backend = memoryBackend();
    backend.set("vellink:plugin-storage:v1", "{not json");
    expect(() => createPersistentStorage(backend).get("ai-chat", "config")).not.toThrow();
    expect(createPersistentStorage(backend).all("ai-chat")).toEqual({});
  });

  it("returns a copy from all() so callers can't mutate the stored bucket", () => {
    const store = createPersistentStorage(memoryBackend());
    store.set("p", "k", { v: 1 });
    const snapshot = store.all("p") as { k: { v: number } };
    snapshot.k.v = 99;
    expect(store.get("p", "k")).toEqual({ v: 1 });
  });

  it("wires persistent storage into the production plugin runtime", () => {
    // loader.ts is the only place the app creates a PluginRuntime; if this injection is
    // dropped, every plugin config silently falls back to memory and "Save" stops working.
    const loader = readFileSync(join(ROOT, "src", "plugins", "loader.ts"), "utf8");
    expect(loader).toMatch(/storage:\s*createPersistentStorage\(\)/);
  });
});
