import { describe, expect, it } from "vitest";
import { copySlice } from "./copy-source";

describe("copySlice", () => {
  const src = "# Title\n\nSome **bold** text.";

  it("copies the whole source when there is no selection", () => {
    expect(copySlice(src, null)).toBe(src);
  });

  it("copies exactly the selected source slice", () => {
    const from = src.indexOf("**bold**");
    expect(copySlice(src, { from, to: from + 8 })).toBe("**bold**");
  });

  it("falls back to the whole source for a collapsed selection", () => {
    expect(copySlice(src, { from: 5, to: 5 })).toBe(src);
  });

  it("clamps out-of-range selection instead of throwing", () => {
    expect(copySlice(src, { from: -10, to: 999 })).toBe(src);
    expect(copySlice("abc", { from: 1, to: 99 })).toBe("bc");
  });
});
