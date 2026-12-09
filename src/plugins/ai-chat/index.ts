/**
 * 官方 AI 问答插件 — 索引当前文档，检索相关块，调用 OpenAI 兼容模型。
 *
 * Key 存 CredentialStore（Tauri 打包后是 OS 密钥链），配置存插件私有 storage。
 * 回答写回走 ctx.documents.apply，与编辑器共用唯一撤销栈。
 */
import type { PluginContext, PluginModule } from "../../core/plugin/runtime";
import { OpenAICompatProvider, type AIProvider, type ChatMessage } from "../../core/ai/provider";
import { OpenAIEmbeddingProvider } from "../../core/ai/embedding";
import {
  createHybridEmbedder,
  type HybridEmbedder,
  type RetrievalMode,
} from "../../core/ai/hybrid-embed";
import { MemoryVectorStore, hashEmbed, indexChunks, type VectorStore } from "../../core/ai/vector";
import { parseMarkdown } from "../../core/parser/markdown";
import {
  BUILTIN_PROMPTS,
  allPrompts,
  loadPrompts,
  renderPrompt,
  savePrompts,
  upsertPrompt,
  type PromptTemplate,
} from "../../core/ai/prompts";
import { planSummary, reduceInput } from "../../core/ai/summarize";
import { LibraryIndex, type LibraryDoc, type LibraryMatch } from "../../core/ai/library-index";
import { chunkDocument } from "../../core/ai/chunk";

export interface AIConfig {
  baseUrl: string;
  model: string;
  account: string;
  /**
   * Embedding model name. When present, retrieval uses real semantic vectors from the same
   * OpenAI-compatible endpoint; when absent, retrieval is lexical hashing only.
   */
  embeddingModel?: string;
}

export interface AskResult {
  answer: string;
  sources: Array<{ text: string; headings: string[]; score: number }>;
}

export interface AIService {
  id: "ai-chat.provider";
  configured(): boolean;
  config(): (AIConfig & { hasKey: boolean }) | undefined;
  /** Real key presence, read from the credential store (not inferred from account). */
  hasKey(): Promise<boolean>;
  /** Whether retrieval currently uses a real embedding model or local lexical hashing. */
  retrievalMode(): RetrievalMode;
  configure(config: AIConfig, apiKey: string): Promise<void>;
  reindex(): Promise<number>;
  ask(question: string, promptId?: string): Promise<AskResult>;
  /**
   * Streaming variant of ask(): onDelta fires per text chunk for progressive rendering.
   * Same retrieval + answer pipeline as ask().
   */
  askStream(
    question: string,
    onDelta: (delta: string) => void,
    signal?: AbortSignal,
    promptId?: string,
  ): Promise<AskResult>;
  appendToDocument(result: AskResult): void;
  /**
   * Editor-integration ops: transform a text selection via the configured model.
   * The host owns selection access and applying the result; the plugin owns prompting.
   * `signal` lets the host cancel a long request.
   */
  editAction(
    kind: "continue" | "polish" | "translate",
    text: string,
    onDelta: (delta: string) => void,
    signal?: AbortSignal,
  ): Promise<string>;
  /** G15: custom prompt templates, map/reduce summary, library retrieval and inline completion. */
  listPrompts(): PromptTemplate[];
  upsertPrompt(prompt: PromptTemplate): PromptTemplate[];
  /** Render a saved template with free-form slots and stream the result. */
  runPrompt(
    promptId: string,
    slots: ReadonlyArray<{ name: string; value: string }>,
    onDelta: (delta: string) => void,
    signal?: AbortSignal,
  ): Promise<string>;
  summarize(signal?: AbortSignal, promptId?: string): Promise<string>;
  indexLibrary(docs: readonly LibraryDoc[]): Promise<number>;
  askLibrary(question: string, topK?: number): Promise<LibraryMatch[]>;
  inlineComplete(
    prefix: string,
    onDelta: (delta: string) => void,
    signal?: AbortSignal,
    promptId?: string,
  ): Promise<string>;
}

const SERVICE = "vellink:ai";
const CONFIG_KEY = "config";

