/**
 * 常用插件：文档体检。
 *
 * 只读插件：通过 provider 贡献点暴露分析能力，命令本身只提示结果，不改动文档。
 */
import type { PluginModule } from "../../core/plugin/runtime";
import { analyzeDocument, summarizeHealth, type DocHealth } from "./analyze";

export interface DocHealthService {
  id: "doc-health.analyzer";
  analyze(source: string): DocHealth;
  current(): DocHealth;
}

const plugin: PluginModule = {
  activate(ctx) {
    const service: DocHealthService = {
      id: "doc-health.analyzer",
      analyze: analyzeDocument,
      current: () => analyzeDocument(ctx.documents.getDocument().source),
    };
    ctx.contributions.register("providers", service.id, service);
  },
  commands: {
    check(ctx) {
      const health = analyzeDocument(ctx.documents.getDocument().source);
      ctx.notify(summarizeHealth(health));
      return true;
    },
  },
};

export default plugin;
