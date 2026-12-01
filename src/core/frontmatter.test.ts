import { describe, expect, it } from "vitest";
import { parseMarkdown } from "./parser/markdown";
import {
  findFrontmatter,
  parseFrontmatter,
  propertyDisplay,
  propertyList,
  readProperties,
  serializeFrontmatter,
  writeFrontmatter,
} from "./frontmatter";

const DOC = `---
title: 我的笔记
tags: [项目, 归档]
count: 12
draft: false
date: 2026-12-01
---

# 正文
`;

describe("findFrontmatter", () => {
  it("locates the block and exposes the raw yaml", () => {
    const block = findFrontmatter(DOC)!;
    expect(block.start).toBe(0);
    expect(block.yaml).toContain("title: 我的笔记");
    expect(block.end).toBe(DOC.indexOf("---", 3) + 3);
  });

  it("ignores a document without frontmatter", () => {
    expect(findFrontmatter("# 标题\n")).toBeNull();
  });

  it("allows a BOM", () => {
    const block = findFrontmatter(`\ufeff---\na: 1\n---\n正文` as string)!;
    expect(block.start).toBe(1);
    expect(block.yaml).toBe("a: 1\n");
  });

  it("ignores a document that only starts with a rule", () => {
    expect(findFrontmatter("---\n正文\n")).toBeNull();
  });
});

describe("parseFrontmatter", () => {
  it("infers types from the value", () => {
    const { entries } = readProperties(DOC);
    const byKey = Object.fromEntries(entries.map((e) => [e.key, e]));
    expect(byKey.title.type).toBe("text");
    expect(byKey.title.value).toBe("我的笔记");
    expect(byKey.tags.type).toBe("tags");
    expect(byKey.tags.value).toEqual(["项目", "归档"]);
    expect(byKey.count.type).toBe("number");
    expect(byKey.count.value).toBe(12);
    expect(byKey.draft.type).toBe("boolean");
    expect(byKey.draft.value).toBe(false);
    expect(byKey.date.type).toBe("date");
    expect(byKey.date.value).toBe("2026-12-01");
  });

  it("keeps key order", () => {
    expect(readProperties(DOC).entries.map((e) => e.key)).toEqual([
      "title",
      "tags",
      "count",
      "draft",
      "date",
    ]);
  });

  it("reads block lists", () => {
    const { entries } = readProperties("---\ntags:\n  - a\n  - b\n---\n");
    expect(entries[0].type).toBe("tags");
    expect(entries[0].value).toEqual(["a", "b"]);
    expect(entries[0].raw).toEqual(["tags:", "  - a", "  - b"]);
  });

  it("keeps nested maps and block scalars read-only", () => {
    const { entries } = readProperties(
      "---\nauthor:\n  name: 张三\n  role: 编辑\nbody: |\n  多行\n  文本\n---\n",
    );
    expect(entries[0].key).toBe("author");
    expect(entries[0].type).toBe("raw");
    expect(entries[1].type).toBe("raw");
  });

  it("splits a trailing comment off the value", () => {
    const { entries } = readProperties("---\ntitle: 笔记 # 这是注释\n---\n");
    expect(entries[0].value).toBe("笔记");
    expect(entries[0].comment).toBe("# 这是注释");
  });

  it("keeps hashtags inside quotes as text", () => {
    const { entries } = readProperties('---\ntitle: "a # b"\n---\n');
    expect(entries[0].value).toBe("a # b");
  });

  it("records comments and blank lines separately", () => {
    const parsed = parseFrontmatter("# 顶部注释\n\ntitle: x\n");
    expect(parsed.entries.map((e) => e.key)).toEqual(["title"]);
    expect(parsed.others.map((o) => o.raw)).toEqual(["# 顶部注释", ""]);
  });
});

describe("serializeFrontmatter", () => {
  it("returns untouched lines verbatim", () => {
    const parsed = parseFrontmatter("title: '单引号'\ntags:\n  - a\n");
    expect(serializeFrontmatter(parsed)).toBe("title: '单引号'\ntags:\n  - a");
  });

  it("re-emits only the dirty entry", () => {
    const parsed = readProperties(DOC);
    const title = parsed.entries.find((e) => e.key === "title")!;
    title.value = "新标题";
    title.dirty = true;
    const yaml = serializeFrontmatter(parsed);
    expect(yaml).toContain("title: 新标题");
    expect(yaml).toContain("tags: [项目, 归档]"); // untouched raw line preserved
  });

  it("keeps the trailing comment of an edited entry", () => {
    const parsed = parseFrontmatter("title: a # 注明\n");
    parsed.entries[0].value = "b";
    parsed.entries[0].dirty = true;
    expect(serializeFrontmatter(parsed)).toBe("title: b # 注明");
  });

  it("quotes values that would break YAML", () => {
    const parsed = parseFrontmatter("title: a\n");
    parsed.entries[0].value = "带: 冒号";
    parsed.entries[0].dirty = true;
    expect(serializeFrontmatter(parsed)).toBe('title: "带: 冒号"');
  });

  it("writes numbers, booleans and lists canonically", () => {
    const parsed = parseFrontmatter("a: 1\nb: true\nc: [x]\n");
    parsed.entries[0].value = 7;
    parsed.entries[0].dirty = true;
    parsed.entries[1].value = false;
    parsed.entries[1].dirty = true;
    parsed.entries[2].value = ["x", "y"];
    parsed.entries[2].dirty = true;
    expect(serializeFrontmatter(parsed)).toBe("a: 7\nb: false\nc: [x, y]");
  });
});

