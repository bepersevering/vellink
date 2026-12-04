import { describe, expect, it } from "vitest";
import { EditorState, TextSelection, type Command } from "prosemirror-state";
import { parseMarkdown } from "../parser/markdown";
import { buildPMView } from "./mapping";
import { serializePM } from "./serialize";
import { codeBlockEnter, codeBlockIndent } from "./code-indent-command";

function stateFor(source: string, offset: number) {
  const doc = buildPMView(parseMarkdown({ source }).ir).doc;
  return EditorState.create({ doc, selection: TextSelection.create(doc, offset) });
}

/** Position of a substring inside the code block's text, relative to the document. */
function caretAt(state: EditorState, needle: string): number {
  let found = -1;
  state.doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock" || found >= 0) return;
    const at = node.textContent.indexOf(needle);
    if (at >= 0) found = pos + 1 + at + needle.length;
  });
  if (found < 0) throw new Error(`not found: ${needle}`);
  return found;
}

function run(state: EditorState, command: Command) {
  let next = state;
  const handled = command(state, (tr) => {
    next = state.apply(tr);
  });
  return { state: next, handled };
}

const JS = "```js\nif (ok) {\n  run();\n}\n```\n";

describe("WYSIWYG code indentation", () => {
  it("indents after an opening brace on Enter", () => {
    const state = stateFor(JS, caretAt(stateFor(JS, 1), "if (ok) {"));
    const { state: next, handled } = run(state, codeBlockEnter);
    expect(handled).toBe(true);
    expect(serializePM(next.doc).markdown).toBe("```js\nif (ok) {\n  \n  run();\n}\n```\n");
  });

  it("keeps the current indent on Enter in a plain line", () => {
    const source = "```js\n    const a = 1;\n```\n";
    const state = stateFor(source, caretAt(stateFor(source, 1), "const a = 1;"));
    const { state: next } = run(state, codeBlockEnter);
    expect(serializePM(next.doc).markdown).toContain("\n    \n");
  });

  it("does not fire outside a code block", () => {
    const state = stateFor("普通段落\n", 1);
    expect(run(state, codeBlockEnter).handled).toBe(false);
  });

  it("indents a selected range with Tab", () => {
    const source = "```js\nif (ok) {\n  run();\n}\n```\n";
    const initial = stateFor(source, 1);
    const from = caretAt(initial, "if (ok) {") - "if (ok) {".length;
    const state = EditorState.create({
      doc: initial.doc,
      selection: TextSelection.create(initial.doc, from, caretAt(initial, "run();")),
    });
    const { state: next } = run(state, codeBlockIndent(false));
    expect(serializePM(next.doc).markdown).toBe("```js\n  if (ok) {\n    run();\n}\n```\n");
  });

  it("outdents the caret line with Shift+Tab", () => {
    const source = "```js\n    const a = 1;\n```\n";
    const state = stateFor(source, caretAt(stateFor(source, 1), "const a = 1;"));
    const { state: next } = run(state, codeBlockIndent(true));
    expect(serializePM(next.doc).markdown).toBe("```js\n  const a = 1;\n```\n");
  });

  it("does not outdent an unindented line", () => {
    const source = "```js\nrun();\n```\n";
    const state = stateFor(source, caretAt(stateFor(source, 1), "run();"));
    expect(run(state, codeBlockIndent(true)).handled).toBe(false);
  });
});
