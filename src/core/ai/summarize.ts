/**
 * Document summarisation (G15) — map/reduce over semantic chunks.
 *
 * Long documents cannot fit one model call. The plan is computed as pure data so tests can
 * assert partitioning without a network: each map call covers at most `mapChars` characters,
 * and the reduce step receives only the map outputs (never the full source twice).
 */

import type { DocChunk } from "./chunk";

export interface SummaryCall {
  kind: "map" | "reduce";
  label: string;
  text: string;
}

export const SUMMARY_LIMITS = {
  mapChars: 4_000,
  reduceChars: 8_000,
  maxCalls: 40,
} as const;

/** Greedily pack chunks into map calls; an oversized single chunk still gets its own call. */
export function planSummary(
  chunks: readonly DocChunk[],
  mapChars = SUMMARY_LIMITS.mapChars,
): SummaryCall[] {
  const calls: SummaryCall[] = [];
  let buffer: string[] = [];
  let length = 0;
  const flush = () => {
    if (!buffer.length) return;
    calls.push({ kind: "map", label: `Part ${calls.length + 1}`, text: buffer.join("\n\n") });
    buffer = [];
    length = 0;
  };
  for (const chunk of chunks) {
    const text = chunk.text.trim();
    if (!text) continue;
    if (buffer.length && length + text.length > mapChars) flush();
    buffer.push(text);
    length += text.length;
    if (length >= mapChars) flush();
  }
  flush();
  return calls.slice(0, SUMMARY_LIMITS.maxCalls);
}

/** Reduce input is bounded: drop oldest map summaries rather than exceeding the model budget. */
export function reduceInput(
  summaries: readonly string[],
  limit = SUMMARY_LIMITS.reduceChars,
): string {
  const kept: string[] = [];
  let length = 0;
  for (const summary of [...summaries].reverse()) {
    const text = summary.trim();
    if (!text) continue;
    const cost = text.length + 2;
    if (kept.length && length + cost > limit) break;
    kept.unshift(text);
    length += cost;
  }
  return kept.join("\n\n");
}

/** One-line preview used by the UI before any model call is made. */
export function summaryPreview(chunks: readonly DocChunk[]): string {
  const words = chunks.reduce((sum, chunk) => sum + chunk.text.trim().split(/\s+/).length, 0);
  return `${chunks.length} chunks · ~${words} words`;
}
