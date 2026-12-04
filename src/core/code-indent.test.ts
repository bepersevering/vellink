import { describe, expect, it } from "vitest";
import { indentLines, indentStyle, leadingIndent, nextLineIndent } from "./code-indent";

describe("code indentation", () => {
  it("maps fence languages to indentation families", () => {
    expect(indentStyle("js")).toBe("braces");
    expect(indentStyle("TypeScript")).toBe("braces");
    expect(indentStyle("python")).toBe("colon");
    expect(indentStyle("mermaid")).toBe("plain");
    expect(indentStyle(null)).toBe("plain");
  });

  it("keeps the current indent for ordinary lines", () => {
    expect(nextLineIndent(["    const a = 1;", "  "], 0, "braces")).toBe("    ");
  });

  it("adds a level after an opening bracket", () => {
    expect(nextLineIndent(["function f() {"], 0, "braces")).toBe("  ");
    expect(nextLineIndent(["  const a = ["], 0, "braces")).toBe("    ");
  });

  it("removes a level before a closing bracket", () => {
    expect(nextLineIndent(["    }"], 0, "braces")).toBe("  ");
  });

  it("handles a closer and a new opener on the same line", () => {
    expect(nextLineIndent(["  } else {"], 0, "braces")).toBe("  ");
  });

  it("uses trailing colons for Python and YAML", () => {
    expect(nextLineIndent(["if ok:"], 0, "colon")).toBe("  ");
    expect(nextLineIndent(["key: https://example.com"], 0, "colon")).toBe("");
  });

  it("does not indent plain languages", () => {
    expect(nextLineIndent(["if ok:"], 0, "plain")).toBe("");
  });

  it("indents and outdents a whole selection", () => {
    const lines = ["if (a) {", "b();", "", "}"];
    const indented = indentLines(lines, 0, 3, false);
    expect(indented.lines).toEqual(["  if (a) {", "  b();", "", "  }"]);
    expect(indented.firstDelta).toBe(2);
    const outdented = indentLines(indented.lines, 0, 3, true);
    expect(outdented.lines).toEqual(lines);
  });

  it("leaves already-unindented lines alone when outdenting", () => {
    expect(indentLines(["  a", "b"], 0, 1, true).changed).toBe(true);
    expect(indentLines(["a"], 0, 0, true).changed).toBe(false);
  });

  it("reads tabs as indentation", () => {
    expect(leadingIndent("\t\tx")).toBe("\t\t");
    expect(nextLineIndent(["\tif x {"], 0, "braces", "\t")).toBe("\t\t");
  });
});
