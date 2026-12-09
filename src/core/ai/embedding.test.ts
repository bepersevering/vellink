import { describe, expect, it, vi } from "vitest";
import { EmbeddingError, OpenAIEmbeddingProvider, embeddingsEndpoint } from "./embedding";

function mockFetch(impl: (body: { input: string[] }) => unknown): typeof fetch {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { input: string[] };
    return {
      ok: true,
      status: 200,
      json: async () => impl(body),
    } as Response;
  });
}

const echo =
  (n = 3) =>
  (body: { input: string[] }) => ({
    data: body.input.map((text, index) => ({ index, embedding: Array(n).fill(text.length) })),
  });

describe("embedding provider", () => {
  it("builds the endpoint URL", () => {
    expect(embeddingsEndpoint("https://api.example.com/v1/")).toBe(
      "https://api.example.com/v1/embeddings",
    );
  });

  it("rejects an empty key or model", () => {
    expect(
      () => new OpenAIEmbeddingProvider({ baseUrl: "https://x", apiKey: "", model: "m" }),
    ).toThrow(EmbeddingError);
    expect(
      () => new OpenAIEmbeddingProvider({ baseUrl: "https://x", apiKey: "k", model: "" }),
    ).toThrow(EmbeddingError);
  });

  it("embeds a batch in one request", async () => {
    const fetchFn = mockFetch(echo());
    const provider = new OpenAIEmbeddingProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "secret",
      model: "text-embedding-3-small",
      fetch: fetchFn,
    });
    const vectors = await provider.embedBatch(["a", "bb"]);
    expect(vectors).toEqual([
      [1, 1, 1],
      [2, 2, 2],
    ]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("caches identical texts", async () => {
    const fetchFn = mockFetch(echo());
    const provider = new OpenAIEmbeddingProvider({
      baseUrl: "https://x",
      apiKey: "k",
      model: "m",
      fetch: fetchFn,
    });
    await provider.embedBatch(["a", "a"]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(provider.cached).toBe(1);
  });

  it("splits large batches", async () => {
    const fetchFn = mockFetch(echo());
    const provider = new OpenAIEmbeddingProvider({
      baseUrl: "https://x",
      apiKey: "k",
      model: "m",
      fetch: fetchFn,
      batchSize: 2,
    });
    await provider.embedBatch(["a", "bb", "ccc", "dddd", "e"]);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("honours out-of-order index fields", async () => {
    const fetchFn = mockFetch(() => ({
      data: [
        { index: 1, embedding: [2] },
        { index: 0, embedding: [1] },
      ],
    }));
    const provider = new OpenAIEmbeddingProvider({
      baseUrl: "https://x",
      apiKey: "k",
      model: "m",
      fetch: fetchFn,
    });
    expect(await provider.embedBatch(["a", "bb"])).toEqual([[1], [2]]);
  });

  it("reports HTTP errors", async () => {
    const fetchFn = vi.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: { message: "bad key" } }),
    })) as unknown as typeof fetch;
    const provider = new OpenAIEmbeddingProvider({
      baseUrl: "https://x",
      apiKey: "bad",
      model: "m",
      fetch: fetchFn,
    });
    await expect(provider.embed("a")).rejects.toThrow(/401.*bad key/);
  });

  it("rejects a mismatched vector count", async () => {
    const fetchFn = mockFetch(() => ({ data: [{ index: 0, embedding: [1] }] }));
    const provider = new OpenAIEmbeddingProvider({
      baseUrl: "https://x",
      apiKey: "k",
      model: "m",
      fetch: fetchFn,
    });
    await expect(provider.embedBatch(["a", "b"])).rejects.toThrow(EmbeddingError);
  });

  it("returns an empty result for no inputs", async () => {
    const provider = new OpenAIEmbeddingProvider({
      baseUrl: "https://x",
      apiKey: "k",
      model: "m",
      fetch: mockFetch(echo()),
    });
    expect(await provider.embedBatch([])).toEqual([]);
  });
});