describe("writeFrontmatter", () => {
  it("replaces values and keeps the body byte-identical", () => {
    const parsed = readProperties(DOC);
    parsed.entries[0].value = "改过的标题";
    parsed.entries[0].dirty = true;
    const out = writeFrontmatter(DOC, parsed);
    expect(out).toContain("title: 改过的标题");
    expect(out.endsWith("\n\n# 正文\n")).toBe(true);
    expect(out.startsWith("---\n")).toBe(true);
  });

  it("creates a block when the document has none", () => {
    const parsed = readProperties("");
    parsed.entries = [
      { key: "title", type: "text" as const, value: "新文档", raw: [], dirty: true },
    ];
    const out = writeFrontmatter("# 正文\n", parsed);
    expect(out).toBe("---\ntitle: 新文档\n---\n\n# 正文\n");
  });

  it("keeps a BOM when creating a block", () => {
    const parsed = {
      entries: [{ key: "a", type: "number" as const, value: 1, raw: [], dirty: true }],
      others: [],
    };
    const out = writeFrontmatter("\ufeff正文\n", parsed);
    expect(out).toBe("\ufeff---\na: 1\n---\n\n正文\n");
  });

  it("removes the block when the last property is deleted", () => {
    const parsed = readProperties("---\na: 1\n---\n\n正文\n");
    parsed.entries = [];
    expect(writeFrontmatter("---\na: 1\n---\n\n正文\n", parsed)).toBe("正文\n");
  });

  it("round-trips an unchanged document", () => {
    const parsed = readProperties(DOC);
    expect(writeFrontmatter(DOC, parsed)).toBe(DOC);
  });

  it("round-trips block lists and comments", () => {
    const source = "---\n# 说明\ntags:\n  - a\n  - b\ncount: 3\n---\n\n正文\n";
    const parsed = readProperties(source);
    expect(writeFrontmatter(source, parsed)).toBe(source);
  });
});

describe("helpers", () => {
  it("exposes list values and display text", () => {
    const parsed = readProperties(DOC);
    expect(propertyList(DOC, "tags")).toEqual(["项目", "归档"]);
    expect(propertyList(DOC, "missing")).toEqual([]);
    const title = parsed.entries.find((e) => e.key === "title")!;
    const tags = parsed.entries.find((e) => e.key === "tags")!;
    expect(propertyDisplay(title)).toBe("我的笔记");
    expect(propertyDisplay(tags)).toBe("项目 · 归档");
  });
});

describe("editor save cycle", () => {
  it("saving twice in a row is stable", () => {
    const first = readProperties(DOC);
    first.entries[1].value = ["项目", "归档", "草稿"];
    first.entries[1].dirty = true;
    const once = writeFrontmatter(DOC, first);

    const second = readProperties(once);
    const twice = writeFrontmatter(once, second);
    expect(twice).toBe(once);
  });

  it("the rewritten document still parses into the same IR structure", () => {
    const parsed = readProperties(DOC);
    const count = parsed.entries.find((e) => e.key === "count")!;
    count.value = 99;
    count.dirty = true;
    const next = writeFrontmatter(DOC, parsed);

    const ir = parseMarkdown({ source: next }).ir;
    const fm = ir.children[0];
    expect(fm.type).toBe("frontmatter");
    expect((fm as { value: string }).value).toContain("count: 99");
    // Body is intact
    expect(next).toContain("# 正文");
  });

  it("adding a property keeps existing comments and order", () => {
    const source = "---\n# 我的字段\ntitle: 甲\n---\n\n正文\n";
    const parsed = readProperties(source);
    parsed.entries.push({ key: "status", type: "text", value: "草稿", raw: [], dirty: true });
    const out = writeFrontmatter(source, parsed);
    expect(out).toBe("---\n# 我的字段\ntitle: 甲\nstatus: 草稿\n---\n\n正文\n");
  });
});
