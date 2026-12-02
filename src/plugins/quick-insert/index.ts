/**
 * 常用插件：快捷插入。
 *
 * 所有插入都通过 ctx.documents.apply 写入，与手动编辑共用唯一撤销栈；模块本身不持有文档引用。
 */
import { parseMarkdown } from "../../core/parser/markdown";
import type { PluginContext, PluginModule } from "../../core/plugin/runtime";
import {
  appendBlocks,
  codeFence,
  formatDateTime,
  journalHeading,
  TABLE_TEMPLATE,
  TASKS_TEMPLATE,
} from "./insert";

function insert(ctx: PluginContext, blocks: readonly string[], what: string): boolean {
  const doc = ctx.documents.getDocument();
  const source = appendBlocks(doc.source, blocks);
  if (source === doc.source) {
    ctx.notify("没有可插入的内容");
    return false;
  }
  ctx.documents.apply([
    {
      type: "replaceDocument",
      children: parseMarkdown({ source }).ir.children,
      source,
    },
  ]);
  ctx.notify(`${what}已插入`);
  return true;
}

const plugin: PluginModule = {
  commands: {
    today: (ctx) => insert(ctx, [journalHeading(new Date()), "- [ ] "], "今日标题"),
    datetime: (ctx) => insert(ctx, [formatDateTime(new Date())], "日期时间"),
    tasks: (ctx) => insert(ctx, [TASKS_TEMPLATE], "待办清单"),
    table: (ctx) => insert(ctx, [TABLE_TEMPLATE], "表格"),
    code: (ctx) => insert(ctx, [codeFence()], "代码块"),
  },
};

export default plugin;
