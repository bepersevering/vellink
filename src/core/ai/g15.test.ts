/** G15 core contracts: prompt templates, map/reduce summary and library retrieval. */
import { describe, expect, it } from "vitest";
import { parseMarkdown } from "../parser/markdown";
import { chunkDocument, type DocChunk } from "./chunk";
import { LibraryIndex } from "./library-index";
import { MemoryVectorStore } from "./vector";
import { BUILTIN_PROMPTS, normalizePrompts, renderPrompt, upsertPrompt } from "./prompts";
import { planSummary, reduceInput, summaryPreview } from "./summarize";

const chunk = (id: string, text: string, headings: string[] = []): DocChunk => ({
  id,
  text,
  headings,
  start: 0,
  end: text.length,
});

describe("custom prompts", () => {
  it("renders built-ins, keeps unknown slots and rejects hostile stored data", () => {
    const ask = BUILTIN_PROMPTS[0];
    const rendered = renderPrompt(ask, [
      { name: "context", value: "A excerpt" },
      { name: "question", value: "Why?" },
    ]);
    expect(rendered.user).toContain("A excerpt");
    expect(rendered.user).toContain("Why?");
    expect(renderPrompt(ask, []).user).toContain("{{question}}");
    expect(normalizePrompts([{ id: "builtin.ask", title: "x", system: "y", user: "z" }])).toEqual(
      [],
    );
    expect(normalizePrompts([{ id: "a", title: "x", system: "y", user: "" }])).toEqual([]);
  });

  it("upserts a custom prompt without allowing builtin id collisions", () => {
    const list = upsertPrompt([], {
      id: "custom.1",
      title: "Mine",
      system: "system",
      user: "{{text}}",
    });
    expect(list).toHaveLength(1);
    expect(upsertPrompt(list, { ...list[0], title: "Renamed" })[0].title).toBe("Renamed");
    expect(upsertPrompt(list, { ...BUILTIN_PROMPTS[1] })).toBe(list);
  });
});

describe("summary planning", () => {
  it("packs chunks up to the map budget and bounds the reduce input", () => {
    const calls = planSummary([
      chunk("1", "a".repeat(2_500)),
      chunk("2", "b".repeat(2_500)),
      chunk("3", "c".repeat(300)),
    ]);
    expect(calls.map((call) => call.kind)).toEqual(["map", "map"]);
    expect(calls[0].text.length).toBe(2_500);
    expect(calls[1].text.length).toBe(2_802);
    // Newest summaries win: two 5k entries cannot both fit, so the older one is dropped.
    expect(reduceInput([`old ${"x".repeat(5_000)}`, `new ${"y".repeat(5_000)}`])).toContain("new");
    expect(summaryPreview([chunk("1", "one two")])).toContain("1 chunks");
  });

  it("keeps empty documents empty", () => {
    expect(planSummary([chunk("1", "  ")])).toEqual([]);
  });
});

describe("library semantic index", () => {
  it("indexes several documents and returns matches with document ids", async () => {
    const index = new LibraryIndex();
    const docs = [
      {
        id: "doc-a",
        title: "Architecture",
        source: "# Architecture\n\nVellink uses a unified IR.",
      },
      { id: "doc-b", title: "Cooking", source: "# Cooking\n\nBoil pasta in salted water." },
    ];
    for (const doc of docs) {
      await index.upsert({
        id: doc.id,
        title: doc.title,
        chunks: chunkDocument(parseMarkdown({ source: doc.source }).ir),
      });
    }
    expect(index.documentCount).toBe(2);
    expect(index.size).toBeGreaterThan(0);
    const matches = await index.search("unified IR", 4);
    expect(matches.some((match) => match.docId === "doc-a")).toBe(true);
    expect(LibraryIndex.contextOf(matches)).toContain("Architecture");
  });

  it("drops records belonging to removed documents", async () => {
    const index = new LibraryIndex();
    await index.upsert({
      id: "gone",
      title: "Gone",
      source: "unified IR architecture",
      chunks: [chunk("c1", "unified IR architecture")],
    });
    expect((await index.search("unified IR", 4)).length).toBeGreaterThan(0);
    index.remove("gone");
    expect(await index.search("unified IR", 4)).toEqual([]);
  });
});

describe("batch embeddings in retrieval", () => {
  it("uses the injected batch embedder once per index operation", async () => {
    let calls = 0;
    const batch = {
      embedBatch: async (texts: readonly string[]) => {
        calls++;
        return texts.map((text) => [text.length, text.includes("kepler") ? 1 : 0]);
      },
    };
    const matchingEmbedder = (text: string) => [text.length, text.includes("kepler") ? 1 : 0];
    const index = new LibraryIndex(new MemoryVectorStore(2), matchingEmbedder, batch);
    await index.upsert({
      id: "doc-1",
      title: "Astro",
      source: "",
      chunks: [chunk("c1", "kepler laws"), chunk("c2", "orbital mechanics")],
    });
    expect(calls).toBe(1);
    expect((await index.search("kepler", 4)).length).toBeGreaterThan(0);
  });

  it("still supports the per-text embedder when no batch is provided", async () => {
    const index = new LibraryIndex();
    await index.upsert({
      id: "doc-2",
      title: "Notes",
      source: "",
      chunks: [chunk("c1", "writing tools")],
    });
    expect((await index.search("writing", 4)).length).toBeGreaterThan(0);
  });
});
