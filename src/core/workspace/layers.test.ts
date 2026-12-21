/** A5 验收：每个层都能单独 new 出来、单独测，不需要整座 Workspace。 */

import { describe, expect, it, vi } from "vitest";
import { DocumentCollection } from "./collection";
import { ActiveSession } from "./session";
import { LibrarySearch } from "./search";
import { ExternalSync } from "./sync";
import { createWorkspaceState, type WorkspaceDoc } from "./state";

function doc(id: string, source: string, savedSource = source): WorkspaceDoc {
  return {
    id,
    title: source.match(/^#\s+(.+)$/m)?.[1] ?? id,
    source,
    savedSource,
    createdAt: 1,
    updatedAt: 1,
  };
}

describe("DocumentCollection on its own", () => {
  it("keeps uid stable across rekey and moves active state", () => {
    const state = createWorkspaceState([doc("old.md", "# A\n\nbody")]);
    const collection = new DocumentCollection(state);
    const before = collection.summaries()[0].uid;

    expect(collection.rekey("old.md", "new.md")).toBe(true);
    expect(collection.get("new.md")).toBeDefined();
    expect(collection.summaries()[0].uid).toBe(before);
    expect(state.active).toBe("new.md");
    expect(collection.rekey("new.md", "new.md")).toBe(false);
  });

  it("calls the injected dispose hook before removing, and never removes the last document", () => {
    const state = createWorkspaceState([doc("a", "# A"), doc("b", "# B")]);
    const dispose = vi.fn();
    const collection = new DocumentCollection(state, { disposeStore: dispose });

    expect(collection.remove("a")).toBe(true);
    expect(dispose).toHaveBeenCalledWith("a");
    expect(collection.remove("b")).toBe(false);
  });

  it("imports with unique titles and marks already-saved sources clean", () => {
    const state = createWorkspaceState([doc("x", "# 笔记")]);
    const collection = new DocumentCollection(state);
    const added = collection.importDocs([
      { title: "笔记", source: "# 笔记\n\n一份" },
      { title: "新篇", source: "# 新篇\n\n二份", saved: true },
    ]);

    expect(added.map((item) => item.title)).toEqual(["笔记 2", "新篇"]);
    expect(collection.summaries().find((item) => item.id === added[1].id)?.dirty).toBe(false);
  });
});

describe("ActiveSession on its own", () => {
  it("notifies only on a real change and exposes activeDoc", () => {
    const state = createWorkspaceState([doc("a", "# A"), doc("b", "# B")]);
    const session = new ActiveSession(state);
    const listener = vi.fn();
    state.listeners.add(listener);

    expect(session.activeId).toBe("a");
    expect(session.activeDoc()?.id).toBe("a");
    expect(session.setActive("a")).toBe(false);
    expect(session.setActive("missing")).toBe(false);
    expect(listener).not.toHaveBeenCalled();
    expect(session.setActive("b")).toBe(true);
    expect(session.activeDoc()?.id).toBe("b");
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("LibrarySearch on its own", () => {
  it("returns title hits first and honours both limits", () => {
    const state = createWorkspaceState([
      doc("a.md", "# Vellink\n\nVellink is local-first. Vellink again.\n"),
      doc("b.md", "# 其他\n\nVellink in body.\n"),
    ]);
    const search = new LibrarySearch(state);

    const hits = search.search("vellink", { limit: 3, perDoc: 1 });
    expect(hits[0].inTitle).toBe(true);
    expect(hits.length).toBe(3);
    expect(hits.filter((hit) => hit.id === "a.md").length).toBeLessThanOrEqual(2);
    expect(search.search("  ")).toEqual([]);
  });
});

describe("ExternalSync on its own", () => {
  it("adopts new files, resets clean changed docs and keeps dirty ones", () => {
    const state = createWorkspaceState([
      doc("a.md", "# A\n\nold"),
      doc("dirty.md", "# D\n\nmine", "# D\n\nsaved"),
    ]);
    const collection = new DocumentCollection(state);
    const reset = vi.fn();
    const sync = new ExternalSync(state, collection, { resetStore: reset });

    const result = sync.syncExternal(
      [
        { id: "a.md", source: "# A\n\nnew", updatedAt: 9 },
        { id: "dirty.md", source: "# D\n\ndisk", updatedAt: 9 },
        { id: "new.md", source: "# New\n\nfresh", updatedAt: 9 },
      ],
      ["a.md", "dirty.md", "new.md"],
    );

    expect(result).toEqual({ added: ["new.md"], updated: ["a.md"], removed: [] });
    expect(collection.get("a.md")?.source).toBe("# A\n\nnew");
    expect(collection.get("dirty.md")?.source).toBe("# D\n\nmine");
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("removes clean files that disappeared from disk", () => {
    const state = createWorkspaceState([doc("a.md", "# A"), doc("b.md", "# B")]);
    const collection = new DocumentCollection(state);
    const sync = new ExternalSync(state, collection);

    const result = sync.syncExternal([], ["a.md"]);
    expect(result.removed).toEqual(["b.md"]);
    expect(collection.get("b.md")).toBeUndefined();
  });

  it("keeps a dirty document even when its file disappeared from disk", () => {
    // External deletion must never discard unsaved work: the user still needs to save/export it.
    const state = createWorkspaceState([
      doc("clean.md", "# C"),
      doc("dirty.md", "# D\n\nmine", "# D\n\nsaved"),
    ]);
    const collection = new DocumentCollection(state);
    const sync = new ExternalSync(state, collection);

    const result = sync.syncExternal([], []);
    expect(result.removed).toEqual(["clean.md"]);
    expect(collection.get("dirty.md")?.source).toBe("# D\n\nmine");
  });
});
