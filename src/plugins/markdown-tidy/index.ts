/**
 * 常用插件：排版清理。
 *
 * 先算出新 source，再一次性 replaceDocument：整篇清理是一次撤销，不会在撤销栈里堆 N 次改动。
 */
import { parseMarkdown } from "../../core/parser/markdown";
import type { PluginModule } from "../../core/plugin/runtime";
import { tidyMarkdown } from "./tidy";

const plugin: PluginModule = {
  commands: {
    clean(ctx) {
      const doc = ctx.documents.getDocument();
      const result = tidyMarkdown(doc.source);
      if (!result.changed) {
        ctx.notify("文档已经很整洁，无需修改");
        return false;
      }
      ctx.documents.apply([
        {
          type: "replaceDocument",
          children: parseMarkdown({ source: result.source }).ir.children,
          source: result.source,
        },
      ]);
      ctx.notify(
        `已清理 ${result.trimmedLines} 行行尾空格、${result.collapsedBlanks} 个多余空行（可撤销）`,
      );
      return true;
    },
  },
};

export default plugin;
