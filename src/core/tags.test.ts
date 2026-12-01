import { describe, expect, it } from "vitest";
import { bodyTags, buildTagTree, collectTags, docsWithTag, frontmatterTags, normalizeTag } from "./tags";

describe("normalizeTag", () => {
  it("strips markers and trailing slashes", () => {
    expect(normalizeTag("#项目")).toBe("项目");
    expect(normalizeTag("  项目/  ")).toBe("项目");
    expect(normalizeTag("#项目//前端//")).toBe("项目/前端");
  });
});

describe("frontmatterTags", () => {
  it("reads inline lists", () => {
    expect(frontmatterTags("---\ntags: [项目, 归档]\n---\n正文")).toEqual(["项目", "归档"]);
  });

  it("reads block lists and quoted values", () => {
    expect(frontmatterTags('---\ntags:\n  - "#甲"\n  - 乙\n---\n')).toEqual(["甲", "乙"]);
  });

  it("reads the singular `tag` key too", () => {
    expect(frontmatterTags("---\ntag: 单数\n---\n")).toEqual(["单数"]);
  });

  it("ignores other keys", () => {
    expect(frontmatterTags("---\ntitle: x\n---\n")).toEqual([]);
  });
});

describe("bodyTags", () => {
  it("finds inline tags", () => {
    expect(bodyTags("今天学了 #算法 和 #数据结构\n")).toEqual(["算法", "数据结构"]);
  });

  it("ignores headings", () => {
    expect(bodyTags("# 一级标题\n## 二级标题\n")).toEqual([]);
  });

  it("only a single hash starts a tag", () => {
    // `##x` is neither a heading (no space) nor a tag: the second `#` is not a valid start.
    expect(bodyTags("##不是标题\n")).toEqual([]);
    expect(bodyTags("##不是标题 但 #是标签\n")).toEqual(["是标签"]);
  });

  it("supports hierarchy", () => {
    expect(bodyTags("见 #项目/前端/样式\n")).toEqual(["项目/前端/样式"]);
  });

  it("skips fenced code blocks", () => {
    const source = "正文 #真标签\n\n```js\n// #假标签\nconst a = 1;\n```\n\n尾部 #另一个\n";
    expect(bodyTags(source)).toEqual(["真标签", "另一个"]);
  });

  it("skips tilde fences and inline code", () => {
    expect(bodyTags("~~~\n#假\n~~~\n`#行内` 但 #真\n")).toEqual(["真"]);
  });

  it("ignores frontmatter", () => {
    expect(bodyTags("---\ntags: [fm]\n# 注释\n---\n正文 #正文标签\n")).toEqual(["正文标签"]);
  });

  it("ignores url fragments", () => {
    expect(bodyTags("见 https://example.com/a#frag\n")).toEqual([]);
  });

  it("handles punctuation right before the tag", () => {
    expect(bodyTags("（#括号内）以及，#逗号后\n")).toEqual(["括号内", "逗号后"]);
  });
});

describe("collectTags", () => {
  it("merges frontmatter and body without duplicates", () => {
    const source = "---\ntags: [项目, 归档]\n---\n\n#项目 和 #新标签\n";
    expect(collectTags(source)).toEqual(["项目", "归档", "新标签"]);
  });
});

describe("buildTagTree", () => {
  const perDoc = [
    ["项目/前端", "项目/后端"],
    ["项目/前端"],
    ["随笔"],
  ];

  it("counts documents, not occurrences", () => {
    const tree = buildTagTree(perDoc);
    const project = tree.find((node) => node.name === "项目")!;
    expect(project.count).toBe(2);
    expect(project.children.map((child) => `${child.name}:${child.count}`)).toEqual([
      "前端:2",
      "后端:1",
    ]);
  });

  it("sorts by count then name", () => {
    expect(buildTagTree(perDoc).map((node) => node.name)).toEqual(["项目", "随笔"]);
  });

  it("records depth for indentation", () => {
    const project = buildTagTree(perDoc).find((node) => node.name === "项目")!;
    expect(project.depth).toBe(0);
    expect(project.children[0].depth).toBe(1);
  });
});

describe("docsWithTag", () => {
  const index = new Map([
    ["a.md", ["项目/前端"]],
    ["b.md", ["项目/后端"]],
    ["c.md", ["随笔"]],
  ]);

  it("includes descendants", () => {
    expect([...docsWithTag(index, "项目")].sort()).toEqual(["a.md", "b.md"]);
  });

  it("matches an exact leaf", () => {
    expect([...docsWithTag(index, "项目/前端")]).toEqual(["a.md"]);
  });

  it("returns nothing for unknown tags", () => {
    expect(docsWithTag(index, "不存在").size).toBe(0);
  });
});
