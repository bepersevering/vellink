import { describe, expect, it, vi } from "vitest";
import { createHybridEmbedder } from "./hybrid-embed";
import { hashEmbed } from "./vector";
import type { OpenAIEmbeddingProvider } from "./embedding";

function fakeProvider(vectors: number[][], fail = false): OpenAIEmbeddingProvider {
  let call = 0;
  return {
    id: "fake",
    embed: vi.fn(),
    cached: 0,
    embedBatch: vi.fn(async (texts: readonly string[]) => {
      if (fail) throw new Error("service down");
      return texts.map(() => vectors[call++ % vectors.length]);
    }),
  } as unknown as OpenAIEmbeddingProvider;
}

describe("hybrid embedder", () => {
  it("uses lexical mode when no provider is given", async () => {
    const hybrid = await createHybridEmbedder();
    expect(hybrid.mode).toBe("lexical");
    expect(hybrid.dimensions).toBe(256);
    expect((await hybrid.embedBatch(["hello"]))[0]).toEqual(hashEmbed("hello"));
  });

  it("reports why it fell back", async () => {
    const onFallback = vi.fn();
    await createHybridEmbedder({ provider: fakeProvider([[1, 0]], true), onFallback });
    expect(onFallback).toHaveBeenCalledWith("service down");
  });

  it("uses semantic mode when the probe succeeds", async () => {
    const hybrid = await createHybridEmbedder({ provider: fakeProvider([[1, 0, 0]]) });
    expect(hybrid.mode).toBe("semantic");
    expect(hybrid.dimensions).toBe(3);
  });

  it("deduplicates texts within a batch", async () => {
    const provider = fakeProvider([[1, 0, 0]]);
    const hybrid = await createHybridEmbedder({ provider });
    await hybrid.embedBatch(["a", "a", "b"]);
    // Probe, then one batched fetch for the two distinct missing texts.
    expect((provider.embedBatch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2);
  });

  it("preserves input order and duplicates", async () => {
    let call = 0;
    const provider = {
      embedBatch: vi.fn(async (texts: readonly string[]) => texts.map((t) => [t.length, ++call])),
    } as unknown as OpenAIEmbeddingProvider;
    const hybrid = await createHybridEmbedder({ provider });
    const result = await hybrid.embedBatch(["a", "bb", "a"]);
    expect(result[0]).toEqual(result[2]);
    expect(result[1]).not.toEqual(result[0]);
  });

  it("degrades if the provider returns an empty vector", async () => {
    const hybrid = await createHybridEmbedder({ provider: fakeProvider([[]]) });
    expect(hybrid.mode).toBe("lexical");
  });

  it("honours an injected fallback embedder", async () => {
    const custom = (text: string) => [text.length];
    const hybrid = await createHybridEmbedder({ fallback: custom });
    expect(hybrid.dimensions).toBe(1);
    expect(await hybrid.embedBatch(["abc"])).toEqual([[3]]);
  });
});
