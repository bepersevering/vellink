import { describe, expect, it } from "vitest";
import { parseQuery, replaceInLibrary, searchLibrary, type LibraryDoc } from "./library-search";

const docs: LibraryDoc[] = [
  {
    id: "a.md",
    title: "甲",
    source: "第一行 关键词 出现\n第二行没有\n第三行 关键词 再来\n",
  },
  { id: "b.md", title: "乙", source: "只有一次关键词\n" },
  { id: "c.md", title: "丙", source: "无关内容\n" },
];

describe("parseQuery", () => {
  it("splits a tag filter off the query", () => {
    expect(parseQuery("tag:项目 报告")).toEqual({ text: "报告", tag: "项目" });
    expect(parseQuery("#项目/前端 按钮")).toEqual({ text: "按钮", tag: "项目/前端" });
  });

  it("accepts a bare tag", () => {
    expect(parseQuery("tag:随笔")).toEqual({ text: "", tag: "随笔" });
  });

  it("returns plain text unchanged", () => {
    expect(parseQuery("  关键词  ")).toEqual({ text: "关键词", tag: null });
  });
});

describe("searchLibrary", () => {
  it("groups hits by document with counts", () => {
    const result = searchLibrary(docs, "关键词");
    expect(result.total).toBe(3);
    expect(result.docs.map((doc) => `${doc.id}:${doc.count}`)).toEqual(["a.md:2", "b.md:1"]);
    expect(result.error).toBeNull();
  });

  it("reports line numbers and one-line context", () => {
    const first = searchLibrary(docs, "关键词").docs[0].hits[0];
    expect(first.line).toBe(1);
    expect(first.before).toBe("第一行 ");
    expect(first.after).toBe(" 出现");
    expect(first.match).toBe("关键词");
  });

  it("honours case sensitivity", () => {
    const upper = [{ id: "x", title: "x", source: "Key key\n" }];
    expect(searchLibrary(upper, "Key", { caseSensitive: true }).total).toBe(1);
    expect(searchLibrary(upper, "KEY", { caseSensitive: true }).total).toBe(0);
    expect(searchLibrary(upper, "KEY", { caseSensitive: false }).total).toBe(2);
  });

  it("supports regex and reports syntax errors", () => {
    expect(searchLibrary(docs, "第.行", { regex: true }).total).toBeGreaterThan(0);
    expect(searchLibrary(docs, "([", { regex: true }).error).toBe("regex");
  });

  it("supports whole-word matching", () => {
    const mixed = [{ id: "w", title: "w", source: "cat category cat\n" }];
    expect(searchLibrary(mixed, "cat", { wholeWord: true }).total).toBe(2);
  });

  it("filters by tag, including children", () => {
    const tagIndex = new Map([
      ["a.md", ["项目/前端"]],
      ["b.md", ["随笔"]],
    ]);
    expect(searchLibrary(docs, "关键词", { tagIndex }).total).toBe(3);
    const filtered = searchLibrary(docs, "tag:项目 关键词", { tagIndex });
    expect(filtered.docs.map((doc) => doc.id)).toEqual(["a.md"]);
    // b.md (other tag) and c.md (untagged) are both excluded by the filter
    expect(filtered.filtered).toBe(2);
  });

  it("lists documents for a tag-only query", () => {
    const tagIndex = new Map([
      ["a.md", ["项目"]],
      ["b.md", ["随笔"]],
    ]);
    const result = searchLibrary(docs, "tag:项目", { tagIndex });
    expect(result.docs.map((doc) => doc.id)).toEqual(["a.md"]);
    expect(result.docs[0].hits).toEqual([]);
  });

  it("returns nothing for an empty query", () => {
    expect(searchLibrary(docs, "").total).toBe(0);
  });
});

describe("replaceInLibrary", () => {
  it("returns one plan per matching document", () => {
    const plans = replaceInLibrary(docs, "关键词", "术语");
    expect(plans.map((plan) => plan.id)).toEqual(["a.md", "b.md"]);
    expect(plans[0].count).toBe(2);
    expect(plans[0].source).toContain("术语");
    expect(plans[0].source).not.toContain("关键词");
  });

  it("expands $& and capture groups", () => {
    const plans = replaceInLibrary(docs, "(关键词)", "[$1]", { regex: true });
    expect(plans[0].source).toContain("[关键词]");
  });

  it("respects the tag filter", () => {
    const tagIndex = new Map([["b.md", ["随笔"]]]);
    const plans = replaceInLibrary(docs, "tag:随笔 关键词", "改", { tagIndex });
    expect(plans.map((plan) => plan.id)).toEqual(["b.md"]);
  });

  it("returns nothing when the query is empty", () => {
    expect(replaceInLibrary(docs, "", "x")).toEqual([]);
  });

  it("leaves documents without matches untouched", () => {
    expect(replaceInLibrary(docs, "不存在的串", "x")).toEqual([]);
  });
});
