import { describe, expect, it } from "vitest";
import { fenceAtLine } from "./source-indent";

describe("source fence detection", () => {
  it("reports the language inside a fence", () => {
    const lines = ["# 标题", "```python", "if ok:", "", "```", "正文"];
    expect(fenceAtLine(lines, 3)).toEqual({ lang: "python", opener: 1 });
  });

  it("does not report fence lines themselves", () => {
    const lines = ["```js", "const a = 1;", "```"];
    expect(fenceAtLine(lines, 0)).toBeNull();
    expect(fenceAtLine(lines, 2)).toBeNull();
  });

  it("reopens after a closer", () => {
    const lines = ["```js", "a", "```", "text", "~~~yaml", "k: v", "~~~"];
    expect(fenceAtLine(lines, 1)?.lang).toBe("js");
    expect(fenceAtLine(lines, 5)?.lang).toBe("yaml");
  });

  it("requires the closer character to match the opener", () => {
    const lines = ["```js", "a", "~~~", "b"];
    expect(fenceAtLine(lines, 3)?.lang).toBe("js");
  });

  it("returns null outside any fence", () => {
    expect(fenceAtLine(["a", "b"], 1)).toBeNull();
  });
});
