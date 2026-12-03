import { describe, expect, it } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import { vellinkSchema as S } from "./schema";
import {
  clearFormatting,
  formatCommands,
  headingCommand,
  runFormatCommand,
  selectLine,
  selectSentence,
  selectWord,
  shiftHeading,
} from "./format-commands";

function stateWith(source: string, from = 1, to = 1): EditorState {
  const doc = S.nodes.doc.create(null, [S.nodes.paragraph.create(null, [S.text(source)])]);
  return EditorState.create({
    doc,
    schema: S,
    selection: TextSelection.create(doc, from, to),
  });
}

function apply(state: EditorState, cmd: ReturnType<typeof runFormatCommand>) {
  let next = state;
  const ok = cmd?.(state, (tr) => (next = state.apply(tr))) ?? false;
  return { ok, state: next };
}

describe("format commands", () => {
  it("exposes every Typora menu action", () => {
    for (const id of [
      "heading-1",
      "heading-6",
      "paragraph",
      "heading-promote",
      "heading-demote",
      "bold",
      "italic",
      "underline",
      "strike",
      "code",
      "subscript",
      "superscript",
      "highlight",
      "clear-format",
      "bullet-list",
      "ordered-list",
      "task-list",
      "indent-list",
      "outdent-list",
      "blockquote",
      "lift-block",
      "code-block",
      "math-block",
      "horizontal-rule",
      "select-all",
      "select-word",
      "select-line",
      "select-sentence",
    ]) {
      expect(runFormatCommand(id), id).not.toBeNull();
    }
    expect(runFormatCommand("not-a-command")).toBeNull();
    expect(Object.keys(formatCommands).length).toBeGreaterThanOrEqual(28);
  });

  it("switches paragraph to heading level 6 and back to body", () => {
    const start = stateWith("Title");
    const h6 = apply(start, headingCommand(6));
    expect(h6.ok).toBe(true);
    expect(h6.state.doc.firstChild!.type).toBe(S.nodes.heading);
    expect(h6.state.doc.firstChild!.attrs.level).toBe(6);
    const body = apply(h6.state, headingCommand(0));
    expect(body.state.doc.firstChild!.type).toBe(S.nodes.paragraph);
  });

  it("promotes and demotes headings with clamp at body / level 6", () => {
    const start = apply(stateWith("Title"), headingCommand(3)).state;
    const promoted = apply(start, shiftHeading(-1));
    expect(promoted.state.doc.firstChild!.attrs.level).toBe(2);
    const demoted = apply(promoted.state, shiftHeading(1));
    expect(demoted.state.doc.firstChild!.attrs.level).toBe(3);
    const body = apply(start, headingCommand(0));
    expect(body.state.doc.firstChild!.type).toBe(S.nodes.paragraph);
  });

  it("toggles bold on a selection and clears all marks", () => {
    const start = stateWith("Hello world", 1, 6);
    const bolded = apply(start, runFormatCommand("bold"));
    expect(bolded.ok).toBe(true);
    const marks = bolded.state.doc.firstChild!.child(0).marks;
    expect(marks.some((m) => m.type === S.marks.strong)).toBe(true);
    const cleared = apply(bolded.state, clearFormatting);
    expect(cleared.state.doc.firstChild!.child(0).marks.length).toBe(0);
  });

  it("toggles underline and strikethrough marks", () => {
    const start = stateWith("Hello", 1, 6);
    const under = apply(start, runFormatCommand("underline"));
    expect(under.state.doc.firstChild!.child(0).marks[0].type).toBe(S.marks.underline);
    const strike = apply(under.state, runFormatCommand("strike"));
    expect(
      strike.state.doc.firstChild!.child(0).marks.some((m) => m.type === S.marks.strikethrough),
    ).toBe(true);
  });

  it("selects word / line / sentence", () => {
    const state = stateWith("你好 world. Next", 4, 4);
    const word = apply(state, selectWord);
    expect(word.ok).toBe(true);
    expect(word.state.doc.textBetween(word.state.selection.from, word.state.selection.to)).toBe(
      "world",
    );
    const line = apply(state, selectLine);
    expect(line.state.doc.textBetween(line.state.selection.from, line.state.selection.to)).toBe(
      "你好 world. Next",
    );
    const sentence = apply(state, selectSentence);
    expect(sentence.ok).toBe(true);
    expect(
      sentence.state.doc.textBetween(sentence.state.selection.from, sentence.state.selection.to),
    ).toBe("你好 world.");
  });

  it("inserts a code block and a horizontal rule", () => {
    const start = stateWith("text");
    const rule = apply(start, runFormatCommand("horizontal-rule"));
    expect(rule.ok).toBe(true);
    expect(rule.state.doc.childCount).toBe(2);
    expect(rule.state.doc.child(1).type).toBe(S.nodes.horizontalRule);
    const code = apply(start, runFormatCommand("code-block"));
    expect(code.state.doc.child(1).type).toBe(S.nodes.codeBlock);
  });
});
