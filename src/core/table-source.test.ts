import { describe, expect, it } from "vitest";
import { beautifyTableBlock, beautifyTableSource, findTableRange } from "./table-source";

describe("findTableRange", () => {
  const source = "# 标题\n\n| a | 长一点 |\n|---|---:|\n| 1 | 2 |\n\n正文";

  it("locates the table containing the caret", () => {
    const range = findTableRange(source, source.indexOf("长一点"));
    expect(range).not.toBeNull();
    expect(source.slice(range!.from, range!.to)).toBe("| a | 长一点 |\n|---|---:|\n| 1 | 2 |");
  });

  it("returns null outside a table", () => {
    expect(findTableRange(source, 1)).toBeNull();
    expect(findTableRange(source, source.indexOf("正文"))).toBeNull();
  });
});

describe("beautifyTableBlock", () => {
  it("pads every column and keeps right alignment", () => {
    const before = "|a|长一点|\n|:-|-:|\n|1|22|";
    const after = beautifyTableBlock(before);
    expect(after).toContain("| 长一点 |");
    expect(after).toContain("| 1   |");
    expect(after).toContain("|     22 |");
    expect(after.split("\n")[1]).toMatch(/^\| :-+ \| -+: \|$/);
  });

  it("centers a column when the delimiter has both colons", () => {
    const after = beautifyTableBlock("|a|b|\n|:-:|---|\n|宽|2|");
    expect(after.split("\n")[1]).toMatch(/^\| :-+: \| ---+ \|$/);
  });

  it("keeps escaped pipes inside a cell", () => {
    const after = beautifyTableBlock("|a\\|b|c|\n|-|-|\n|1|2|");
    expect(after).toContain("a\\|b");
    expect(after.split("\n").length).toBe(3);
  });

  it("leaves non-table text untouched", () => {
    const text = "# 标题\n\n正文不是表格\n\n> 引用";
    expect(beautifyTableSource(text)).toBe(text);
  });
});

describe("beautifyTableSource", () => {
  it("formats every table but preserves surrounding text", () => {
    const before = "# T\n\n|a|b|\n|-|-|\n|1|2|\n\n---\n\n|x|\n|:-:|\n|很宽|";
    const after = beautifyTableSource(before);
    expect(after).toContain("# T\n\n");
    expect(after).toContain("\n\n---\n\n");
    expect(after.split("\n").filter((line) => line.startsWith("|")).length).toBe(6);
    expect(after).toContain("| a   | b   |");
    expect(after).toContain("| 很宽 |");
  });

  it("is idempotent", () => {
    const once = beautifyTableSource("|a|b|\n|-|-|\n|1|22|");
    expect(beautifyTableSource(once)).toBe(once);
  });
});
