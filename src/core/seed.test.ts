import { describe, expect, it } from "vitest";
import { fallbackDocument, seedDocuments } from "./seed";

describe("seed documents", () => {
  it("uses English copy by default", () => {
    const docs = seedDocuments(1000);
    expect(docs).toHaveLength(2);
    expect(docs[0].title).toBe("Welcome to Vellink");
    expect(docs[1].title).toBe("Export fidelity sample");
  });

  it("uses Chinese copy for zh-CN", () => {
    const docs = seedDocuments(1000, undefined, "zh-CN");
    expect(docs[0].title).toBe("欢迎使用 Vellink");
    expect(docs[1].title).toBe("导出保真样张");
    expect(docs[0].source).toContain("三步开始");
  });

  it("falls back to English for other locales", () => {
    const docs = seedDocuments(1000, undefined, "ja");
    expect(docs[0].title).toBe("Welcome to Vellink");
  });

  it("does not teach internals in the first document", () => {
    for (const locale of [undefined, "zh-CN"]) {
      const docs = seedDocuments(1000, undefined, locale);
      expect(docs[0].source).not.toContain("parseMarkdown");
      expect(docs[0].source).not.toContain("source map");
      expect(docs[0].source).not.toContain("IR");
    }
  });

  it("sample includes export-relevant constructs", () => {
    const source = seedDocuments(1000)[1].source;
    expect(source).toContain("| :---");
    expect(source).toContain("$$");
    expect(source).toContain("[^1]");
    expect(source).toContain("```ts");
  });

  it("binds ids through idFor", () => {
    const docs = seedDocuments(1000, (title, index) => `/notes/${index}-${title}.md`);
    expect(docs[0].id).toContain("/notes/0-");
    expect(docs[1].id).toContain("/notes/1-");
  });

  it("fallback document is a blank heading", () => {
    const doc = fallbackDocument(1000, "id", "标题");
    expect(doc.source).toBe("# 标题\n\n");
    expect(doc.savedSource).toBe(doc.source);
  });
});
