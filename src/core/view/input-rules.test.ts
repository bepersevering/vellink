/**
 * Markdown input rules, driven through the real plugin (no DOM, no EditorView).
 *
 * The plugin only needs `state`, `composing` and `dispatch` from the view, so a fake view
 * is enough to simulate real typing: every character goes through `handleTextInput` exactly
 * like the browser would, and unhandled characters are inserted the way PM would insert them.
 */
import { afterEach, describe, expect, it } from "vitest";
import { EditorState, Selection, TextSelection, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { createRegistry } from "../command/registry";
import { EventBus } from "../event/bus";
import { parseMarkdown } from "../parser/markdown";
import { ContributionRegistry } from "../plugin/contributions";
import { createRuntimeConfig, type RuntimeConfig } from "../runtime-config";
import { createMemoryCredentialStore } from "../vfs/credentials";
import { buildPMView } from "./mapping";
import { serializePM } from "./serialize";
import { vellinkSchema as S } from "./schema";
import {
  createMarkdownInputRules,
  demoteHeadingOnBackspace,
  enterAsCodeBlock,
  enterAsHorizontalRule,
  enterAsTable,
  enterChain,
  exitEmptyBlockquote,
  splitTaskItem,
} from "./input-rules";
import { exitEmptyListItem } from "./list-type";
import { undoInputRule } from "prosemirror-inputrules";

function config(): RuntimeConfig {
  return createRuntimeConfig({
    commandRegistry: createRegistry(),
    eventBus: new EventBus(),
    contributions: new ContributionRegistry(),
    getStore: () => null,
    notify: () => undefined,
    credentialStore: createMemoryCredentialStore(),
  });
}

const runtimeConfig = config();
const inputRulePlugin = createMarkdownInputRules(runtimeConfig);

/** A one-paragraph document with the caret at its start. */
function blankEditor() {
  const doc = S.nodes.doc.create(null, [S.nodes.paragraph.create()]);
  return editorFor(doc, 1);
}

/** Document parsed from markdown, caret placed at the end of the last textblock. */
function editorForMarkdown(source: string) {
  const doc = buildPMView(parseMarkdown({ source }).ir).doc;
  return editorFor(doc, Selection.atEnd(doc));
}

function editorFor(doc: ReturnType<typeof S.nodes.doc.create>, caret: number | Selection) {
  let state = EditorState.create({
    doc,
    plugins: [inputRulePlugin],
    selection: typeof caret === "number" ? TextSelection.create(doc, caret) : caret,
  });
  // Only `composing` / `state` / `dispatch` are read by the input rules plugin.
  const view = {
    composing: false,
    get state() {
      return state;
    },
    dispatch(tr: Transaction) {
      state = state.apply(tr);
    },
  } as unknown as EditorView;
  return {
    get state() {
      return state;
    },
    /** Type character by character, exactly like a browser would. */
    type(text: string) {
      for (const ch of text) {
        const { from, to } = state.selection;
        const handle = inputRulePlugin.props.handleTextInput!;
        const handled = handle.call(inputRulePlugin, view, from, to, ch, () => state.tr);
        if (!handled) state = state.apply(state.tr.insertText(ch, from, to));
      }
      return this;
    },
    /** Run a command the way the keymap would. */
    run(command: (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean) {
      command(state, (tr) => {
        state = state.apply(tr);
      });
      return this;
    },
    /** Move the caret, as a click would. */
    select(pos: number) {
      state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));
      return this;
    },
    markdown() {
      return serializePM(state.doc).markdown;
    },
  };
}

describe("headings", () => {
  it("`## ` turns the paragraph into a level-2 heading and drops the markers", () => {
    const ed = blankEditor().type("## ");
    const node = ed.state.doc.firstChild!;
    expect(node.type).toBe(S.nodes.heading);
    expect(node.attrs.level).toBe(2);
    expect(node.textContent).toBe("");
  });

  it("supports every level from 1 to 6", () => {
    for (let level = 1; level <= 6; level++) {
      const ed = blankEditor().type(`${"#".repeat(level)} `);
      expect(ed.state.doc.firstChild!.attrs.level).toBe(level);
    }
  });

  it("leaves seven hashes alone", () => {
    const ed = blankEditor().type("####### ");
    expect(ed.state.doc.firstChild!.type).toBe(S.nodes.paragraph);
    expect(ed.state.doc.firstChild!.textContent).toBe("####### ");
  });

  it("keeps text typed after the marker inside the heading", () => {
    const ed = blankEditor().type("## 标题").type("正文");
    expect(ed.state.doc.firstChild!.textContent).toBe("标题正文");
    expect(ed.markdown()).toBe("## 标题正文\n");
  });

  it("only fires at the start of the block", () => {
    const ed = blankEditor().type("文字##");
    expect(ed.state.doc.firstChild!.type).toBe(S.nodes.paragraph);
    expect(ed.state.doc.firstChild!.textContent).toBe("文字##");
  });
});

