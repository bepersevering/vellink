import { describe, expect, it } from "vitest";
import {
  EMPTY_TABS,
  closeTab,
  moveTab,
  nextActiveAfterClose,
  openTab,
  parseTabs,
  reconcileTabs,
  rekeyTab,
  serializeTabs,
  togglePin,
  type TabsState,
} from "./tabs";

function tabs(ids: string[], pinned: string[] = []): TabsState {
  return { ids, pinned };
}

describe("openTab", () => {
  it("appends new documents in the order they were opened", () => {
    const state = openTab(openTab(EMPTY_TABS, "a"), "b");
    expect(state.ids).toEqual(["a", "b"]);
  });

  it("does not reorder or duplicate an already-open document", () => {
    const state = tabs(["a", "b"]);
    expect(openTab(state, "a")).toBe(state);
  });

  it("keeps new tabs after the pinned ones", () => {
    const state = openTab(tabs(["a"], ["a"]), "b");
    expect(state.ids).toEqual(["a", "b"]);
  });
});

describe("closeTab", () => {
  it("removes the tab and its pinned flag", () => {
    const state = closeTab(tabs(["a", "b"], ["a"]), "a");
    expect(state).toEqual({ ids: ["b"], pinned: [] });
  });

  it("is a no-op for an unknown id", () => {
    const state = tabs(["a"]);
    expect(closeTab(state, "zzz")).toBe(state);
  });
});

describe("nextActiveAfterClose", () => {
  const state = tabs(["a", "b", "c"]);

  it("prefers the tab to the right", () => {
    expect(nextActiveAfterClose(state, "b", "b")).toBe("c");
  });

  it("falls back to the left when the last tab closes", () => {
    expect(nextActiveAfterClose(state, "c", "c")).toBe("b");
  });

  it("leaves the active tab alone when a background tab closes", () => {
    expect(nextActiveAfterClose(state, "a", "b")).toBe("b");
  });

  it("returns null when nothing is left", () => {
    expect(nextActiveAfterClose(tabs(["a"]), "a", "a")).toBeNull();
  });
});

describe("moveTab", () => {
  it("reorders by index", () => {
    expect(moveTab(tabs(["a", "b", "c"]), 2, 0).ids).toEqual(["c", "a", "b"]);
  });

  it("ignores out-of-range moves", () => {
    const state = tabs(["a", "b"]);
    expect(moveTab(state, 0, 5)).toBe(state);
    expect(moveTab(state, 1, 1)).toBe(state);
  });

  it("keeps pinned tabs in the pinned region even when dragged past it", () => {
    const state = tabs(["p1", "p2", "a", "b"], ["p1", "p2"]);
    // p1 cannot land after the unpinned tabs; it settles at the end of the pinned block
    expect(moveTab(state, 0, 3).ids).toEqual(["p2", "p1", "a", "b"]);
  });
});

describe("togglePin", () => {
  it("promotes a pinned tab to the front", () => {
    expect(togglePin(tabs(["a", "b", "c"]), "c")).toEqual({
      ids: ["c", "a", "b"],
      pinned: ["c"],
    });
  });

  it("unpins without changing the order", () => {
    expect(togglePin(tabs(["a", "b"], ["a"]), "a")).toEqual({ ids: ["a", "b"], pinned: [] });
  });

  it("ignores unknown ids", () => {
    const state = tabs(["a"]);
    expect(togglePin(state, "zzz")).toBe(state);
  });
});

describe("reconcileTabs", () => {
  const exists = (id: string) => ["a", "b", "c"].includes(id);

  it("drops tabs for documents that disappeared", () => {
    expect(reconcileTabs(tabs(["a", "gone", "b"], ["gone"]), exists)).toEqual(tabs(["a", "b"]));
  });

  it("pulls in a document that must stay open", () => {
    expect(reconcileTabs(tabs(["a"]), exists, "c").ids).toEqual(["a", "c"]);
  });

  it("returns the same object when nothing changes", () => {
    const state = tabs(["a", "b"]);
    expect(reconcileTabs(state, exists)).toBe(state);
  });

  it("does not add an id that no longer exists", () => {
    expect(reconcileTabs(tabs(["a"]), exists, "gone").ids).toEqual(["a"]);
  });
});

describe("rekeyTab", () => {
  it("follows a renamed file, keeping its slot and pin", () => {
    const state = tabs(["a", "old", "b"], ["old"]);
    expect(rekeyTab(state, "old", "new")).toEqual({ ids: ["new", "a", "b"], pinned: ["new"] });
  });

  it("ignores ids that are not open", () => {
    const state = tabs(["a"]);
    expect(rekeyTab(state, "other", "new")).toBe(state);
  });
});

describe("persistence", () => {
  it("round-trips ids, pins and the active tab", () => {
    const state = tabs(["a", "b"], ["a"]);
    const parsed = parseTabs(serializeTabs(state, "b"));
    expect(parsed).toEqual({ ids: ["a", "b"], pinned: ["a"], activeId: "b" });
  });

  it("blanks an active id that is not open", () => {
    expect(parseTabs(serializeTabs(tabs(["a"]), "gone")).activeId).toBeNull();
  });

  it("survives malformed or hostile payloads", () => {
    expect(parseTabs(null)).toEqual({ ids: [], pinned: [], activeId: null });
    expect(parseTabs("{not json")).toEqual({ ids: [], pinned: [], activeId: null });
    expect(parseTabs(JSON.stringify({ ids: ["a", "a", 3, ""], pinned: "a" }))).toEqual({
      ids: ["a"],
      pinned: [],
      activeId: null,
    });
  });
});
