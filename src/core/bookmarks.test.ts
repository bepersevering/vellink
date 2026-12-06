import { describe, expect, it } from "vitest";
import {
  addBookmark,
  bookmarkId,
  createBookmarksStore,
  hasBookmark,
  makeBookmark,
  normalizeBookmarks,
  removeBookmark,
  toggleBookmark,
} from "./bookmarks";
import { memoryBackend } from "./persist";

describe("bookmark ids and normalization", () => {
  it("is stable for the same kind/target/offset", () => {
    expect(bookmarkId("heading", "note.md", 12)).toBe(bookmarkId("heading", "note.md", 12));
    expect(bookmarkId("doc", "note.md")).not.toBe(bookmarkId("heading", "note.md"));
  });

  it("drops malformed entries and duplicates", () => {
    const raw = [
      { id: "a", kind: "doc", target: "one.md", label: "One" },
      { id: "a", kind: "doc", target: "one.md" },
      { id: "bad", kind: "nope", target: "x" },
      { kind: "doc", target: "no-id" },
      null,
    ];
    expect(normalizeBookmarks(raw).map((b) => b.id)).toEqual(["a"]);
  });

  it("defaults an empty label to the target", () => {
    expect(normalizeBookmarks([{ id: "x", kind: "search", target: "keyword" }])[0].label).toBe(
      "keyword",
    );
  });
});

describe("bookmark state transitions", () => {
  const doc = makeBookmark("doc", "a.md", "Alpha", 0, 1000);
  const heading = makeBookmark("heading", "a.md", "Setup", 42, 1000);

  it("adds newest first and replaces an existing id", () => {
    const state = addBookmark(addBookmark([], doc), heading);
    expect(state.map((b) => b.id)).toEqual([heading.id, doc.id]);
    const updated = addBookmark(state, { ...doc, label: "Renamed" });
    expect(updated).toHaveLength(2);
    expect(updated[0].label).toBe("Renamed");
  });

  it("toggles by kind/target/offset and removes by id", () => {
    const withDoc = toggleBookmark([], doc);
    expect(hasBookmark(withDoc, "doc", "a.md", 0)).toBe(true);
    expect(toggleBookmark(withDoc, doc)).toEqual([]);
    expect(removeBookmark([doc, heading], doc.id)).toEqual([heading]);
  });

  it("keeps a document and its heading as separate bookmarks", () => {
    const state = addBookmark([doc], heading);
    expect(state).toHaveLength(2);
  });
});

describe("bookmarks store", () => {
  it("persists and reloads through the storage port", () => {
    const backend = memoryBackend();
    const store = createBookmarksStore(backend);
    const bookmark = makeBookmark("search", "keyword", "open items search", 0, 123);
    store.set([bookmark]);
    expect(createBookmarksStore(backend).get()).toEqual([bookmark]);
  });

  it("survives hostile payloads with the empty fallback", () => {
    const backend = memoryBackend();
    backend.set("vellink:bookmarks:v1", "not json");
    expect(createBookmarksStore(backend).get()).toEqual([]);
  });
});
