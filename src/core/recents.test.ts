import { describe, expect, it } from "vitest";
import {
  createRecentsStore,
  normalizeRecents,
  pruneRecents,
  RECENTS_LIMIT,
  touchRecent,
} from "./recents";
import { memoryBackend } from "./persist";

describe("recents", () => {
  it("moves a touched document to the front and deduplicates", () => {
    const first = touchRecent([], "a", "Alpha", 1);
    const second = touchRecent(first, "b", "Beta", 2);
    const third = touchRecent(second, "a", "Alpha renamed", 3);
    expect(third.map((r) => r.id)).toEqual(["a", "b"]);
    expect(third[0].title).toBe("Alpha renamed");
    expect(third[0].at).toBe(3);
  });

  it("caps at RECENTS_LIMIT", () => {
    let state: import("./recents").RecentsState = [];
    for (let i = 0; i < RECENTS_LIMIT + 5; i += 1) {
      state = touchRecent(state, `doc-${i}`, `Doc ${i}`, i);
    }
    expect(state).toHaveLength(RECENTS_LIMIT);
    expect(state[0].id).toBe(`doc-${RECENTS_LIMIT + 4}`);
  });

  it("ignores an empty id", () => {
    expect(touchRecent([], "", "None", 1)).toEqual([]);
  });

  it("normalizes hostile payloads and caps the result", () => {
    const raw: unknown[] = Array.from({ length: RECENTS_LIMIT + 3 }, (_, i) => ({
      id: `d${i}`,
      title: `D${i}`,
      at: i,
    }));
    raw.push({ id: "d0", title: "dup", at: 999 });
    raw.push({ id: 42, title: "bad", at: 0 });
    const normalized = normalizeRecents(raw);
    expect(normalized).toHaveLength(RECENTS_LIMIT);
    expect(normalized[0].id).toBe("d0");
  });

  it("drops ids that no longer exist", () => {
    const state = touchRecent(touchRecent([], "a", "A", 1), "b", "B", 2);
    expect(pruneRecents(state, new Set(["b"])).map((r) => r.id)).toEqual(["b"]);
  });

  it("persists through the storage port", () => {
    const backend = memoryBackend();
    const store = createRecentsStore(backend);
    store.set([{ id: "x", title: "X", at: 5 }]);
    expect(createRecentsStore(backend).get()).toEqual([{ id: "x", title: "X", at: 5 }]);
  });
});
