/**
 * OpenAI-compatible embedding provider.
 *
 * The built-in `hashEmbed` is lexical n-gram hashing, not semantic understanding. This provider
 * calls the `/embeddings` endpoint exposed by the same OpenAI-compatible services the chat side
 * already supports (including local Ollama). It is opt-in: no key, no network call, no telemetry.
 *
 * Constraints, mirroring `AIProvider`:
 * 1. The key is passed in by the caller from the credential vault; never stored or logged here.
 * 2. Only `fetch` is used, and it is injectable for tests.
 * 3. Batching is a single request for many inputs — indexing a document must not issue one HTTP
 *    request per chunk.
 */

export interface EmbeddingConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
  /** Server cap on inputs per request; chunks above this are split into batches. */
  batchSize?: number;
}

export interface EmbeddingResult {
  vectors: number[][];
  model: string;
}

interface EmbeddingsResponse {
  data?: Array<{ embedding?: number[]; index?: number }>;
  model?: string;
  error?: { message?: string };
}

export class EmbeddingError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "EmbeddingError";
  }
}

/** Normalize a base URL the same way the chat provider does. */
export function embeddingsEndpoint(baseUrl: string): string {
  return `${baseUrl.replace(/\/$/, "")}/embeddings`;
}

/**
 * Compute embeddings with a process-local cache keyed by model + text.
 *
 * The cache is intentionally small and per-instance: reindexing the same document twice should
 * not re-bill the user, but a change of credentials or model creates a new provider.
 */
export class OpenAIEmbeddingProvider {
  readonly id = "openai-compatible-embedding";
  private readonly endpoint: string;
  private readonly doFetch: typeof fetch;
  private readonly batchSize: number;
  private readonly cache = new Map<string, number[]>();

  constructor(private readonly config: EmbeddingConfig) {
    if (!config.apiKey) throw new EmbeddingError("Embedding API key must not be empty");
    if (!config.model) throw new EmbeddingError("Embedding model must not be empty");
    this.endpoint = embeddingsEndpoint(config.baseUrl);
    this.doFetch = config.fetch ?? fetch;
    this.batchSize = Math.max(1, Math.min(config.batchSize ?? 64, 2048));
  }

  /** Embed one text; useful for queries. */
  async embed(text: string): Promise<number[]> {
    return (await this.embedBatch([text]))[0];
  }

  /** Embed many texts in batches; results preserve input order. */
  async embedBatch(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const out = new Array<number[]>(texts.length);
    const missing: number[] = [];
    for (let i = 0; i < texts.length; i++) {
      const key = `${this.config.model}\u0000${texts[i]}`;
      const hit = this.cache.get(key);
      if (hit) out[i] = hit;
      else missing.push(i);
    }
    for (let offset = 0; offset < missing.length; offset += this.batchSize) {
      const batch = missing.slice(offset, offset + this.batchSize);
      const vectors = await this.request(batch.map((i) => texts[i]));
      batch.forEach((index, j) => {
        out[index] = vectors[j];
        this.cache.set(`${this.config.model}\u0000${texts[index]}`, vectors[j]);
      });
    }
    return out;
  }

  get cached(): number {
    return this.cache.size;
  }

  private async request(inputs: string[]): Promise<number[][]> {
    const response = await this.doFetch(this.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify({ model: this.config.model, input: inputs }),
    });
    const data = (await response.json()) as EmbeddingsResponse;
    if (!response.ok)
      throw new EmbeddingError(
        `Embedding service returned ${response.status}: ${data.error?.message ?? "unknown error"}`,
        response.status,
      );
    const rows = data.data;
    if (!Array.isArray(rows) || rows.length !== inputs.length)
      throw new EmbeddingError("Embedding service returned an unexpected number of vectors");
    // Servers normally return rows in request order, but `index` is part of the contract.
    const ordered = new Array<number[]>(inputs.length);
    for (const row of rows) {
      if (!Array.isArray(row.embedding))
        throw new EmbeddingError("Embedding service returned no vector");
      const index = typeof row.index === "number" ? row.index : ordered.findIndex((v) => !v);
      if (index < 0 || index >= inputs.length)
        throw new EmbeddingError("Embedding service returned an invalid index");
      ordered[index] = row.embedding;
    }
    if (ordered.some((vector) => !vector)) throw new EmbeddingError("Missing embedding vector");
    return ordered;
  }
}
