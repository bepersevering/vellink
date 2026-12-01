/**
 * Code-block language editing, driven through a real EditorState (no DOM).
 *
 * The picker itself is React glue; everything worth asserting — "which block is the
 * caret in" and "does changing the fence language survive serialisation" — lives here.
 */
import { describe, expect, it } from "vitest";
import { EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { parseMarkdown } from "../parser/markdown";
import { buildPMView } from "./mapping";
import { serializePM } from "./serialize";
import { vellinkSchema as S } from "./schema";
import { codeBlockAt, setCodeBlockLang } from "./code-lang-edit";

/** Markdown → editor with the caret at `caret` (defaults to inside the first block). */
function editorForMarkdown(source: string, caret = 2) {
  const doc = buildPMView(parseMarkdown({ source }).ir).doc;
  let state = EditorState.create({
    doc,
    selection: TextSelection.create(doc, Math.min(caret, doc.content.size)),
  });
  return {
    get state() {
      return state;
    },
    run(command: (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean) {
      return command(state, (tr) => {
        state = state.apply(tr);
      });
    },
    markdown() {
      return serializePM(state.doc).markdown;
    },
  };
}

describe("codeBlockAt", () => {
  it("reports the block and its language when the caret is inside code", () => {
    const editor = editorForMarkdown("```js\nconst x = 1;\n```");
    expect(codeBlockAt(editor.state)).toEqual({ pos: 0, lang: "js" });
  });

  it("reports an empty language for an untagged fence", () => {
    const editor = editorForMarkdown("```\nplain\n```");
    expect(codeBlockAt(editor.state)?.lang).toBe("");
  });

  it("returns null when the caret sits in a paragraph", () => {
    const editor = editorForMarkdown("hello\n\n```js\nx\n```", 2);
    expect(codeBlockAt(editor.state)).toBeNull();
  });

  it("finds a code block nested inside a quote", () => {
    const editor = editorForMarkdown("> ```py\n> x = 1\n> ```", 4);
    const info = codeBlockAt(editor.state);
    expect(info).not.toBeNull();
    expect(info!.lang).toBe("py");
    expect(editor.state.doc.nodeAt(info!.pos)?.type).toBe(S.nodes.codeBlock);
  });
});

describe("setCodeBlockLang", () => {
  it("writes the language into the fence and survives serialisation", () => {
    const editor = editorForMarkdown("```js\nconst x = 1;\n```");
    editor.run(setCodeBlockLang(0, "typescript"));
    expect(editor.markdown()).toContain("```typescript");
    expect(codeBlockAt(editor.state)?.lang).toBe("typescript");
  });

  it("clears the language when given an empty string", () => {
    const editor = editorForMarkdown("```js\nconst x = 1;\n```");
    editor.run(setCodeBlockLang(0, "  "));
    expect(editor.markdown().startsWith("```\n")).toBe(true);
    expect(codeBlockAt(editor.state)?.lang).toBe("");
  });

  it("is a no-op when the language is unchanged", () => {
    const editor = editorForMarkdown("```js\nconst x = 1;\n```");
    const before = editor.state.doc;
    const handled = setCodeBlockLang(0, "js")(editor.state, () => {
      throw new Error("should not dispatch");
    });
    expect(handled).toBe(true);
    expect(editor.state.doc).toBe(before);
  });

  it("refuses positions that are not code blocks", () => {
    const editor = editorForMarkdown("hello\n\n```js\nx\n```");
    expect(setCodeBlockLang(0, "js")(editor.state, () => undefined)).toBe(false);
  });

  it("keeps the surrounding document intact", () => {
    const editor = editorForMarkdown("intro\n\n```js\nx = 1\n```\noutro");
    // "intro" paragraph is 7 positions wide, so the code block starts at 7
    editor.run(setCodeBlockLang(7, "python"));
    const markdown = editor.markdown();
    expect(markdown).toContain("intro");
    expect(markdown).toContain("```python");
    expect(markdown).toContain("outro");
  });
});
