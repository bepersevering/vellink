import { describe, expect, it } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import { vellinkSchema as S } from "./schema";
import { deleteWord, selectStyleRange } from "./edit-commands";
import { runFormatCommand } from "./format-commands";
import { setMathValue } from "./math-edit";

function stateOf(children: ReturnType<typeof S.text>[], caret: number): EditorState {
  const doc = S.nodes.doc.create(null, [S.nodes.paragraph.create(null, children)]);
  return EditorState.create({
    doc,
    schema: S,
    selection: TextSelection.create(doc, caret),
  });
}

function textOf(state: EditorState): string {
  return state.doc.textBetween(1, state.doc.content.size - 1, "\n");
}

function applyDelete(state: EditorState, direction: -1 | 1) {
  let next = state;
  const ok = deleteWord(direction)(state, (tr) => (next = state.apply(tr)));
  return { ok, state: next };
}

function applySelect(state: EditorState) {
  let next = state;
  const ok = selectStyleRange(state, (tr) => (next = state.apply(tr)));
  return { ok, state: next };
}

describe("word deletion", () => {
  it("deletes the previous word, not the whole block", () => {
    const state = stateOf([S.text("hello world")], 12);
    const { ok, state: next } = applyDelete(state, -1);
    expect(ok).toBe(true);
    expect(textOf(next)).toBe("hello ");
  });

  it("consumes whitespace before the word", () => {
    const state = stateOf([S.text("hello   ")], 9);
    const { ok, state: next } = applyDelete(state, -1);
    expect(ok).toBe(true);
    expect(textOf(next)).toBe("");
  });

  it("deletes the next word in forward direction", () => {
    const state = stateOf([S.text("hello world")], 7);
    const { ok, state: next } = applyDelete(state, 1);
    expect(ok).toBe(true);
    expect(textOf(next)).toBe("hello ");
  });

  it("does nothing at the beginning of a block", () => {
    const state = stateOf([S.text("hello")], 1);
    expect(applyDelete(state, -1).ok).toBe(false);
  });

  it("deletes a non-empty selection first", () => {
    const doc = S.nodes.doc.create(null, [S.nodes.paragraph.create(null, [S.text("hello world")])]);
    const state = EditorState.create({
      doc,
      schema: S,
      selection: TextSelection.create(doc, 1, 6),
    });
    const { ok, state: next } = applyDelete(state, -1);
    expect(ok).toBe(true);
    expect(textOf(next)).toBe(" world");
  });
});

describe("select style range", () => {
  it("selects only the run with the caret's marks", () => {
    const bold = S.marks.strong.create();
    const state = stateOf([S.text("plain "), S.text("BOLD", [bold]), S.text(" plain")], 9);
    const { ok, state: next } = applySelect(state);
    expect(ok).toBe(true);
    expect(next.selection.from).toBe(7);
    expect(next.selection.to).toBe(11);
    expect(next.doc.textBetween(next.selection.from, next.selection.to)).toBe("BOLD");
  });

  it("stops at a differently styled neighbour when no marks are active", () => {
    const em = S.marks.em.create();
    const state = stateOf([S.text("one "), S.text("two", [em])], 3);
    const { ok, state: next } = applySelect(state);
    expect(ok).toBe(true);
    expect(next.doc.textBetween(next.selection.from, next.selection.to)).toBe("one ");
  });

  it("is exposed through the shared command table", () => {
    expect(runFormatCommand("delete-word")).toBeTypeOf("function");
    expect(runFormatCommand("delete-word-forward")).toBeTypeOf("function");
    expect(runFormatCommand("select-style-range")).toBeTypeOf("function");
  });
});

describe("setMathValue", () => {
  it("updates an inline formula atom in one transaction", () => {
    const doc = S.nodes.doc.create(null, [
      S.nodes.paragraph.create(null, [
        S.text("a"),
        S.nodes.inlineMath.create({ value: "x" }),
        S.text("b"),
      ]),
    ]);
    const state = EditorState.create({ doc, schema: S });
    let next = state;
    expect(setMathValue(2, "y")(state, (tr) => (next = state.apply(tr)))).toBe(true);
    expect(next.doc.nodeAt(2)?.attrs.value).toBe("y");
    expect(next.doc.textContent).toBe("ab");
  });

  it("updates a block formula atom", () => {
    const doc = S.nodes.doc.create(null, [
      S.nodes.mathBlock.create({ value: "x" }),
      S.nodes.paragraph.create(null, [S.text("after")]),
    ]);
    const state = EditorState.create({ doc, schema: S });
    let next = state;
    expect(setMathValue(0, "\\frac{1}{2}")(state, (tr) => (next = state.apply(tr)))).toBe(true);
    expect(next.doc.nodeAt(0)?.attrs.value).toBe("\\frac{1}{2}");
  });

  it("rejects a non-formula position", () => {
    const state = stateOf([S.text("plain")], 1);
    expect(setMathValue(1, "x")(state, undefined)).toBe(false);
  });
});
