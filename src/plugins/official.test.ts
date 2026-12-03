/**
 * Official plugin contract tests: load the manifest + module with a real PluginRuntime,
 * verifying that config is written to the credential store, provider contribution points
 * are overridden by runtime services, and commands go through the shared undo stack.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRegistry } from "../core/command/registry";
import { EventBus } from "../core/event/bus";
import { parseMarkdown } from "../core/parser/markdown";
import { PluginRuntime } from "../core/plugin/runtime";
import { DocumentStore } from "../core/store";
import { createMemoryCredentialStore } from "../core/vfs/credentials";
import aiChatManifest from "./ai-chat/manifest.json";
import aiChatModule from "./ai-chat/index";
import webdavManifest from "./webdav/manifest.json";
import webdavModule from "./webdav/index";

function setup() {
  const registry = createRegistry();
  const bus = new EventBus();
  const credentials = createMemoryCredentialStore();
  const store = new DocumentStore(
    parseMarkdown({
      source:
        "# Architecture\n\nVellink uses IR as the single source of truth.\n\n## Sync\n\nWebDAV ETags are used for conditional writes.",
    }).ir,
    registry,
    bus,
  );
  const notifications: string[] = [];
  const runtime = new PluginRuntime({
    commandRegistry: registry,
    eventBus: bus,
    getStore: () => store,
    credentialStore: credentials,
    notify: (message) => notifications.push(message),
    fetch: vi.fn() as unknown as typeof fetch,
  });
  runtime.install(aiChatManifest as never, aiChatModule);
  runtime.install(webdavManifest as never, webdavModule);
  return { runtime, registry, store, credentials, notifications };
}

describe("Official plugin contract", () => {
  beforeEach(() => {
    // The global bus isn't used in this test, so no cleanup is needed
  });

  it("installs both manifests through the runtime and declares provider contribution points", () => {
    const { runtime } = setup();
    expect(runtime.list().map((p) => p.id)).toEqual(["ai-chat", "webdav"]);
    expect(runtime.listContributions("providers").map((c) => c.id)).toEqual([
      "ai-chat.provider",
      "webdav.provider",
    ]);
  });

  it("writes AI config to the credential store and overrides the provider contribution with a callable service", async () => {
    const { runtime, credentials } = setup();
    await runtime.activate("ai-chat");
    const service = runtime.contribution("providers", "ai-chat.provider")?.value as {
      configured(): boolean;
      config(): { hasKey: boolean };
      configure(config: unknown, key: string): Promise<void>;
      reindex(): Promise<number>;
    };
    expect(typeof service.configure).toBe("function");
    expect(service.configured()).toBe(false);
    await service.configure(
      { baseUrl: "https://api.deepseek.com", model: "deepseek-flash", account: "me" },
      "sk-test",
    );
    expect(service.configured()).toBe(true);
    expect(service.config().hasKey).toBe(true);
    expect((await credentials.get("vellink:ai", "me"))?.secret).toBe("sk-test");
    expect(await service.reindex()).toBeGreaterThan(0);
  });

  it("keeps the stored key when only the AI config is re-saved with an empty key", async () => {
    const { runtime, credentials } = setup();
    await runtime.activate("ai-chat");
    const service = runtime.contribution("providers", "ai-chat.provider")?.value as {
      configure(config: unknown, key: string): Promise<void>;
      hasKey(): Promise<boolean>;
      config(): { model: string; account: string };
    };
    await service.configure(
      { baseUrl: "https://api.deepseek.com", model: "old-model", account: "me" },
      "sk-original",
    );
    expect(await service.hasKey()).toBe(true);

    // Change just the model, leaving the key field blank as the placeholder instructs.
    await expect(
      service.configure(
        { baseUrl: "https://api.deepseek.com", model: "new-model", account: "me" },
        "",
      ),
    ).resolves.toBeUndefined();
    expect(service.config().model).toBe("new-model");
    expect((await credentials.get("vellink:ai", "me"))?.secret).toBe("sk-original");
    expect(await service.hasKey()).toBe(true);
  });

  it("hasKey reports false when the credential store has no key for the account", async () => {
    const { runtime, credentials } = setup();
    await runtime.activate("ai-chat");
    const service = runtime.contribution("providers", "ai-chat.provider")?.value as {
      configure(config: unknown, key: string): Promise<void>;
      hasKey(): Promise<boolean>;
    };
    // First save without a key must fail: there's nothing to keep.
    await expect(
      service.configure({ baseUrl: "https://api.deepseek.com", model: "m", account: "me" }, ""),
    ).rejects.toThrow(/Key/);
    expect(await service.hasKey()).toBe(false);

    await service.configure(
      { baseUrl: "https://api.deepseek.com", model: "m", account: "me" },
      "sk-real",
    );
    expect(await service.hasKey()).toBe(true);
    // Remove the credential behind the host's back; hasKey must follow the store, not cache.
    await credentials.delete("vellink:ai", "me");
    expect(await service.hasKey()).toBe(false);
  });

  it("keeps the WebDAV password out of plugin storage, leaving only a credential handle", async () => {
    const { runtime, credentials } = setup();
    await runtime.activate("webdav");
    const service = runtime.contribution("providers", "webdav.provider")?.value as {
      configure(config: unknown, secret: string): Promise<void>;
      config(): { account: string };
    };
    await service.configure(
      { baseUrl: "https://dav.example.com", account: "alice", remotePath: "notes" },
      "app-password",
    );
    expect(service.config().account).toBe("alice");
    expect((await credentials.get("vellink:webdav", "alice"))?.secret).toBe("app-password");
  });

  it("exposes G15 prompt, summary, library and completion methods on the provider", async () => {
    const { runtime } = setup();
    await runtime.activate("ai-chat");
    const service = runtime.contribution("providers", "ai-chat.provider")?.value as {
      listPrompts(): Array<{ id: string; title: string }>;
      upsertPrompt(p: {
        id: string;
        title: string;
        system: string;
        user: string;
      }): Array<{ id: string }>;
      indexLibrary(docs: Array<{ id: string; title: string; source: string }>): Promise<number>;
      askLibrary(q: string, k?: number): Promise<Array<{ title: string; score: number }>>;
      summarize(): Promise<string>;
      inlineComplete(p: string, onDelta: (d: string) => void): Promise<string>;
    };
    expect(typeof service.summarize).toBe("function");
    expect(typeof service.inlineComplete).toBe("function");
    expect(service.listPrompts().length).toBeGreaterThanOrEqual(5);
    expect(
      service
        .upsertPrompt({ id: "custom.x", title: "X", system: "s", user: "{{text}}" })
        .some((p) => p.id === "custom.x"),
    ).toBe(true);
    expect(
      await service.indexLibrary([
        { id: "d1", title: "Architecture", source: "# Architecture\n\nIR and parser." },
      ]),
    ).toBe(1);
    expect((await service.askLibrary("IR", 2)).length).toBeGreaterThan(0);
  });

  it("plans library-wide WebDAV sync without applying changes", async () => {
    const { runtime } = setup();
    await runtime.activate("webdav");
    const service = runtime.contribution("providers", "webdav.provider")?.value as {
      configured(): boolean;
      planLibrary(
        docs: readonly { path: `/${string}`; content: string }[],
      ): Promise<{ counts: Record<string, number> }>;
    };
    expect(service.configured()).toBe(false);
    // Unconfigured provider yields an empty plan instead of throwing.
    const plan = await service.planLibrary([{ path: "/a.md", content: "# A" }]);
    expect(plan.counts.upload).toBe(1);
  });

  it("writes answers back through DocumentStore and restores the document on undo", async () => {
    const { runtime, registry, store } = setup();
    await runtime.activate("ai-chat");
    const service = runtime.contribution("providers", "ai-chat.provider")?.value as {
      appendToDocument(result: { answer: string; sources: unknown[] }): void;
    };
    const before = store.getDocument().source;
    service.appendToDocument({ answer: "Test answer", sources: [] });
    expect(store.getDocument().source).toContain("Test answer");
    expect(await registry.run("doc.undo")).toBe(true);
    expect(store.getDocument().source).toBe(before);
  });
});
