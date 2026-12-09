/**
 * Hybrid embedder: real semantic vectors when available, lexical hashing when not.
 *
 * A vector store cannot mix dimensions, so mode is decided once per embedder instance, not per
 * call. `createHybridEmbedder` probes the remote service with the actual texts at index time; if
 * the probe fails (no key, offline, unsupported endpoint), the *whole instance* falls back to the
 * local hash embedder and reports `mode: "lexical"`. Callers must recreate and re-index when the
 * configuration changes — never silently mix 256-dim hash vectors with 1536-dim embeddings.
 *
 * This is what makes the product honest: "semantic search" is only claimed when a real embedding
 * model answered. Otherwise the UI says "lexical recall".
 */

import { hashEmbed, type Embedder } from "./vector";
import type { OpenAIEmbeddingProvider } from "./embedding";

export type RetrievalMode = "semantic" | "lexical";

export interface HybridEmbedder {
  readonly embedder: Embedder;
  readonly mode: RetrievalMode;
  readonly dimensions: number;
  /** Embed a batch, preserving order. Text is deduplicated to avoid duplicate billed requests. */
  embedBatch(texts: readonly string[]): Promise<number[][]>;
}

export interface HybridOptions {
  provider?: OpenAIEmbeddingProvider;
  /** Fallback used when no provider or the provider fails; injected for tests. */
  fallback?: Embedder;
  onFallback?: (reason: string) => void;
}

/**
 * Build an embedder. When a provider exists we learn its dimensions from the probe result, so
 * the vector store can be created with the right size before indexing.
 */
export async function createHybridEmbedder(options: HybridOptions = {}): Promise<HybridEmbedder> {
  const fallback = options.fallback ?? hashEmbed;
  const degrade = async (reason: string): Promise<HybridEmbedder> => {
    options.onFallback?.(reason);
    const probe = await fallback("dimension-probe");
    return {
      embedder: fallback,
      mode: "lexical",
      dimensions: probe.length,
      async embedBatch(texts) {
        return Promise.all(texts.map((text) => fallback(text)));
      },
    };
  };

  const provider = options.provider;
  if (!provider) return await degrade("no embedding provider configured");

  try {
    // Probe with a fixed text: one request establishes dimensions and validates credentials.
    const [probe] = await provider.embedBatch(["dimension probe"]);
    if (!Array.isArray(probe) || probe.length === 0) return await degrade("empty embedding vector");
    const dimensions = probe.length;
    const cache = new Map<string, number[]>([["dimension probe", probe]]);

    return {
      embedder: (text: string) => provider.embed(text),
      mode: "semantic",
      dimensions,
      async embedBatch(texts) {
        const unique = [...new Set(texts)];
        const toFetch = unique.filter((text) => !cache.has(text));
        if (toFetch.length) {
          const vectors = await provider.embedBatch(toFetch);
          toFetch.forEach((text, i) => cache.set(text, vectors[i]));
        }
        return texts.map((text) => cache.get(text)!);
      },
    };
  } catch (error) {
    return await degrade(error instanceof Error ? error.message : String(error));
  }
}
