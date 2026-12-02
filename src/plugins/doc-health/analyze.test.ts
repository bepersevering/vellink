import { describe, expect, it } from "vitest";
import { analyzeDocument, summarizeHealth } from "./analyze";

const SOURCE = [
  "# 标题",
  "## 标题",
  "## Other",
  "- [ ] 待办",
  "- [x] 完成",
  "[链接](https://example.test) ![图片](img.png)",
  "x".repeat(201),
].join("\n");

describe("analyzeDocument", () => {
  it("counts headings, tasks, links, images and long lines", () => {
    const health = analyzeDocument(SOURCE);
    expect(health.headings).toBe(3);
    expect(health.byLevel).toEqual({ "1": 1, "2": 2 });
    expect(health.tasksOpen).toBe(1);
    expect(health.tasksDone).toBe(1);
    expect(health.links).toBe(1);
    expect(health.images).toBe(1);
    expect(health.longLines).toBe(1);
    expect(health.lines).toBe(7);
    expect(health.chars).toBe(SOURCE.replace(/\s/g, "").length);
  });

  it("reports duplicate headings case-insensitively", () => {
    const health = analyzeDocument("# Alpha\n## alpha\n### Beta");
    expect(health.duplicateHeadings).toEqual(["alpha"]);
    expect(analyzeDocument("# Alpha\n## Beta").duplicateHeadings).toEqual([]);
  });

  it("ignores headings and tasks inside fenced code when counting structure", () => {
    const health = analyzeDocument("```md\n# Not a heading\n- [ ] Not a task\n```\n");
    expect(health.headings).toBe(0);
    expect(health.tasksOpen).toBe(0);
  });

  it("formats a one-line summary for the command toast", () => {
    const summary = summarizeHealth(analyzeDocument(SOURCE));
    expect(summary).toContain("待办 1/1");
    expect(summary).toContain("重复标题 1");
    expect(summary).toContain("1 图片");
  });
});
