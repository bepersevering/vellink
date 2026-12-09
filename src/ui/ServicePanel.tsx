/**
 * 官方插件配置与交互面板。
 * 刻意不静态 import 插件实现：只通过 runtime 的 Provider 贡献点拿到结构化服务，
 * 保持插件入口是独立 chunk（卸载插件时 UI 自动降级为「未安装」）。
 */
import { useEffect, useRef, useState } from "react";
import type { PluginRuntime } from "../core/plugin/runtime";
import { DEEPSEEK_DEFAULTS } from "../core/ai/provider";
import { t } from "../i18n";
import type { PromptTemplate } from "../core/ai/prompts";
import type { LibraryMatch } from "../core/ai/library-index";
import { SyncDialog } from "./SyncDialog";
import { useSyncFlow } from "./app/useSyncFlow";
import { ServiceGuide } from "./ServiceGuide";
import { PromptManager } from "./PromptManager";

interface AIConfig {
  baseUrl: string;
  model: string;
  account: string;
  embeddingModel?: string;
}
interface AIService {
  configured(): boolean;
  config(): (AIConfig & { hasKey: boolean }) | undefined;
  configure(config: AIConfig, apiKey: string): Promise<void>;
  hasKey(): Promise<boolean>;
  retrievalMode?: () => "semantic" | "lexical";
  reindex(): Promise<number>;
  ask(
    question: string,
    promptId?: string,
  ): Promise<{ answer: string; sources: Array<{ headings: string[]; score: number }> }>;
  askStream(
    question: string,
    onDelta: (delta: string) => void,
    signal?: AbortSignal,
    promptId?: string,
  ): Promise<{ answer: string; sources: Array<{ headings: string[]; score: number }> }>;
  appendToDocument(result: {
    answer: string;
    sources: Array<{ headings: string[]; score: number }>;
  }): void;
  listPrompts?(): PromptTemplate[];
  upsertPrompt?(prompt: PromptTemplate): PromptTemplate[];
  runPrompt?(
    promptId: string,
    slots: ReadonlyArray<{ name: string; value: string }>,
    onDelta: (delta: string) => void,
    signal?: AbortSignal,
  ): Promise<string>;
  summarize?(signal?: AbortSignal, promptId?: string): Promise<string>;
  inlineComplete?(
    prefix: string,
    onDelta: (delta: string) => void,
    signal?: AbortSignal,
    promptId?: string,
  ): Promise<string>;
  indexLibrary?(docs: readonly { id: string; title: string; source: string }[]): Promise<number>;
  askLibrary?(question: string, topK?: number): Promise<LibraryMatch[]>;
}
interface WebDavService {
  configured(): boolean;
  config(): { baseUrl: string; account: string; remotePath?: string } | undefined;
  configure(
    config: { baseUrl: string; account: string; remotePath?: string },
    secret: string,
  ): Promise<void>;
  sync(): Promise<{ actions: Array<{ type: string; path: string }>; pending: number }>;
}

interface Props {
  runtime: PluginRuntime | null;
  notify: (message: string) => void;
  /** Library snapshots for cross-document semantic search. */
  getLibraryDocs?: () => Array<{ id: string; title: string; source: string }>;
  onOpenMatch?: (docId: string, offset: number, length: number) => void;
  onDocsChanged?: () => void;
}

