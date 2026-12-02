import { describe, expect, it } from "vitest";
import {
  createStore,
  fromStorage,
  memoryBackend,
  resolveBackend,
  type StorageBackend,
} from "./persist";

/** A Storage stub that throws on every operation — private mode's worst case. */
function hostileStorage(): Storage {
  return {
    getItem() {
      throw new Error("SecurityError");
    },
    setItem() {
      throw new Error("QuotaExceededError");
    },
    removeItem() {
      throw new Error("SecurityError");
    },
    clear() {},
    key() {
      return null;
    },
    length: 0,
  } as Storage;
}

function fakeStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
    clear: () => map.clear(),
    key: (index) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
  } as Storage;
}

const asString = (raw: unknown): string => (typeof raw === "string" ? raw : "");

describe("StorageBackend", () => {
  it("memory backend round-trips without a browser", () => {
    const backend = memoryBackend();
    backend.set("a", "1");
    expect(backend.get("a")).toBe("1");
    backend.remove("a");
    expect(backend.get("a")).toBeNull();
    expect(memoryBackend().get("a")).toBeNull(); // each call starts fresh
  });

  it("wraps an injected Storage and never lets its exceptions escape", () => {
    const backend = fromStorage(hostileStorage());
    expect(backend.get("x")).toBeNull();
    expect(() => backend.set("x", "1")).not.toThrow();
    // A failed write is kept in the shadow map: the session keeps working even though the
    // browser refuses to persist anything.
    expect(backend.get("x")).toBe("1");
    expect(() => backend.remove("x")).not.toThrow();
    expect(backend.get("x")).toBeNull();
  });

  it("resolveBackend accepts both Storage and bare backends", () => {
    const wrapped = resolveBackend(fakeStorage({ a: "1" }));
    expect(wrapped.get("a")).toBe("1");
    const bare: StorageBackend = memoryBackend();
    bare.set("b", "2");
    expect(resolveBackend(bare).get("b")).toBe("2");
  });
});

describe("createStore", () => {
  it("reads legacy plain JSON (version 1) and writes the same format", () => {
    const backend = memoryBackend();
    backend.set("store", JSON.stringify({ count: 7 }));
    const store = createStore({
      key: "store",
      backend,
      fallback: { count: 0 },
      normalize: (raw) => ({ count: (raw as { count?: number })?.count ?? 0 }),
    });
    expect(store.get()).toEqual({ count: 7 });
    store.set({ count: 8 });
    expect(JSON.parse(backend.get("store") ?? "")).toEqual({ count: 8 });
  });

  it("falls back on corrupt payloads and hostile input", () => {
    const backend = memoryBackend();
    backend.set("store", "{not json");
    const store = createStore({
      key: "store",
      backend,
      fallback: 0,
      normalize: (raw) => (typeof raw === "number" ? raw : 0),
    });
    expect(store.get()).toBe(0);
    backend.set("store", JSON.stringify({ v: 9, data: 1 }));
    expect(store.get()).toBe(0); // newer build: don't guess
  });

  it("applies an explicit version chain one step at a time", () => {
    const backend = memoryBackend();
    backend.set("store", JSON.stringify({ v: 1, data: "one" }));
    const steps: number[] = [];
    const store = createStore({
      key: "store",
      version: 3,
      backend,
      fallback: "fallback",
      normalize: asString,
      migrate: (raw, from) => {
        steps.push(from);
        return from === 1 ? `${asString(raw)}-two` : `${asString(raw)}-three`;
      },
    });
    expect(store.get()).toBe("one-two-three");
    expect(steps).toEqual([1, 2]);
    store.set("done");
    expect(JSON.parse(backend.get("store") ?? "")).toEqual({ v: 3, data: "done" });
    expect(store.get()).toBe("done");
  });

  it("drops the payload when a migration step is missing", () => {
    const backend = memoryBackend();
    backend.set("store", JSON.stringify({ v: 1, data: "old" }));
    const store = createStore({
      key: "store",
      version: 2,
      backend,
      fallback: "fallback",
      normalize: asString,
      // no migrate: an unrecognised format is dropped, never half-converted
    });
    expect(store.get()).toBe("fallback");
  });

  it("migrates a legacy key once, then forgets it", () => {
    const backend = memoryBackend();
    backend.set("old-theme", "dark");
    const store = createStore({
      key: "settings",
      backend,
      fallback: "system",
      normalize: asString,
      legacy: {
        key: "old-theme",
        parse: (raw) => (raw === "light" || raw === "dark" ? raw : undefined),
      },
    });
    expect(store.get()).toBe("dark");
    expect(backend.get("settings")).toBe(JSON.stringify("dark"));
    expect(backend.get("old-theme")).toBeNull();
    backend.set("old-theme", "light");
    expect(store.get()).toBe("dark"); // main key now wins
  });

  it("clear() removes only this store's key", () => {
    const backend = memoryBackend();
    backend.set("other", "keep");
    const store = createStore({ key: "mine", backend, fallback: 0, normalize: () => 0 });
    store.set(1);
    store.clear();
    expect(backend.get("mine")).toBeNull();
    expect(backend.get("other")).toBe("keep");
  });

  it("an injected Storage keeps writes visible through the wrapped API", () => {
    const raw = fakeStorage();
    const store = createStore({
      key: "locale",
      backend: raw,
      fallback: "en",
      normalize: asString,
    });
    store.set("ja");
    expect(raw.getItem("locale")).toBe(JSON.stringify("ja"));
  });
});
