/**
 * AIProvider — OpenAI 兼容的聊天接口抽象。
 *
 * 约束：
 * 1. Key 由调用方从凭据仓库取出后临时传入，Provider 不持久化、不打印。
 * 2. 只依赖 fetch，DeepSeek / OpenAI / 本地 Ollama 都能用同一实现。
 * 3. 插件拿到的是 Provider 接口，不是具体厂商 SDK，模型可替换。
 */

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface AIProvider {
  readonly id: string;
  chat(messages: ChatMessage[], options?: ChatOptions): Promise<string>;
  /**
   * Streaming chat: calls `onDelta` with each text chunk as it arrives and resolves with the
   * full text. Falls back to plain `chat` when the server does not support SSE streaming.
   */
  chatStream(
    messages: ChatMessage[],
    options: ChatOptions & { onDelta?: (delta: string) => void },
  ): Promise<string>;
}

export interface OpenAICompatConfig {
  id?: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string } }>;
  error?: { message?: string };
}

interface StreamChunk {
  choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
  error?: { message?: string };
}

/**
 * Extract text from one SSE `data:` payload.
 * Returns the delta text, or null for keep-alive comments / `[DONE]` / empty deltas.
 * Exported for tests — SSE framing is fiddly and worth covering directly.
 */
export function parseStreamChunk(payload: string): string | null {
  if (payload === "[DONE]") return null;
  if (!payload.trim()) return null;
  let parsed: StreamChunk;
  try {
    parsed = JSON.parse(payload) as StreamChunk;
  } catch {
    return null; // tolerate partial/keep-alive garbage rather than killing the stream
  }
  if (parsed.error) throw new Error(`AI 服务返回错误: ${parsed.error.message ?? "未知错误"}`);
  return parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content ?? null;
}

export class OpenAICompatProvider implements AIProvider {
  readonly id: string;
  private readonly endpoint: string;
  private readonly config: OpenAICompatConfig;
  private readonly doFetch: typeof fetch;

  constructor(config: OpenAICompatConfig) {
    if (!config.apiKey) throw new Error("AI API Key 不能为空");
    this.config = config;
    this.id = config.id ?? "openai-compatible";
    this.endpoint = `${config.baseUrl.replace(/\/$/, "")}/chat/completions`;
    this.doFetch = config.fetch ?? fetch;
  }

  async chat(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    const response = await this.doFetch(this.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify({
        model: this.config.model,
        messages,
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
        ...(options.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
      }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const data = (await response.json()) as ChatCompletionResponse;
    if (!response.ok)
      throw new Error(`AI 服务返回 ${response.status}: ${data.error?.message ?? "未知错误"}`);
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error("AI 服务返回空内容");
    return content;
  }

  async chatStream(
    messages: ChatMessage[],
    options: ChatOptions & { onDelta?: (delta: string) => void } = {},
  ): Promise<string> {
    const response = await this.doFetch(this.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify({
        model: this.config.model,
        messages,
        stream: true,
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
        ...(options.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
      }),
      ...(options.signal ? { signal: options.signal } : {}),
    });

    // Server refused or ignored `stream: true`: fall back to the plain chat path.
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok || !contentType.includes("text/event-stream")) {
      const data = (await response.json().catch(() => ({}))) as ChatCompletionResponse;
      if (!response.ok)
        throw new Error(`AI 服务返回 ${response.status}: ${data.error?.message ?? "未知错误"}`);
      const content = data.choices?.[0]?.message?.content;
      if (content) {
        options.onDelta?.(content);
        return content;
      }
      // 200 but no usable body: nothing to stream, be honest about it.
      throw new Error("AI 服务返回空内容");
    }

    if (!response.body) throw new Error("AI 服务返回空响应体");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        // SSE events are separated by blank lines; payloads start with "data: ".
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const event = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          for (const line of event.split("\n")) {
            if (!line.startsWith("data:")) continue;
            const delta = parseStreamChunk(line.slice(5).trim());
            if (delta) {
              full += delta;
              options.onDelta?.(delta);
            }
          }
          boundary = buffer.indexOf("\n\n");
        }
      }
      // Flush any trailing event not terminated by a blank line.
      for (const line of buffer.split("\n")) {
        if (!line.startsWith("data:")) continue;
        const delta = parseStreamChunk(line.slice(5).trim());
        if (delta) {
          full += delta;
          options.onDelta?.(delta);
        }
      }
    } finally {
      reader.releaseLock();
    }
    if (!full) throw new Error("AI 服务返回空内容");
    return full;
  }
}

/** 默认 DeepSeek 配置；Key 仍需用户配置，绝不硬编码。 */
export const DEEPSEEK_DEFAULTS = {
  baseUrl: "https://api.deepseek.com",
  model: "deepseek-flash",
} as const;
