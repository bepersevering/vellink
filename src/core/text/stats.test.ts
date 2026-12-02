import { describe, expect, it } from "vitest";
import { countReading, readingMinutes } from "../reading-time";
import { countNonWhitespace, lineAt, TextStats } from "./stats";

const SAMPLES = [
  "",
  "   \t\n\r\n",
  "Hello world, 你好世界！",
  "word-word and it's fine",
  "a".repeat(1200) + "\n" + "中".repeat(900),
];

describe("status-bar text statistics", () => {
  it("counts non-whitespace exactly like the old full replace", () => {
    for (const text of SAMPLES) {
      expect(countNonWhitespace(text)).toBe(text.replace(/\s/g, "").length);
    }
  });

  it("computes the same line number as slice + split without allocating", () => {
    for (const text of SAMPLES) {
      for (const offset of [0, 1, Math.floor(text.length / 2), text.length, text.length + 10]) {
        expect(lineAt(text, offset)).toBe(text.slice(0, offset).split("\n").length);
      }
    }
  });

  it("keeps char, word and reading counts identical across random edits", () => {
    let seed = 20261202;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const pieces = ["a", "b", " ", "中", "文", "\n", "'", "-", "word "];
    let source = "# 标题\n\nHello world，你好世界。\n".repeat(80);
    const stats = new TextStats();

    for (let i = 0; i < 240; i += 1) {
      const at = Math.floor(random() * (source.length + 1));
      if (random() < 0.25 && source.length > 10) {
        source = source.slice(0, at) + source.slice(at + 1);
      } else {
        source =
          source.slice(0, at) + pieces[Math.floor(random() * pieces.length)] + source.slice(at);
      }
      const snapshot = stats.update(source);
      expect(snapshot.chars, `chars at edit ${i}`).toBe(countNonWhitespace(source));
      expect(snapshot.reading, `reading at edit ${i}`).toBe(readingMinutes(source));
      expect(countReading(source).words).toBe(snapshot.words);
    }
  });
});

/** `BENCH=1 npx vitest run src/core/text/stats.test.ts` prints the before/after comparison. */
const bench = process.env.BENCH === "1";
describe.skipIf(!bench)("status-bar statistics latency", () => {
  it("reports full scan vs incremental update on a 100k document", () => {
    const source = "这是一段中文正文，包含 English words 与标点。\n".repeat(2500);
    const edits = Array.from({ length: 200 }, (_, i) => {
      const at = Math.floor(source.length / 2) + i;
      return source.slice(0, at) + "X" + source.slice(at);
    });
    const stats = new TextStats();
    stats.update(source);

    const median = (run: () => void): number => {
      const samples: number[] = [];
      for (let round = 0; round < 5; round += 1) {
        const start = performance.now();
        run();
        samples.push(performance.now() - start);
      }
      samples.sort((a, b) => a - b);
      return samples[2];
    };
    const full = median(() => {
      for (const next of edits) {
        countNonWhitespace(next);
        lineAt(next, next.length / 2);
        readingMinutes(next);
      }
    });
    const incremental = median(() => {
      let next = source;
      for (const edit of edits) {
        next = edit;
        stats.update(next);
        lineAt(next, next.length / 2);
      }
    });
    console.log(
      `\n${source.length} chars × 200 edits: full ${full.toFixed(2)}ms → incremental ${incremental.toFixed(2)}ms (${(full / incremental).toFixed(1)}x)`,
    );
  }, 30000);
});
