/**
 * A12: three permanent invariants for the caching / reuse paths.
 *
 * R1 and A1 each had a random test that caught real bugs; this file keeps the three properties
 * they protect in one bounded, reproducible suite. Step counts are deliberately small enough to
 * stay under two seconds even on a loaded CI worker — these are invariants, not benchmarks.
 */

import { describe, expect, it } from "vitest";
import type { BlockNode } from "../ir/types";
import { parseMarkdown } from "../parser/markdown";
import { buildPMView } from "./mapping";
import { serializePM, SerializeCache } from "./serialize";
import { ViewBridge } from "./sync";

/** Ids are allowed to differ; structure, spans and text are not. */
function shape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shape);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (key === "id" || key === "version") continue;
      out[key] = shape(item);
    }
    return out;
  }
  return value;
}

/** Deterministic PRNG (mulberry32): a failing seed is enough to replay the case. */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RAW_SAMPLES = [
  "# 标题\n\n第一段，含 **粗体**、*斜体*、`code` 与[链接](https://example.com/1)。\n\n" +
    "- 项一\n- 项二\n\n> 引用一行\n\n```ts\nconst x = 1;\n```\n\n结尾。\n",
  '## 小节\n\n| a | b |\n| --- | :---: |\n| 1 | 2 |\n\n第二段包含 ![图](pic.png =300x200 "说明") 与 $x^2$。\n',
  "段落一。\n\n段落二。\n",
];

/** Canonical markdown is the fixed point of parse → PM → serialize. */
function canonical(source: string): string {
  return serializePM(buildPMView(parseMarkdown({ source }).ir).doc).markdown;
}
const SAMPLES = RAW_SAMPLES.map(canonical);

describe("permanent invariants", () => {
  it("IR → PM → IR is a fixed point", () => {
    for (const source of SAMPLES) {
      const before = parseMarkdown({ source }).ir;
      const serialized = serializePM(buildPMView(before).doc).markdown;
      expect(serialized).toBe(source);
      const after = parseMarkdown({ source: serialized }).ir;
      expect(shape(after.children as BlockNode[])).toEqual(shape(before.children as BlockNode[]));
      expect(after.source).toBe(before.source);
    }
  });

  it("source → IR → source never rewrites canonical text", () => {
    for (const source of SAMPLES) {
      const ir = parseMarkdown({ source }).ir;
      expect(ir.source).toBe(source);
      expect(serializePM(buildPMView(ir).doc).markdown).toBe(source);
    }
  });

  it("incremental parse and serialization equal a full computation after every edit", () => {
    const random = rng(20261202);
    const pieces = ["a", "中", "**x**", "\n", "- ", "`c`", " "];
    let source = SAMPLES[0];
    const bridge = new ViewBridge(source);
    const cache = new SerializeCache();

    for (let step = 0; step < 60; step += 1) {
      const at = Math.floor(random() * (source.length + 1));
      if (random() < 0.3 && source.length > 8) {
        source = source.slice(0, at) + source.slice(Math.min(source.length, at + 3));
      } else {
        source =
          source.slice(0, at) + pieces[Math.floor(random() * pieces.length)] + source.slice(at);
      }

      const { snapshot } = bridge.fromSource(source, Math.min(at, source.length));
      const fresh = parseMarkdown({ source }).ir;
      expect(shape(snapshot.ir.children), `parse step ${step}`).toEqual(shape(fresh.children));
      expect(snapshot.ir.source, `source step ${step}`).toBe(fresh.source);

      const doc = buildPMView(snapshot.ir).doc;
      const incremental = cache.serialize(doc);
      const full = serializePM(doc);
      expect(incremental.markdown, `serialize step ${step}`).toBe(full.markdown);
      expect(incremental.anchors, `anchors step ${step}`).toEqual(full.anchors);
    }
  }, 2000);
});
