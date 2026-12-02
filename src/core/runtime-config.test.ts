/**
 * A7 acceptance: two editor instances with different RuntimeConfigs stay independent.
 *
 * No module-level setter is involved — both the input rules and the built-in renderers read the
 * config object they were given, and the settings panel mutates that object rather than
 * rebuilding the editor.
 */
import { EditorState, TextSelection, type Plugin, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { describe, expect, it } from "vitest";
import { createRegistry } from "./command/registry";
import { EventBus } from "./event/bus";
import { PluginRuntime } from "./plugin/runtime";
import { ContributionRegistry } from "./plugin/contributions";
import { createRuntimeConfig, requireRuntimeConfig, type RuntimeConfig } from "./runtime-config";
import { createMemoryCredentialStore } from "./vfs/credentials";
import { findBlockRenderer } from "./view/block-renderers";
import { registerBuiltinBlockRenderers } from "./view/builtin-renderers";
import { createMarkdownInputRules } from "./view/input-rules";
import { vellinkSchema as S } from "./view/schema";

function config(smartPunctuation = false, plantUmlServer = ""): RuntimeConfig {
  return createRuntimeConfig({
    commandRegistry: createRegistry(),
    eventBus: new EventBus(),
    contributions: new ContributionRegistry(),
    getStore: () => null,
    notify: () => undefined,
    credentialStore: createMemoryCredentialStore(),
    smartPunctuation,
    plantUmlServer,
  });
}

/** Drive the real input-rule plugin the same way a browser types characters. */
function typeWith(plugin: Plugin, text: string): string {
  const doc = S.nodes.doc.create(null, [S.nodes.paragraph.create()]);
  let state = EditorState.create({
    doc,
    plugins: [plugin],
    selection: TextSelection.create(doc, 1),
  });
  const view = {
    composing: false,
    get state() {
      return state;
    },
    dispatch(tr: Transaction) {
      state = state.apply(tr);
    },
  } as unknown as EditorView;
  const handle = plugin.props.handleTextInput!;
  for (const ch of text) {
    const { from, to } = state.selection;
    const handled = handle.call(plugin, view, from, to, ch, () => state.tr);
    if (!handled) state = state.apply(state.tr.insertText(ch, from, to));
  }
  return state.doc.firstChild!.textContent;
}

describe("RuntimeConfig isolation", () => {
  it("keeps smart punctuation per editor and applies flag changes without rebuilding", () => {
    const smart = config(true);
    const plain = config(false);
    const smartPlugin = createMarkdownInputRules(smart);
    const plainPlugin = createMarkdownInputRules(plain);
    const text = "结束--等等...";

    expect(typeWith(smartPlugin, text)).toBe("结束—等等…");
    expect(typeWith(plainPlugin, text)).toBe(text);

    smart.smartPunctuation = false;
    expect(typeWith(smartPlugin, text)).toBe(text);
    expect(typeWith(plainPlugin, text)).toBe(text);
  });

  it("resolves PlantUML renderers from each config's own contribution registry", async () => {
    const first = config(false, "https://a.example/plantuml");
    const second = config(false, "https://b.example/plantuml");
    registerBuiltinBlockRenderers(first);
    registerBuiltinBlockRenderers(second);

    const firstRenderer = findBlockRenderer("plantuml", first);
    const secondRenderer = findBlockRenderer("plantuml", second);
    expect(firstRenderer).not.toBe(secondRenderer);

    const urls: string[] = [];
    const originalFetch = globalThis.fetch;
    (globalThis as unknown as { fetch: typeof fetch }).fetch = async (input) => {
      urls.push(String(input));
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    };
    try {
      await firstRenderer!.exportDataUri!("A -> B");
      await secondRenderer!.exportDataUri!("A -> B");
    } finally {
      (globalThis as unknown as { fetch: typeof fetch }).fetch = originalFetch;
    }
    expect(urls[0]).toContain("https://a.example/plantuml/png/");
    expect(urls[1]).toContain("https://b.example/plantuml/png/");
  });

  it("rejects missing injection instead of reaching for a global fallback", () => {
    expect(() => requireRuntimeConfig(undefined, "Editor")).toThrow(/not injected/);
    expect(() => new PluginRuntime({} as never)).toThrow(/commandRegistry/);
  });
});