describe("lists and quotes", () => {
  it("`- ` opens a bullet list", () => {
    const ed = blankEditor().type("- ");
    expect(ed.state.doc.firstChild!.type).toBe(S.nodes.bulletList);
    expect(ed.markdown()).toBe("- \n");
  });

  it("`1. ` opens an ordered list and keeps the typed number", () => {
    const ed = blankEditor().type("3. ");
    const list = ed.state.doc.firstChild!;
    expect(list.type).toBe(S.nodes.orderedList);
    expect(list.attrs.start).toBe(3);
  });

  it("`> ` opens a blockquote", () => {
    const ed = blankEditor().type("> ");
    expect(ed.state.doc.firstChild!.type).toBe(S.nodes.blockquote);
  });

  it("`[ ] ` inside a list item makes it a task item", () => {
    const ed = blankEditor().type("- ").type("[ ] ");
    const item = ed.state.doc.firstChild!.firstChild!;
    expect(item.type).toBe(S.nodes.listItem);
    expect(item.attrs.checked).toBe(false);
    expect(ed.markdown()).toBe("- [ ] \n");
  });

  it("`[x] ` marks the task as done", () => {
    const ed = blankEditor().type("- ").type("[x] ");
    expect(ed.state.doc.firstChild!.firstChild!.attrs.checked).toBe(true);
  });
});

describe("inline marks", () => {
  it("`**粗体**` becomes strong", () => {
    const ed = blankEditor().type("**粗体**");
    expect(ed.markdown()).toBe("**粗体**\n");
    expect(ed.state.doc.firstChild!.firstChild!.marks[0].type).toBe(S.marks.strong);
  });

  it("`*斜体*` becomes em and does not eat a bold marker", () => {
    const ed = blankEditor().type("*斜体*");
    expect(ed.state.doc.firstChild!.firstChild!.marks[0].type).toBe(S.marks.em);
  });

  it("`_斜体_` becomes em", () => {
    const ed = blankEditor().type("_斜体_");
    expect(ed.state.doc.firstChild!.firstChild!.marks[0].type).toBe(S.marks.em);
  });

  it("keeps snake_case intact", () => {
    const ed = blankEditor().type("a_b_c");
    expect(ed.markdown()).toBe("a_b_c\n");
  });

  it("`` `代码` `` becomes inline code", () => {
    const ed = blankEditor().type("`代码`");
    expect(ed.state.doc.firstChild!.firstChild!.marks[0].type).toBe(S.marks.code);
  });

  it("`~下标~` becomes subscript", () => {
    const ed = blankEditor().type("~下标~");
    expect(ed.state.doc.firstChild!.firstChild!.marks[0].type).toBe(S.marks.subscript);
    expect(ed.markdown()).toBe("~下标~\n");
  });

  it("`^上标^` becomes superscript", () => {
    const ed = blankEditor().type("^上标^");
    expect(ed.state.doc.firstChild!.firstChild!.marks[0].type).toBe(S.marks.superscript);
  });

  it("`==高亮==` becomes highlight", () => {
    const ed = blankEditor().type("==高亮==");
    expect(ed.state.doc.firstChild!.firstChild!.marks[0].type).toBe(S.marks.highlight);
    expect(ed.markdown()).toBe("==高亮==\n");
  });

  it("`~~删除~~` becomes strikethrough and `++下划线++` becomes underline", () => {
    const strike = blankEditor().type("~~删除~~");
    expect(strike.state.doc.firstChild!.firstChild!.marks[0].type).toBe(S.marks.strikethrough);
    expect(strike.markdown()).toBe("~~删除~~\n");
    const under = blankEditor().type("++下划线++");
    expect(under.state.doc.firstChild!.firstChild!.marks[0].type).toBe(S.marks.underline);
    expect(under.markdown()).toBe("++下划线++\n");
  });

  it("preserves the word typed before the marker", () => {
    const ed = blankEditor().type("前面 **粗**");
    expect(ed.markdown()).toBe("前面 **粗**\n");
  });
});

