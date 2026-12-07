/**
 * First-run seed documents.
 *
 * Two documents, both written for a new writer rather than for the implementation:
 * the first is a three-step start (type / switch view / export); the second is a sample that
 * shows what export fidelity means. No source-map or parser code in either — the architecture
 * belongs in the docs, not in the first thing a person reads.
 *
 * This module is an arch leaf: it takes a locale id as a plain string and never imports i18n.
 * Locales without a dedicated seed fall back to English.
 */

import type { WorkspaceDoc } from "./workspace";

interface SeedCopy {
  welcomeTitle: string;
  welcome: string;
  sampleTitle: string;
  sample: string;
}

const EN: SeedCopy = {
  welcomeTitle: "Welcome to Vellink",
  welcome: `# Welcome to Vellink

A quiet Markdown editor. Write in the moment, switch views without losing your place, and export to the format your reader needs.

## Start in three steps

1. **Just type.** Markdown shortcuts work as you write: \`# \` makes a heading, \`- \` a list, \`**bold**\` bold.
2. **Switch views.** Cmd/Ctrl + 1 shows the source, Cmd/Ctrl + 2 returns to the visual view. Your cursor stays where you left it.
3. **Export.** Cmd/Ctrl + E offers Markdown, HTML, PDF, Word, EPUB and more. Selections export on their own.

## Where things live

- Your notes are plain \`.md\` files in a folder you choose — no database, no lock-in.
- Renaming a heading renames the file after a short pause.
- Deleted files go to \`.vellink-trash\`, so you can get them back.

> Press Cmd/Ctrl + P for the command palette. Type \`>\` to see advanced tools.

Open the second note for a sample of what exports look like.
`,
  sampleTitle: "Export fidelity sample",
  sample: `# Export fidelity sample

This note exists to be exported. Open the export dialog (Cmd/Ctrl + E) and compare the result with the original — every element below should survive.

## Inline formatting

**Bold**, *italic*, ~~strikethrough~~, ==highlight==, \`inline code\`, and a [link](https://example.com).

## A table

| Item | Qty | Note |
| :--- | ---: | :---: |
| Pencil | 3 | with eraser |
| Paper | 12 | A4 |

## Math

Inline: $E = mc^2$. Display:

$$
\\int_0^1 x^2\\,dx = \\frac{1}{3}
$$

## Footnote

A claim with a source[^1].

[^1]: The footnote text is written once and numbered in export.

## Code

\`\`\`ts
const { ir } = parseMarkdown({ source });
\`\`\`

> The point of a writing tool is not the editor. It is the document that leaves it intact.
`,
};

const ZH: SeedCopy = {
  welcomeTitle: "欢迎使用 Vellink",
  welcome: `# 欢迎使用 Vellink

一个安静的 Markdown 编辑器。专注写下想法，切换视图不丢位置，导出成读者需要的格式。

## 三步开始

1. **直接打字。** Markdown 快捷输入随写随成型：\`# \` 变标题，\`- \` 变列表，\`**粗体**\` 变粗体。
2. **切换视图。** Cmd/Ctrl + 1 看源码，Cmd/Ctrl + 2 回到可视化视图。光标留在原处。
3. **导出。** Cmd/Ctrl + E 提供 Markdown、HTML、PDF、Word、EPUB 等格式；选中内容可单独导出。

## 文件放在哪里

- 笔记就是你选定文件夹里的 \`.md\` 文件——没有数据库，不锁定。
- 改标题后文件名会自动跟随。
- 删除的文件进 \`.vellink-trash\`，还能找回来。

> 按 Cmd/Ctrl + P 打开命令面板，输入 \`>\` 可查看高级工具。

打开第二篇笔记，看看导出效果的样子。
`,
  sampleTitle: "导出保真样张",
  sample: `# 导出保真样张

这篇笔记是用来导出的。打开导出对话框（Cmd/Ctrl + E），把结果和原文对照——下面的每个元素都应该保留下来。

## 行内格式

**粗体**、*斜体*、~~删除线~~、==高亮==、\`行内代码\`，以及一个[链接](https://example.com)。

## 表格

| 项目 | 数量 | 备注 |
| :--- | ---: | :---: |
| 铅笔 | 3 | 带橡皮 |
| 纸 | 12 | A4 |

## 公式

行内：$E = mc^2$。独立成段：

$$
\\int_0^1 x^2\\,dx = \\frac{1}{3}
$$

## 脚注

一句带出处的话[^1]。

[^1]: 脚注只写一次，导出时自动编号。

## 代码

\`\`\`ts
const { ir } = parseMarkdown({ source });
\`\`\`

> 写作工具的价值不在编辑器本身，而在于文档离开它时依然完整。
`,
};

function copyFor(locale: string | undefined): SeedCopy {
  return locale === "zh-CN" ? ZH : EN;
}

/**
 * First-run documents. `idFor` binds ids to disk paths on the file backend; without it the
 * browser backend gets in-memory ids.
 */
export function seedDocuments(
  now: number,
  idFor: (title: string, index: number) => string = defaultSeedId,
  locale?: string,
): WorkspaceDoc[] {
  const copy = copyFor(locale);
  return [
    {
      id: idFor(copy.welcomeTitle, 0),
      title: copy.welcomeTitle,
      source: copy.welcome,
      savedSource: copy.welcome,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: idFor(copy.sampleTitle, 1),
      title: copy.sampleTitle,
      source: copy.sample,
      savedSource: copy.sample,
      createdAt: now - 1000,
      updatedAt: now - 1000,
    },
  ];
}

function defaultSeedId(_title: string, index: number): string {
  return index === 0 ? "seed-welcome" : "seed-guide";
}

/** Fallback document for an empty workspace. */
export function fallbackDocument(
  now: number,
  id = "doc-fallback",
  title = "Untitled",
): WorkspaceDoc {
  const source = `# ${title}\n\n`;
  return {
    id,
    title,
    source,
    savedSource: source,
    createdAt: now,
    updatedAt: now,
  };
}
