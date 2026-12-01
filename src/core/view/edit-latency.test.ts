/**
 * Per-keystroke cost of the two projections.
 *
 * Skipped by default (`BENCH=1` to run) because wall-clock budgets vary by machine — a red build
 * on a slow CI box teaches nothing. What it is for is comparing changes: `BENCH=1 npx vitest run
 * src/core/view/edit-latency.test.ts` prints a before/after table, which is how the incremental
 * parse wiring in ViewBridge was judged.
 */

import { describe, expect, it } from "vitest";
import { EditorState } from "prosemirror-state";
import type { TreeFragment } from "@lezer/common";
import { parseMarkdown } from "../parser/markdown";
import { buildPMView } from "./mapping";
import { serializePM, SerializeCache } from "./serialize";
import { ViewBridge } from "./sync";

const enabled = process.env.BENCH === "1";

/** A document shaped like real writing: headings, prose with inline marks, lists, a table. */
function article(blocks: number): string {
  const out: string[] = [];
  for (let i = 0; i < blocks; i += 1) {
    out.push(`## 小节 ${i}`, "");
    out.push(
      `这是一段正文，包含 **粗体**、*斜体*、\`inline code\` 与一个[链接](https://example.com/${i})，` +
        `长度接近真实段落，用来检验序列化与解析的常数开销。`,
      "",
    );
    out.push("- 列表项一", "- 列表项二", "");
  }
  return out.join("\n");
}

function p50(label: string, run: () => void, rounds = 15): number {
  run();
  const samples: number[] = [];
  for (let i = 0; i < rounds; i += 1) {
    const start = performance.now();
    run();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  const value = samples[Math.floor(samples.length / 2)];
  // eslint-disable-next-line no-console
  console.log(`  ${label.padEnd(42)} p50=${value.toFixed(2)} ms`);
  return value;
}

describe.skipIf(!enabled)("edit latency", () => {
  it("reports the cost of a single keystroke at three document sizes", () => {
    const rows: { size: string; full: number; incremental: number }[] = [];

    for (const blocks of [50, 200, 800]) {
      const source = article(blocks);
      const kb = (source.length / 1024).toFixed(0);
      // eslint-disable-next-line no-console
      console.log(`\n=== ${blocks} blocks / ${kb} KB ===`);

      const parsed = parseMarkdown({ source });
      const fragments: readonly TreeFragment[] = parsed.fragments;
      const middle = Math.floor(source.length / 2);
      const edited = `${source.slice(0, middle)}x${source.slice(middle)}`;
      const change = { fromA: middle, toA: middle, fromB: middle, toB: middle + 1 };

      // What the bridge used to do on every keystroke: full parse, no fragments, no changes
      const full = p50("full parse (previous behaviour)", () =>
        parseMarkdown({ source: edited, previous: parsed.ir }),
      );
      // What it does now: the same call plus the edit description
      const incremental = p50("incremental parse (fragments + change)", () =>
        parseMarkdown({ source: edited, previous: parsed.ir, fragments, changes: [change] }),
      );

      rows.push({ size: `${kb} KB`, full, incremental });
    }

    // eslint-disable-next-line no-console
    console.log(
      "\n" +
        rows
          .map(
            (row) =>
              `${row.size.padEnd(8)} full ${row.full.toFixed(1)} ms → incremental ${row.incremental.toFixed(1)} ms`,
          )
          .join("\n"),
    );

    expect(rows.length).toBe(3);
  });

  it("measures a real WYSIWYG keystroke, before and after the wiring", () => {
    const source = article(800);
    const view = buildPMView(parseMarkdown({ source }).ir);

    /** The old body of ViewBridge.fromPM: whole-document serialize, then a full parse. */
    let legacyState = EditorState.create({ doc: view.doc });
    let legacyIr = parseMarkdown({ source }).ir;
    let legacySource = source;
    const legacy = p50("fromPM before: full serialize + full parse", () => {
      const pos = Math.floor(legacyState.doc.content.size / 2);
      legacyState = legacyState.apply(legacyState.tr.insertText("x", pos));
      const { markdown } = serializePM(legacyState.doc);
      legacySource = markdown;
      legacyIr = parseMarkdown({ source: markdown, previous: legacyIr }).ir;
    });
    expect(legacySource).toContain("x");

    /** Current path: block-cached serialize + incremental parse. */
    const bridge = new ViewBridge(source);
    let state = EditorState.create({ doc: view.doc });
    const current = p50("fromPM after: cached serialize + incremental parse", () => {
      const pos = Math.floor(state.doc.content.size / 2);
      state = state.apply(state.tr.insertText("x", pos));
      const snapshot = bridge.fromPM(state, true);
      expect(snapshot.source).toContain("x");
    });

    // eslint-disable-next-line no-console
    console.log(
      `\n  800 blocks: ${legacy.toFixed(1)} ms → ${current.toFixed(1)} ms ` +
        `(${(legacy / current).toFixed(1)}× faster)`,
    );
    // A1 验收口径：95 KB 级文档的单键 fromPM 要进一帧以内
    expect(current).toBeLessThan(8);
    expect(current).toBeLessThan(legacy);
  });

  it("serialization alone: per-block cache vs whole-document rebuild", () => {
    const source = article(800);
    const view = buildPMView(parseMarkdown({ source }).ir);
    let state = EditorState.create({ doc: view.doc });
    const cache = new SerializeCache();
    cache.serialize(state.doc);

    // One keystroke in the middle, then rebuild the whole thing vs use the cache
    const pos = Math.floor(state.doc.content.size / 2);
    state = state.apply(state.tr.insertText("x", pos));
    const full = p50("serialize: whole document", () => serializePM(state.doc));
    const incremental = p50("serialize: block cache", () => cache.serialize(state.doc));
    // eslint-disable-next-line no-console
    console.log(
      `\n  built ${cache.built} / reused ${cache.reused}: ` +
        `${full.toFixed(1)} ms → ${incremental.toFixed(1)} ms ` +
        `(${(full / incremental).toFixed(1)}× faster)`,
    );
    expect(cache.reused).toBeGreaterThan(700);
    expect(incremental).toBeLessThan(8);
  });
});
