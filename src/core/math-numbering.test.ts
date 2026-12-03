import { describe, expect, it } from "vitest";
import { formulaLabel, numberBlockFormulas } from "./math-numbering";

describe("math numbering", () => {
  it("numbers only block formulas in document order", () => {
    expect(numberBlockFormulas([true, false, true, true, false])).toEqual([1, 0, 2, 3, 0]);
  });

  it("formats the visible label", () => {
    expect(formulaLabel(1)).toBe("(1)");
    expect(formulaLabel(12)).toBe("(12)");
    expect(formulaLabel(0)).toBe("");
  });
});
