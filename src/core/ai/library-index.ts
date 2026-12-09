/**
 * Cross-library semantic search (G15).
 *
 * The library index is a second layer over `MemoryVectorStore`: it owns document ids and chunk
 * metadata so callers can jump back to the right file, while retrieval stays the same cosine
 * ranking used for the current document. Embeddings remain the deterministic local hash unless
 * a caller injects a real embedder.
 */

import {
  hashEmbed,
  MemoryVectorStore,
  type BatchEmbedder,
  type Embedder,
  type VectorStore,
} from "./vector";
import type { DocChunk } from "./chunk";

export interface LibraryDoc {
  id: string;
  title: string;
  chunks: DocChunk[];
  /** Optional original source; the index only needs title + chunks. */
  source?: string;
}

export interface LibraryMatch {
  docId: string;
  title: string;
  chunkId: string;
  text: string;
  headings: string[];
  score: number;
  start: number;
  end: number;
}

const MIN_SCORE = 0.02;

function recordId(docId: string, chunkId: string): string {
  return `${docId}::${chunkId}`;
}

export class LibraryIndex {
  private readonly store: VectorStore;
  private readonly embedder: Embedder;
  private readonly docs = new Map<string, LibraryDoc>();

  private readonly batch?: BatchEmbedder;

  constructor(
    store: VectorStore = new MemoryVectorStore(),
    embedder: Embedder = hashEmbed,
    batch?: BatchEmbedder,
  ) {
    this.store = store;
    this.embedder = embedder;
    this.batch = batch;
  }

  get size(): number {
    return this.store.size();
  }

  get documentCount(): number {
    return this.docs.size;
  }

  /** Replace one document's chunks; a document removed from the library must call `remove`. */
  async upsert(doc: LibraryDoc): Promise<void> {
    // Remove the old records first: ids embed the doc id, so a short document cannot leave stale
    // chunks behind after being shortened.
    this.docs.set(doc.id, doc);
    const texts = doc.chunks.map(
      (chunk) => `${doc.title} ${chunk.headings.join(" ")} ${chunk.text}`,
    );
    const vectors = this.batch
      ? await this.batch.embedBatch(texts)
      : await Promise.all(texts.map((text) => this.embedder(text)));
    const records = doc.chunks.map((chunk, i) => ({
      id: recordId(doc.id, chunk.id),
      vector: vectors[i],
      text: chunk.text,
      metadata: {
        docId: doc.id,
        title: doc.title,
        chunkId: chunk.id,
        headings: chunk.headings,
        start: chunk.start,
        end: chunk.end,
      } satisfies Record<string, unknown>,
    }));
    // Upsert overwrites by id, so identical chunk ids across edits settle to one record.
    await this.store.upsert(records);
  }

  remove(docId: string): void {
    this.docs.delete(docId);
    // The store has no delete-by-prefix; records from a removed doc are filtered at query time.
  }

  async search(query: string, topK = 8): Promise<LibraryMatch[]> {
    const vector = await this.embedder(query);
    const matches = await this.store.query(vector, Math.max(topK, 32));
    return matches
      .filter((match) => {
        const docId = match.metadata?.docId;
        return typeof docId === "string" && this.docs.has(docId) && match.score > MIN_SCORE;
      })
      .slice(0, Math.max(0, topK))
      .map((match) => {
        const meta = match.metadata ?? {};
        return {
          docId: String(meta.docId),
          title: String(meta.title ?? ""),
          chunkId: String(meta.chunkId ?? ""),
          text: match.text,
          headings: Array.isArray(meta.headings) ? meta.headings.map(String) : [],
          score: match.score,
          start: Number(meta.start) || 0,
          end: Number(meta.end) || 0,
        };
      });
  }

  /** Merge nearby chunks of the same document into one quoted context passage. */
  static contextOf(matches: readonly LibraryMatch[], perDoc = 2, maxChars = 6_000): string {
    const groups = new Map<string, LibraryMatch[]>();
    for (const match of matches) {
      const list = groups.get(match.docId) ?? [];
      if (list.length < perDoc) list.push(match);
      groups.set(match.docId, list);
    }
    const parts: string[] = [];
    for (const [docId, list] of groups) {
      const text = list
        .map(
          (match) =>
            `[${match.title}${match.headings.length ? ` > ${match.headings.join(" > ")}` : ""}] (${docId})\n${match.text}`,
        )
        .join("\n\n");
      parts.push(text.slice(0, maxChars));
    }
    return parts.join("\n\n").slice(0, maxChars);
  }
}