export function ServicePanel({
  runtime,
  notify,
  getLibraryDocs,
  onOpenMatch,
  onDocsChanged,
}: Props) {
  const [ai, setAI] = useState<AIService | null>(null);
  const [dav, setDav] = useState<WebDavService | null>(null);
  const [aiHasKey, setAiHasKey] = useState(false);
  const [baseUrl, setBaseUrl] = useState<string>(DEEPSEEK_DEFAULTS.baseUrl);
  const [model, setModel] = useState<string>(DEEPSEEK_DEFAULTS.model);
  const [embeddingModel, setEmbeddingModel] = useState<string>("");
  const [retrievalMode, setRetrievalMode] = useState<"semantic" | "lexical">("lexical");
  const [account, setAccount] = useState("default");
  const [apiKey, setApiKey] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<{ text: string; sources: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const askAbortRef = useRef<AbortController | null>(null);
  const [davUrl, setDavUrl] = useState("");
  const [davAccount, setDavAccount] = useState("");
  const [davPath, setDavPath] = useState("");
  const [davSecret, setDavSecret] = useState("");
  const [promptId, setPromptId] = useState("");
  const [promptRevision, setPromptRevision] = useState(0);
  const [completionPrefix, setCompletionPrefix] = useState("");
  const [completion, setCompletion] = useState("");
  const [summary, setSummary] = useState("");
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryMatches, setLibraryMatches] = useState<LibraryMatch[]>([]);

  const sync = useSyncFlow(
    runtime,
    () => getLibraryDocs?.() ?? [],
    () => onDocsChanged?.(),
  );

  useEffect(() => {
    if (!runtime) {
      setAI(null);
      setDav(null);
      return;
    }
    const aiValue = runtime.contribution<unknown>("providers", "ai-chat.provider")?.value;
    const davValue = runtime.contribution<unknown>("providers", "webdav.provider")?.value;
    setAI((aiValue as AIService) ?? null);
    setDav((davValue as WebDavService) ?? null);
    const aiConfig =
      typeof (aiValue as AIService | undefined)?.config === "function"
        ? (aiValue as AIService).config()
        : undefined;
    if (aiConfig) {
      setBaseUrl(aiConfig.baseUrl);
      setModel(aiConfig.model);
      setEmbeddingModel(aiConfig.embeddingModel ?? "");
      setRetrievalMode((aiValue as AIService).retrievalMode?.() ?? "lexical");
      setAccount(aiConfig.account);
      // hasKey in config() only reports "account exists"; ask the credential store for real.
      void (aiValue as AIService).hasKey().then(setAiHasKey);
    }
    const davConfig = (davValue as WebDavService | undefined)?.config?.();
    if (davConfig) {
      setDavUrl(davConfig.baseUrl);
      setDavAccount(davConfig.account);
      setDavPath(davConfig.remotePath ?? "");
    }
  }, [runtime]);

  const saveAI = async () => {
    if (!ai) return;
    try {
      await ai.configure(
        {
          baseUrl,
          model,
          account,
          ...(embeddingModel.trim() ? { embeddingModel: embeddingModel.trim() } : {}),
        },
        apiKey,
      );
      setApiKey("");
      // Read the real credential state instead of assuming the save succeeded.
      setAiHasKey(await ai.hasKey());
      setRetrievalMode(ai.retrievalMode?.() ?? "lexical");
      notify(t("service.ai.saved"));
    } catch (error) {
      notify(
        t("service.configFailed", {
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  };

  const ask = async () => {
    if (!ai || !question.trim()) return;
    setBusy(true);
    setAnswer({ text: "", sources: [] });
    // Streaming: the answer grows as deltas arrive; the abort controller backs the stop button.
    const controller = new AbortController();
    askAbortRef.current = controller;
    try {
      const result = await ai.askStream(
        question.trim(),
        (delta) =>
          setAnswer((prev) =>
            prev ? { ...prev, text: prev.text + delta } : { text: delta, sources: [] },
          ),
        controller.signal,
        promptId || undefined,
      );
      setAnswer({
        text: result.answer,
        sources: result.sources.map(
          (s) => `${s.headings.join(" > ") || t("service.ai.body")} · ${s.score.toFixed(2)}`,
        ),
      });
    } catch (error) {
      if ((error as Error)?.name === "AbortError") {
        notify(t("service.ai.stopped"));
      } else {
        notify(
          t("service.askFailed", {
            message: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    } finally {
      askAbortRef.current = null;
      setBusy(false);
    }
  };

  const stopAsk = () => {
    askAbortRef.current?.abort();
  };

  const writeBack = () => {
    if (!ai || !answer) return;
    ai.appendToDocument({ answer: answer.text, sources: [] });
    notify(t("service.ai.writeBackDone"));
  };

  const saveDav = async () => {
    if (!dav) return;
    try {
      await dav.configure(
        { baseUrl: davUrl, account: davAccount, remotePath: davPath || undefined },
        davSecret,
      );
      setDavSecret("");
      notify(t("service.dav.saved"));
    } catch (error) {
      notify(
        t("service.configFailed", {
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  };

  const syncNow = async () => {
    if (!dav) return;
    setBusy(true);
    try {
      const report = await dav.sync();
      notify(
        t("service.dav.syncReport", {
          uploads: report.actions.filter((a) => a.type === "upload").length,
          downloads: report.actions.filter((a) => a.type === "download").length,
          conflicts: report.actions.filter((a) => a.type === "conflict").length,
        }),
      );
    } catch (error) {
      notify(
        t("service.dav.syncFailed", {
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="service-panel">
      <section className="service-block">
        <div className="service-title">
          {t("service.ai.title")}
          <ServiceGuide kind="ai" />
        </div>
        {!ai ? (
          <div className="service-empty">{t("service.ai.notInstalled")}</div>
        ) : (
          <>
            <div className="service-fields">
              <input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                aria-label={t("service.ai.baseUrl")}
                placeholder={t("service.ai.baseUrlPlaceholder")}
              />
              <input
                value={model}
                onChange={(e) => setModel(e.target.value)}
                aria-label={t("service.ai.model")}
                placeholder={t("service.ai.modelPlaceholder")}
              />
              <input
                value={embeddingModel}
                onChange={(e) => setEmbeddingModel(e.target.value)}
                aria-label={t("service.ai.embeddingModel")}
                placeholder={t("service.ai.embeddingModelPlaceholder")}
              />
              <input
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                aria-label={t("service.ai.account")}
                placeholder={t("service.ai.accountPlaceholder")}
              />
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                aria-label={t("service.ai.key")}
                placeholder={aiHasKey ? t("service.ai.keySaved") : t("service.ai.key")}
              />
            </div>
            <div
              className={`service-retrieval ${retrievalMode === "semantic" ? "semantic" : "lexical"}`}
            >
              {retrievalMode === "semantic"
                ? t("service.ai.retrievalSemantic")
                : t("service.ai.retrievalLexical")}
            </div>
            <button className="service-btn" onClick={saveAI} disabled={busy}>
              {t("service.ai.save")}
            </button>
            <textarea
              className="service-question"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={t("service.ai.question")}
              aria-label={t("service.ai.questionLabel")}
            />
            <div className="service-actions">
              <button className="service-btn primary" onClick={ask} disabled={busy || !aiHasKey}>
                {busy ? t("service.ai.busy") : t("service.ai.ask")}
              </button>
              {busy && (
                <button className="service-btn" onClick={stopAsk}>
                  {t("service.ai.stop")}
                </button>
              )}
            </div>
            {(ai.listPrompts?.().length ?? 0) > 0 && (
              <div className="service-fields">
                <select
                  value={promptId}
                  onChange={(e) => setPromptId(e.target.value)}
                  aria-label={t("service.ai.prompt")}
                >
                  <option value="">{t("service.ai.promptDefault")}</option>
                  {ai
                    .listPrompts?.()
                    .filter((p) => !p.builtin)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                </select>
              </div>
            )}
            {ai.upsertPrompt && (
              <PromptManager
                // prompts live inside the plugin; the revision forces a fresh list after save.
                key={promptRevision}
                prompts={ai.listPrompts?.() ?? []}
                onSave={(prompt) => {
                  const next = ai.upsertPrompt?.(prompt) ?? [];
                  setPromptId(prompt.id || next[next.length - 1]?.id || "");
                  setPromptRevision((value) => value + 1);
                }}
              />
            )}
            {ai.inlineComplete && (
              <div className="service-fields">
                <textarea
                  value={completionPrefix}
                  onChange={(event) => setCompletionPrefix(event.target.value)}
                  aria-label={t("service.ai.completionPrefix")}
                  placeholder={t("service.ai.completionPrefix")}
                />
                <button
                  className="service-btn"
                  disabled={busy || !aiHasKey || !completionPrefix.trim()}
                  onClick={async () => {
                    setBusy(true);
                    setCompletion("");
                    try {
                      const text = await ai.inlineComplete?.(
                        completionPrefix.trim(),
                        (delta) => setCompletion((prev) => prev + delta),
                        undefined,
                        promptId || undefined,
                      );
                      setCompletion(text ?? "");
                    } catch (error) {
                      notify(
                        t("service.askFailed", {
                          message: error instanceof Error ? error.message : String(error),
                        }),
                      );
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {t("service.ai.complete")}
                </button>
                {completion && (
                  <button
                    className="service-btn primary"
                    onClick={() => {
                      ai.appendToDocument({ answer: completion, sources: [] });
                      setCompletion("");
                    }}
                  >
                    {t("service.ai.completionAppend")}
                  </button>
                )}
              </div>
            )}
            {completion && <div className="service-answer">{completion}</div>}
            <div className="service-actions">
              <button
                className="service-btn"
                disabled={busy || !aiHasKey}
                onClick={async () => {
                  setBusy(true);
                  try {
                    setSummary((await ai.summarize?.(undefined, promptId || undefined)) ?? "");
                  } catch (error) {
                    notify(
                      t("service.askFailed", {
                        message: error instanceof Error ? error.message : String(error),
                      }),
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t("service.ai.summarize")}
              </button>
            </div>
            {summary && <div className="service-answer">{summary}</div>}

            <div className="service-fields">
              <input
                value={libraryQuery}
                onChange={(e) => setLibraryQuery(e.target.value)}
                aria-label={t("service.ai.libraryQuery")}
                placeholder={t("service.ai.libraryQuery")}
              />
              <button
                className="service-btn"
                disabled={busy || !aiHasKey || !libraryQuery.trim()}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const docs = getLibraryDocs?.() ?? [];
                    await ai.indexLibrary?.(docs);
                    setLibraryMatches((await ai.askLibrary?.(libraryQuery.trim(), 6)) ?? []);
                  } catch (error) {
                    notify(
                      t("service.askFailed", {
                        message: error instanceof Error ? error.message : String(error),
                      }),
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t("service.ai.searchLibrary")}
              </button>
            </div>
            {libraryMatches.length > 0 && (
              <div className="service-answer">
                {libraryMatches.map((match, index) => (
                  <button
                    key={`${match.docId}-${match.chunkId}-${index}`}
                    className="library-match"
                    onClick={() => onOpenMatch?.(match.docId, match.start, match.text.length)}
                  >
                    <strong>{match.title}</strong> · {match.score.toFixed(2)}
                    <span>{match.text.slice(0, 120)}</span>
                  </button>
                ))}
              </div>
            )}

            {answer && (
              <div className="service-answer">
                <div className="service-label">{t("service.ai.answer")}</div>
                <div>{answer.text}</div>
                {answer.sources.length > 0 && (
                  <div className="service-sources">
                    {t("service.ai.sources", { sources: answer.sources.join("; ") })}
                  </div>
                )}
                <button className="service-btn" onClick={writeBack}>
                  {t("service.ai.writeBack")}
                </button>
              </div>
            )}
          </>
        )}
      </section>

      <section className="service-block">
        <div className="service-title">
          {t("service.dav.title")}
          <ServiceGuide kind="dav" />
        </div>
        {!dav ? (
          <div className="service-empty">{t("service.dav.notInstalled")}</div>
        ) : (
          <>
            <div className="service-fields">
              <input
                value={davUrl}
                onChange={(e) => setDavUrl(e.target.value)}
                aria-label={t("service.dav.url")}
                placeholder="https://dav.example.com"
              />
              <input
                value={davAccount}
                onChange={(e) => setDavAccount(e.target.value)}
                aria-label={t("service.dav.account")}
                placeholder={t("service.dav.accountPlaceholder")}
              />
              <input
                value={davPath}
                onChange={(e) => setDavPath(e.target.value)}
                aria-label={t("service.dav.remotePath")}
                placeholder={t("service.dav.remotePathPlaceholder")}
              />
              <input
                type="password"
                value={davSecret}
                onChange={(e) => setDavSecret(e.target.value)}
                aria-label={t("service.dav.secret")}
                placeholder={t("service.dav.secretPlaceholder")}
              />
            </div>
            <div className="service-actions">
              <button className="service-btn" onClick={sync.openSync} disabled={!dav.configured()}>
                {t("service.sync.open")}
              </button>
              <button className="service-btn" onClick={saveDav} disabled={busy}>
                {t("service.dav.save")}
              </button>
              <button
                className="service-btn primary"
                onClick={syncNow}
                disabled={busy || !dav.configured()}
              >
                {busy ? t("service.ai.busy") : t("service.dav.syncNow")}
              </button>
            </div>
            <div className="service-note">{t("service.dav.note")}</div>
          </>
        )}
      </section>
      <SyncDialog
        open={sync.syncOpen}
        service={sync.syncService}
        docs={sync.syncDocs}
        onClose={sync.closeSync}
        onNotify={notify}
        onRefresh={sync.syncRefresh}
      />
    </div>
  );
}