describe("autolink", () => {
  it("turns a typed http URL into a link when the trailing space arrives", () => {
    const ed = blankEditor().type("见 https://example.com 结束");
    expect(ed.markdown()).toBe("见 [https://example.com](https://example.com) 结束\n");
    const link = ed.state.doc.firstChild!.child(1);
    expect(link.marks[0].type).toBe(S.marks.link);
  });

  it("normalises www. to https and leaves trailing punctuation outside the link", () => {
    const ed = blankEditor().type("www.example.com。");
    expect(ed.markdown()).toBe("[www.example.com](https://www.example.com)。\n");
  });

  it("does not link dangerous schemes or bare domains", () => {
    const ed = blankEditor().type("javascript:alert(1) example.com ");
    expect(ed.markdown()).toBe("javascript:alert(1) example.com \n");
    expect(ed.state.doc.firstChild!.marks.length).toBe(0);
  });

  it("does not relink text that is already inside a code mark", () => {
    const ed = blankEditor().type("`https://example.com `");
    expect(ed.markdown()).toBe("`https://example.com `\n");
  });
});

describe("enter shortcuts", () => {
  it("turns a ```js line into a code block", () => {
    const ed = blankEditor().type("```js").run(enterAsCodeBlock());
    const node = ed.state.doc.firstChild!;
    expect(node.type).toBe(S.nodes.codeBlock);
    expect(node.attrs.lang).toBe("js");
  });

  it("turns a header + |-|-|-| delimiter into a real table", () => {
    const doc = S.nodes.doc.create(null, [
      S.nodes.paragraph.create(null, [S.text("测试表格|任务号|任务类型")]),
      S.nodes.paragraph.create(null, [S.text("|-|-|-|")]),
    ]);
    const ed = editorFor(doc, Selection.atEnd(doc));
    expect(enterAsTable()(ed.state, undefined)).toBe(true);
    ed.run(enterAsTable());
    const table = ed.state.doc.firstChild!;
    expect(table.type).toBe(S.nodes.table);
    expect(table.childCount).toBe(2);
    expect(table.child(0).childCount).toBe(3);
    expect(table.child(0).child(0).textContent).toBe("测试表格");
    expect(table.child(1).child(0).textContent).toBe("");
    expect(ed.markdown()).toContain("| 测试表格 | 任务号 | 任务类型 |");
  });

  it("keeps column alignment from the delimiter", () => {
    const doc = S.nodes.doc.create(null, [
      S.nodes.paragraph.create(null, [S.text("a|b|c")]),
      S.nodes.paragraph.create(null, [S.text("|:---|:---:|---:|")]),
    ]);
    const ed = editorFor(doc, Selection.atEnd(doc));
    ed.run(enterAsTable());
    expect(ed.state.doc.firstChild!.attrs.align).toEqual(["left", "center", "right"]);
  });

  it("ignores a lone delimiter line without a header", () => {
    const ed = blankEditor().type("|-|-|");
    expect(enterAsTable()(ed.state, undefined)).toBe(false);
  });

  it("ignores a delimiter with a different column count than the header", () => {
    const doc = S.nodes.doc.create(null, [
      S.nodes.paragraph.create(null, [S.text("a|b")]),
      S.nodes.paragraph.create(null, [S.text("|-|-|-|")]),
    ]);
    const ed = editorFor(doc, Selection.atEnd(doc));
    expect(enterAsTable()(ed.state, undefined)).toBe(false);
  });

  it("turns a --- line into a divider plus an empty paragraph", () => {
    const ed = blankEditor().type("---").run(enterAsHorizontalRule());
    expect(ed.state.doc.childCount).toBe(2);
    expect(ed.state.doc.firstChild!.type).toBe(S.nodes.horizontalRule);
    expect(ed.state.doc.lastChild!.type).toBe(S.nodes.paragraph);
    expect(ed.state.selection.$from.parent.type).toBe(S.nodes.paragraph);
  });

  it("leaves ordinary text to the normal Enter handling", () => {
    const ed = blankEditor().type("普通文字");
    const handled = enterChain(exitEmptyListItem())(ed.state, () => {});
    expect(handled).toBe(false); // baseKeymap's splitBlock still runs downstream
    expect(ed.state.doc.childCount).toBe(1);
    expect(ed.state.doc.firstChild!.textContent).toBe("普通文字");
  });

  it("continues a task list with an unchecked item", () => {
    const ed = editorForMarkdown("- [x] 完成\n").run(splitTaskItem());
    expect(ed.state.doc.firstChild!.childCount).toBe(2);
    const second = ed.state.doc.firstChild!.lastChild!;
    expect(second.attrs.checked).toBe(false);
  });

  it("ignores Enter in a plain bullet list", () => {
    const ed = editorForMarkdown("- 甲\n");
    expect(splitTaskItem()(ed.state, undefined)).toBe(false);
  });

  it("leaves an empty blockquote on Enter", () => {
    const ed = editorForMarkdown("> \n").run(enterChain(exitEmptyListItem()));
    expect(ed.state.doc.firstChild!.type).toBe(S.nodes.paragraph);
    expect(ed.state.doc.firstChild!.textContent).toBe("");
  });

  it("stays inside a blockquote that still has text", () => {
    const ed = editorForMarkdown("> 引用\n");
    expect(exitEmptyBlockquote()(ed.state, undefined)).toBe(false);
    expect(ed.state.doc.firstChild!.type).toBe(S.nodes.blockquote);
  });
});

