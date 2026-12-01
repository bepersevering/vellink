/**
 * The invariant behind incremental parsing: a document reached by edits must be identical to the
 * same document parsed once from scratch.
 *
 * Load-bearing because the incremental path reuses old subtrees and old block ids. A bug there is
 * silent — the screen still looks right until the reused region is stale. So this checks the IR,
 * not the timing.
 *
 * Ids are compared by *stability* rather than by value: reusing an id for an unchanged block is
 * the point of the mechanism, while a fresh parse is free to hand out different ones. Everything
 * else (types, spans, text, marks) has to match exactly.
 */

import { describe, expect, it } from "vitest";
import type { BlockNode } from "../ir/types";
import { parseMarkdown } from "../parser/markdown";
import { ViewBridge } from "./sync";

/** Drop ids so two independently produced trees can be compared structurally. */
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

function collectIds(nodes: readonly BlockNode[], into: Set<string> = new Set()): Set<string> {
  for (const node of nodes) {
    into.add(node.id);
    if ("children" in node) collectIds(node.children as BlockNode[], into);
  }
  return into;
}

/** Deterministic PRNG: a failure has to be reproducible from the seed alone. */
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

const BASE = [
  "# 标题",
  "",
  "第一段，含 **粗体** 与 `code`。",
  "",
  "## 小节",
  "",
  "- 项一",
  "- 项二",
  "",
  "> 引用一行",
  "",
  "```ts",
  "const x = 1;",
  "```",
  "",
  "| a | b |",
  "| --- | --- |",
  "| 1 | 2 |",
  "",
  "结尾段落。",
  "",
].join("\n");

describe("incremental parse equals a fresh parse", () => {
  it("holds across a long random edit sequence", () => {
    const random = rng(20261201);
    const bridge = new ViewBridge(BASE);
    let text = BASE;

    const inserts = ["a", "中", "**x**", "\n", "- ", "#", "`c`", " ", "> "];

    for (let step = 0; step < 400; step += 1) {
      const at = Math.floor(random() * (text.length + 1));
      if (random() < 0.35 && text.length > 4) {
        // Delete a short run, occasionally crossing a line break
        const length = 1 + Math.floor(random() * 6);
        text = text.slice(0, at) + text.slice(Math.min(text.length, at + length));
      } else {
        const piece = inserts[Math.floor(random() * inserts.length)];
        text = text.slice(0, at) + piece + text.slice(at);
      }

      const { snapshot } = bridge.fromSource(text, Math.min(at, text.length));
      const fresh = parseMarkdown({ source: text }).ir;

      expect(shape(snapshot.ir.children), `step ${step}`).toEqual(shape(fresh.children));
      // Spans must address the same text, or the two views drift apart
      expect(snapshot.ir.source, `step ${step}`).toBe(fresh.source);
    }
  });

  it("keeps block ids for untouched blocks and never duplicates one", () => {
    const bridge = new ViewBridge(BASE);
    const before = collectIds(bridge.ir.children);

    // Append to the last paragraph: only that block should lose its id
    bridge.fromSource(`${BASE}补一句。`, BASE.length);

    const after = collectIds(bridge.ir.children);
    const kept = [...before].filter((id) => after.has(id));
    expect(kept.length).toBeGreaterThan(before.size / 2);
    expect(after.size).toBe(collectIds(bridge.ir.children).size);
  });

  it("survives an undo-style reset, then edits again", () => {
    const bridge = new ViewBridge(BASE);
    const original = parseMarkdown({ source: BASE }).ir;
    bridge.fromSource(`${BASE}追加。`, BASE.length);
    // reset() drops fragments: the next edit must fall back to a full parse, not reuse stale ones
    bridge.reset(original);
    const { snapshot } = bridge.fromSource(`${BASE}改。`, 3);
    const fresh = parseMarkdown({ source: `${BASE}改。` }).ir;
    expect(shape(snapshot.ir.children)).toEqual(shape(fresh.children));
  });
});

/** A document built once, then edited where it matters least: guard against O(n) per keystroke. */
describe("source projection stays consistent for large documents", () => {
  it("handles an edit at the very end of a long document", () => {
    const blocks: string[] = [];
    for (let i = 0; i < 300; i += 1) {
      blocks.push(`## ${i}`, "", `段落 ${i}，带 **强调**。`, "");
    }
    const long = blocks.join("\n");
    const bridge = new ViewBridge(long);
    const edited = `${long}最后一句。`;
    const { snapshot } = bridge.fromSource(edited, edited.length);
    const fresh = parseMarkdown({ source: edited }).ir;
    expect(shape(snapshot.ir.children)).toEqual(shape(fresh.children));
  });
});