function createService(ctx: PluginContext): AIService {
  let store: VectorStore = new MemoryVectorStore();
  let library = new LibraryIndex();
  let prompts = loadPrompts();
  let provider: AIProvider | undefined;
  let hybrid: HybridEmbedder | undefined;
  let indexedVersion = -1;

  const readConfig = () => ctx.storage.get<AIConfig>(CONFIG_KEY);

  const rebuildProvider = async () => {
    const config = readConfig();
    if (!config) {
      provider = undefined;
      return;
    }
    const credential = await ctx.credentials.get(SERVICE, config.account);
    if (!credential) {
      provider = undefined;
      return;
    }
    provider = new OpenAICompatProvider({
      id: "ai-chat",
      baseUrl: config.baseUrl,
      model: config.model,
      apiKey: credential.secret,
      fetch: (input, init) => ctx.net.fetch(input, init),
    });

    let embeddingProvider: OpenAIEmbeddingProvider | undefined;
    if (config.embeddingModel) {
      embeddingProvider = new OpenAIEmbeddingProvider({
        baseUrl: config.baseUrl,
        model: config.embeddingModel,
        apiKey: credential.secret,
        fetch: (input, init) => ctx.net.fetch(input, init),
      });
    }
    const nextHybrid = await createHybridEmbedder({
      provider: embeddingProvider,
      onFallback: (reason) => ctx.log(`Semantic retrieval unavailable: ${reason}`),
    });
    // A vector store cannot mix 256-dim hashes with 1536-dim embeddings. Changing mode or
    // model means throwing away both indices; the next ask/reindex rebuilds them.
    if (!hybrid || hybrid.dimensions !== nextHybrid.dimensions || hybrid.mode !== nextHybrid.mode) {
      store = new MemoryVectorStore(nextHybrid.dimensions);
      library = new LibraryIndex(store, nextHybrid.embedder, nextHybrid);
      indexedVersion = -1;
    }
    hybrid = nextHybrid;
  };
  void rebuildProvider();

  const reindex = async (): Promise<number> => {
    const doc = ctx.documents.getDocument();
    const chunks = chunkDocument(doc);
    await indexChunks(store, chunks, hybrid?.embedder ?? hashEmbed, hybrid);
    indexedVersion = doc.version;
    return chunks.length;
  };

  /** Resolve a saved template by id; unknown ids fall back to the built-in ask template. */
  const templateFor = (id?: string) =>
    allPrompts(prompts).find((p) => p.id === id) ?? BUILTIN_PROMPTS[0];

  const requireProvider = async () => {
    if (!provider) await rebuildProvider();
    if (!provider) throw new Error("尚未配置 AI 模型与 Key");
    return provider;
  };

  return {
    id: "ai-chat.provider",
    configured: () => Boolean(readConfig()),
    config: () => {
      const config = readConfig();
      return config ? { ...config, hasKey: Boolean(config.account) } : undefined;
    },
    async hasKey() {
      const config = readConfig();
      if (!config?.account) return false;
      return Boolean(await ctx.credentials.get(SERVICE, config.account));
    },
    retrievalMode() {
      return hybrid?.mode ?? "lexical";
    },
    async configure(config, apiKey) {
      if (!/^https?:\/\//.test(config.baseUrl)) throw new Error("接口地址必须是 http(s) URL");
      if (!config.model || !config.account) throw new Error("模型与账号不能为空");
      // An empty key means "keep the one already stored for this account" — the field's
      // placeholder promises exactly that. On first save there is nothing to keep.
      const existing = apiKey ? undefined : await ctx.credentials.get(SERVICE, config.account);
      if (!apiKey && !existing) throw new Error("API Key 不能为空");
      ctx.storage.set(CONFIG_KEY, config);
      await ctx.credentials.set(SERVICE, config.account, {
        username: config.account,
        secret: apiKey || existing!.secret,
      });
      await rebuildProvider();
      ctx.notify("AI 配置已保存");
    },
    reindex,
    async ask(question, promptId) {
      if (!provider) throw new Error("尚未配置 AI 模型与 Key");
      const doc = ctx.documents.getDocument();
      if (indexedVersion !== doc.version || store.size() === 0) await reindex();

      const matches = (
        await store.query(await (hybrid?.embedder ?? hashEmbed)(question), 4)
      ).filter((match) => match.score > 0.02);
      const sources = matches.map((match) => ({
        text: match.text,
        headings: (match.metadata?.headings as string[] | undefined) ?? [],
        score: match.score,
      }));
      const context = sources.length
        ? sources.map((s) => `[${s.headings.join(" > ") || "正文"}]\n${s.text}`).join("\n\n")
        : "（未召回相关内容）";

      const template = templateFor(promptId);
      const prompt = renderPrompt(template, [
        { name: "context", value: context },
        { name: "question", value: question },
        { name: "text", value: question },
      ]);
      const messages: ChatMessage[] = [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ];
      const answer = await provider.chat(messages, { temperature: 0.2 });
      return { answer, sources };
    },
    async askStream(question, onDelta, signal, promptId) {
      if (!provider) throw new Error("尚未配置 AI 模型与 Key");
      const doc = ctx.documents.getDocument();
      if (indexedVersion !== doc.version || store.size() === 0) await reindex();

      const matches = (
        await store.query(await (hybrid?.embedder ?? hashEmbed)(question), 4)
      ).filter((match) => match.score > 0.02);
      const sources = matches.map((match) => ({
        text: match.text,
        headings: (match.metadata?.headings as string[] | undefined) ?? [],
        score: match.score,
      }));
      const context = sources.length
        ? sources.map((s) => `[${s.headings.join(" > ") || "正文"}]\n${s.text}`).join("\n\n")
        : "（未召回相关内容）";

      const template = templateFor(promptId);
      const prompt = renderPrompt(template, [
        { name: "context", value: context },
        { name: "question", value: question },
        { name: "text", value: question },
      ]);
      const messages: ChatMessage[] = [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ];
      const answer = await provider.chatStream(messages, {
        temperature: 0.2,
        onDelta,
        signal,
      });
      return { answer, sources };
    },
    async editAction(kind, text, onDelta, signal) {
      if (!provider) throw new Error("尚未配置 AI 模型与 Key");
      const prompts: Record<typeof kind, { system: string; user: string }> = {
        continue: {
          system:
            "你是写作助手。根据给定文本自然续写，保持语言、语气与格式一致。直接输出续写内容，不要重复原文，不要解释。",
          user: text,
        },
        polish: {
          system:
            "你是文字编辑。润色给定文本：修正语病、让表达更流畅专业，保持原意与 Markdown 结构不变。直接输出润色后的全文，不要解释。",
          user: text,
        },
        translate: {
          system:
            "你是翻译。把给定文本翻译成另一种语言：中文译英文，其他语言译中文。保持 Markdown 结构不变。直接输出译文，不要解释。",
          user: text,
        },
      };
      const { system, user } = prompts[kind];
      return provider.chatStream(
        [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        { temperature: 0.4, onDelta, signal },
      );
    },
    listPrompts: () => allPrompts(prompts),
    upsertPrompt(prompt) {
      prompts = upsertPrompt(prompts, prompt);
      savePrompts(prompts);
      return allPrompts(prompts);
    },
    async runPrompt(promptId, slots, onDelta, signal) {
      const model = await requireProvider();
      const template = templateFor(promptId);
      const prompt = renderPrompt(template, slots);
      return model.chatStream(
        [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ],
        { temperature: 0.4, onDelta, signal },
      );
    },
    async summarize(signal, promptId) {
      const model = await requireProvider();
      const doc = ctx.documents.getDocument();
      const calls = planSummary(chunkDocument(doc));
      if (calls.length === 0) return "";
      const template = promptId
        ? templateFor(promptId)
        : BUILTIN_PROMPTS.find((p) => p.id === "builtin.summary")!;
      const partials: string[] = [];
      for (const call of calls) {
        const prompt = renderPrompt(template, [{ name: "text", value: call.text }]);
        partials.push(
          (
            await model.chat(
              [
                { role: "system", content: prompt.system },
                { role: "user", content: prompt.user },
              ],
              { temperature: 0.2, signal },
            )
          ).trim(),
        );
      }
      if (partials.length === 1) return partials[0];
      const reduced = renderPrompt(template, [{ name: "text", value: reduceInput(partials) }]);
      return model.chat(
        [
          {
            role: "system",
            content: `${reduced.system} Merge the partial summaries into one coherent summary.`,
          },
          { role: "user", content: reduced.user },
        ],
        { temperature: 0.2, signal },
      );
    },
    async indexLibrary(docs) {
      for (const doc of docs) {
        const parsed = parseMarkdown({ source: doc.source ?? "" }).ir;
        await library.upsert({
          id: doc.id,
          title: doc.title,
          chunks: chunkDocument(parsed),
        });
      }
      return library.documentCount;
    },
    async askLibrary(question, topK = 8) {
      if (library.documentCount === 0) {
        const doc = ctx.documents.getDocument();
        await library.upsert({
          id: "current",
          title: "Current document",
          chunks: chunkDocument(doc),
        });
      }
      return library.search(question, topK);
    },
    async inlineComplete(prefix, onDelta, signal, promptId) {
      const model = await requireProvider();
      const template = promptId
        ? templateFor(promptId)
        : BUILTIN_PROMPTS.find((p) => p.id === "builtin.continue")!;
      const prompt = renderPrompt(template, [{ name: "text", value: prefix }]);
      return model.chatStream(
        [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ],
        { temperature: 0.4, onDelta, signal },
      );
    },
    appendToDocument(result) {
      const doc = ctx.documents.getDocument();
      const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
      const citations = result.sources
        .map(
          (source) =>
            `- ${source.headings.join(" > ") || "正文"}（相似度 ${source.score.toFixed(2)}）`,
        )
        .join("\n");
      const section = `\n\n## AI 问答 · ${stamp}\n\n**问题**\n\n${result.answer}\n\n**引用**\n\n${citations || "无"}\n`;
      const newSource = `${doc.source.trimEnd()}${section}`;
      ctx.documents.apply([
        {
          type: "replaceDocument",
          children: parseMarkdown({ source: newSource }).ir.children,
          source: newSource,
        },
      ]);
      indexedVersion = -1;
    },
  };
}

let service: AIService | undefined;

const plugin: PluginModule = {
  activate(ctx) {
    service = createService(ctx);
    ctx.contributions.register("providers", "ai-chat.provider", service);
  },
  commands: {
    configure(ctx) {
      ctx.notify("请在右侧「AI 助手」填写接口地址、模型与 Key");
      return Boolean(service?.configured());
    },
    async reindex(ctx) {
      if (!service?.configured()) {
        ctx.notify("尚未配置 AI 模型");
        return false;
      }
      const count = await service.reindex();
      ctx.notify(`索引完成：${count} 个片段`);
      return true;
    },
  },
};

export default plugin;