describe("guards", () => {
  it("never rewrites text inside a code block", () => {
    const doc = S.nodes.doc.create(null, [S.nodes.codeBlock.create({ lang: "md" }, [S.text("x")])]);
    const ed = editorFor(doc, 2).type("## ");
    expect(ed.state.doc.firstChild!.type).toBe(S.nodes.codeBlock);
    expect(ed.state.doc.firstChild!.textContent).toBe("x## ");
  });

  it("does not create blocks inside a table cell", () => {
    const ed = editorForMarkdown("| a | b |\n| --- | --- |\n| c | d |\n");
    const cellPos = 3; // inside the first cell's text
    ed.select(cellPos).type("- ");
    expect(ed.state.doc.firstChild!.type).toBe(S.nodes.table);
    expect(ed.state.doc.firstChild!.textContent).toContain("- ");
  });
});

describe("smart punctuation", () => {
  afterEach(() => {
    runtimeConfig.smartPunctuation = false;
  });

  it("leaves markers alone while the switch is off", () => {
    const ed = blankEditor().type('a--b...c "x"');
    expect(ed.state.doc.firstChild!.textContent).toBe('a--b...c "x"');
  });

  it("converts -- to an em dash and ... to an ellipsis when enabled", () => {
    runtimeConfig.smartPunctuation = true;
    const ed = blankEditor().type("结束--等等...");
    expect(ed.state.doc.firstChild!.textContent).toBe("结束—等等…");
  });

  it("never turns a divider line into a dash", () => {
    runtimeConfig.smartPunctuation = true;
    const ed = blankEditor().type("---");
    expect(ed.state.doc.firstChild!.textContent).toBe("---");
  });

  it("turns straight quotes into an opening and a closing quote", () => {
    runtimeConfig.smartPunctuation = true;
    const ed = blankEditor().type('他说"你好"，然后走了');
    const text = ed.state.doc.firstChild!.textContent;
    expect(text).toBe("他说“你好”，然后走了");
  });

  it("uses an apostrophe inside words", () => {
    runtimeConfig.smartPunctuation = true;
    const ed = blankEditor().type("it's fine");
    expect(ed.state.doc.firstChild!.textContent).toBe("it’s fine");
  });
});

describe("backspace", () => {
  it("drops heading formatting before merging with the block above", () => {
    const ed = editorForMarkdown("## 标题\n").select(1).run(demoteHeadingOnBackspace());
    const node = ed.state.doc.firstChild!;
    expect(node.type).toBe(S.nodes.paragraph);
    expect(node.textContent).toBe("标题");
  });

  it("does nothing when the caret is not at the block start", () => {
    const ed = editorForMarkdown("## 标题\n").select(2);
    expect(demoteHeadingOnBackspace()(ed.state, undefined)).toBe(false);
  });
});

describe("undo", () => {
  it("Backspace right after an input rule restores the raw marker text", () => {
    const ed = blankEditor()
      .type("## ")
      .run((state, dispatch) => undoInputRule(state, dispatch));
    const node = ed.state.doc.firstChild!;
    expect(node.type).toBe(S.nodes.paragraph);
    expect(node.textContent).toBe("## ");
  });
});
