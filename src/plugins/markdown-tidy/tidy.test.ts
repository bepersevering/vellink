import { describe, expect, it } from "vitest";
import { tidyMarkdown } from "./tidy";

describe("tidyMarkdown", () => {
  it("trims trailing whitespace outside fences but preserves code byte for byte", () => {
    const result = tidyMarkdown("# Title   \n\n\n\nText  \n\n```js\nconst a = 1;   \n\n```\n\n\n");
    expect(result.source).toBe("# Title\n\nText\n\n```js\nconst a = 1;   \n\n```\n");
    expect(result.trimmedLines).toBe(2);
    expect(result.collapsedBlanks).toBe(4);
    expect(result.changed).toBe(true);
  });

  it("keeps blank lines inside a fence intact", () => {
    const result = tidyMarkdown("```\nline  \n\n\n\nend\n```\n");
    expect(result.source).toBe("```\nline  \n\n\n\nend\n```\n");
    expect(result.trimmedLines).toBe(0);
    expect(result.collapsedBlanks).toBe(0);
    expect(result.changed).toBe(false);
  });

  it("preserves CRLF and ends with exactly one newline", () => {
    const result = tidyMarkdown("a  \r\n\r\n\r\nb\r\n\r\n");
    expect(result.source).toBe("a\r\n\r\nb\r\n");
    expect(result.changed).toBe(true);
  });

  it("handles an empty document without inventing content", () => {
    expect(tidyMarkdown("")).toEqual({
      source: "",
      trimmedLines: 0,
      collapsedBlanks: 0,
      changed: false,
    });
  });

  it("supports tilde fences and does not treat a longer closing fence as a match", () => {
    const result = tidyMarkdown("~~~\nkeep  \n~~~\na   \n");
    expect(result.source).toBe("~~~\nkeep  \n~~~\na\n");
    expect(result.trimmedLines).toBe(1);
  });
});
