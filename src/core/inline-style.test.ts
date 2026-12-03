import { describe, expect, it } from "vitest";
import { findInlineStyles, splitInlineStyles } from "./inline-style";

describe("inline styles", () => {
  it("detects subscript, superscript and highlight", () => {
    expect(findInlineStyles("H~2~O and x^2^ and ==key==")).toEqual([
      { start: 1, end: 4, kind: "subscript", value: "2" },
      { start: 11, end: 14, kind: "superscript", value: "2" },
      { start: 19, end: 26, kind: "highlight", value: "key" },
    ]);
  });

  it("leaves GFM strikethrough ~~ untouched", () => {
    expect(findInlineStyles("~~deleted~~ normal")).toEqual([]);
  });

  it("accepts escaped delimiters inside the content", () => {
    expect(findInlineStyles("~a\\~b~")).toEqual([
      { start: 0, end: 6, kind: "subscript", value: "a\\~b" },
    ]);
  });

  it("ignores escaped opening delimiters", () => {
    expect(findInlineStyles("\\~not\\~sub")).toEqual([]);
  });

  it("rejects empty and whitespace-padded content", () => {
    expect(findInlineStyles("~~ ~ ~ ^ ^ == ==")).toEqual([]);
  });

  it("splits a source slice into text/style chunks with absolute offsets", () => {
    expect(splitInlineStyles("a ~b~ c", 0, 7)).toEqual([
      { kind: "text", start: 0, end: 2, value: "a " },
      { kind: "style", start: 2, end: 5, style: "subscript", value: "b" },
      { kind: "text", start: 5, end: 7, value: " c" },
    ]);
  });
});
