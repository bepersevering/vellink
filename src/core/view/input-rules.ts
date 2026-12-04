/**
 * Markdown input rules for the WYSIWYG view ("type and it becomes structure").
 *
 * The PM document has no marker characters — `## ` is a heading node, not text — so the
 * typing shortcuts have to be intercepted *before* the marker is committed:
 *
 *   - block rules (`# ` → heading, `- ` → list, `> ` → quote, `[ ] ` → task) fire while
 *     typing the trailing space and consume the marker so it never becomes content;
 *   - inline rules (`**bold**`, `*em*`, `` `code` ``) fire on the closing marker;
 *   - fence / divider rules fire on Enter, because a lone ``` or --- is not a block yet.
 *
 * Everything here is pure state → transaction, so it is testable without a DOM
 * (input-rules.test.ts drives the real plugin through a fake view).
 */
import { Plugin, TextSelection, type Command, type EditorState } from "prosemirror-state";
import { chainCommands } from "prosemirror-commands";
import { splitListItem } from "prosemirror-schema-list";
import type { MarkType } from "prosemirror-model";
import {
  InputRule,
  inputRules,
  textblockTypeInputRule,
  wrappingInputRule,
} from "prosemirror-inputrules";
import type { RuntimeConfig } from "../runtime-config";
import { externalUrl } from "../links";
import { vellinkSchema as S } from "./schema";
import { cellContentPos } from "./table-edit";

/* --------------------------------- blocks --------------------------------- */

/** `# ` .. `###### ` at the start of a block becomes a heading of that level. */
const headingRule = textblockTypeInputRule(/^(#{1,6})\s$/, S.nodes.heading, (match) => ({
  level: match[1].length,
}));

/** `> ` becomes a blockquote (nests one inside an existing quote). */
const blockquoteRule = wrappingInputRule(/^>\s$/, S.nodes.blockquote);

/** `- ` / `+ ` / `* ` becomes a bullet list. */
const bulletListRule = wrappingInputRule(/^[-+*]\s$/, S.nodes.bulletList);

/** `1. ` becomes an ordered list; the typed number is preserved as the start value. */
const orderedListRule = wrappingInputRule(/^(\d{1,9})\.\s$/, S.nodes.orderedList, (match) => ({
  start: Number(match[1]),
}));

/**
 * `[ ] ` / `[x] ` inside a list item turns that item into a task item.
 *
 * The bullet marker is typed first (`- ` already produced a list item), so this rule only
 * flips `listItem.attrs.checked` on the enclosing item and drops the brackets.
 */
const taskItemRule = new InputRule(/^\[([ xX])\]\s$/, (state, match, start, end) => {
  const $start = state.doc.resolve(start);
  const itemDepth = $start.depth - 1;
  if (itemDepth < 1) return null;
  const item = $start.node(itemDepth);
  if (item.type !== S.nodes.listItem) return null;
  const checked = match[1].toLowerCase() === "x";
  if (item.attrs.checked === checked) return null;
  const tr = state.tr.setNodeMarkup($start.before(itemDepth), null, { ...item.attrs, checked });
  return tr.delete(start, end);
});

/* ---------------------------- smart punctuation --------------------------- */

/**
 * Smart punctuation is opt-in: CJK writers often want the straight ASCII quote they typed,
 * and `--` may be part of prose or code. The flag lives on the injected RuntimeConfig, so the
 * settings panel can flip it without rebuilding the editor (and therefore without losing the
 * caret) while two editors with different configs stay independent.
 */
function smartEnabled(config: RuntimeConfig): boolean {
  return config.smartPunctuation;
}

/**
 * `word--` → `word—`.
 *
 * The guard excludes a preceding dash or space, so the `---` divider line stays intact and a
 * standalone `--` is left alone (it is far more likely to be deliberate than a dash).
 */
function emDashRule(config: RuntimeConfig): InputRule {
  return new InputRule(/([^\s-])--$/, (state, _match, start, end) => {
    if (!smartEnabled(config)) return null;
    return state.tr.replaceWith(start + 1, end, state.schema.text("—"));
  });
}

/** `...` → `…`. */
function ellipsisRule(config: RuntimeConfig): InputRule {
  return new InputRule(/\.\.\.$/, (state, _match, start, end) => {
    if (!smartEnabled(config)) return null;
    return state.tr.replaceWith(start, end, state.schema.text("…"));
  });
}

/**
 * Straight quote → curly quote.
 *
 * Deciding open vs close from the previous character alone gets Chinese wrong: `他说"你好"`
 * would open twice. So the paragraph's own quote balance decides first — an unclosed opening
 * quote means this one closes. When balanced, only a preceding Latin letter/digit (or a
 * closing bracket) forces a closing form, which keeps `it's` an apostrophe while CJK text
 * still opens.
 */
function quoteRule(straight: '"' | "'", config: RuntimeConfig): InputRule {
  const [open, close] = straight === '"' ? ["“", "”"] : ["‘", "’"];
  const countOf = (text: string, char: string) => text.split(char).length - 1;
  return new InputRule(
    new RegExp(`${straight === '"' ? '"' : "'"}$`),
    (state, _match, start, end) => {
      if (!smartEnabled(config)) return null;
      const $pos = state.doc.resolve(start);
      const offset = $pos.parentOffset;
      const before = offset > 0 ? $pos.parent.textBetween(offset - 1, offset) : "";
      const preceding = $pos.parent.textBetween(0, offset);
      const unbalanced = countOf(preceding, open) > countOf(preceding, close);
      const afterWord = /[0-9A-Za-z)\]]/.test(before);
      const opens = !unbalanced && !afterWord;
      return state.tr.insertText(opens ? open : close, start, end);
    },
  );
}

function smartQuoteRules(config: RuntimeConfig): InputRule[] {
  return [quoteRule('"', config), quoteRule("'", config)];
}

/* --------------------------------- inline --------------------------------- */

/**
 * Apply a mark to the captured content when the closing marker is typed.
 *
 * `start..end` covers the matched text *minus* the character being typed, so the document
 * currently holds `prefix + open + content + close[0]`. Everything from the opening marker
 * on is replaced by the bare content, marked; the typed character (the last one of the
 * closing marker) is deliberately dropped — it was the marker, not prose.
 *
 * `markerLength` tells the handler how many characters the opening marker occupies so the
 * prefix swallowed by the regexp (usually a space) can be preserved.
 */
function markRule(regexp: RegExp, markType: MarkType, markerLength: number): InputRule {
  return new InputRule(regexp, (state, match, start, end) => {
    const content = match[1];
    const $start = state.doc.resolve(start);
    if (!$start.parent.type.allowsMarkType(markType)) return null;
    const contentIndex = match[0].lastIndexOf(content);
    const from = start + Math.max(0, contentIndex - markerLength);
    if (end <= from) return null;
    const marks = markType.create().addToSet($start.marks());
    const tr = state.tr.replaceWith(from, end, state.schema.text(content, marks));
    tr.setSelection(TextSelection.near(tr.doc.resolve(from + content.length)));
    return tr;
  });
}

/** `**bold**` — `(?:^|[^*])` so `*em*` never eats the first half of a bold marker. */
const strongRule = markRule(/(?:^|[^*])\*\*([^*\n]+)\*\*$/, S.marks.strong, 2);
/** `*em*` — guarded so `**bold**` never triggers it. */
const emStarRule = markRule(/(?:^|[^*])\*([^*\n]+)\*$/, S.marks.em, 1);
/** `_em_` — the `[^_\w]` guard keeps snake_case identifiers intact. */
const emUnderscoreRule = markRule(/(?:^|[^_\w])_([^_\n]+)_$/, S.marks.em, 1);
/** `` `code` `` — one backtick plus content; fences need Enter, so no conflict. */
const codeRule = markRule(/(?:^|[^`])`([^`\n]+)`$/, S.marks.code, 1);
/** `~sub~` — guard against GFM `~~strike~~` by requiring the char before ~ isn't ~. */
const subscriptRule = markRule(/(?:^|[^~])~([^~\n]+)~$/, S.marks.subscript, 1);
/** `^sup^` */
const superscriptRule = markRule(/(?:^|[^^])\^([^\^\n]+)\^$/, S.marks.superscript, 1);
/** `==highlight==` */
const highlightRule = markRule(/(?:^|[^=])==([^=\n]+)==$/, S.marks.highlight, 2);
/** `~~strike~~` — GFM delete; guard against a leading `~` so `~sub~` never triggers it. */
const strikeRule = markRule(/(?:^|[^~])~~([^~\n]+)~~$/, S.marks.strikethrough, 2);
/** `++underline++` */
const underlineRule = markRule(/(?:^|[^+])\+\+([^+\n]+)\+\+$/, S.marks.underline, 2);

/**
 * Autolink a URL when a space (or the end of typing) follows it.
 *
 * Only http(s) is auto-linked: mailto / relative links have no unambiguous typing boundary,
 * and `externalUrl` still gets the final say so `javascript:` can never become a live href.
 * A trailing punctuation run (`.,;:!?)]`) is excluded from the link, and `www.` is normalised
 * to https. The rule fires on the trailing space and leaves that space in the document.
 */
const TRAILING_PUNCTUATION = /[.,;:!?)\]}，。！？；：、）】》]+$/u;
const autolinkRule = new InputRule(
  /(?:^|\s)((?:https?:\/\/|www\.)[^\s<>]+)([\s。，！？；：、）】》])$/i,
  (state, match, start, _end, typed) => {
    const url = match[1].replace(TRAILING_PUNCTUATION, "");
    if (!url) return null;
    const href = externalUrl(/^www\./i.test(url) ? `https://${url}` : url);
    if (!href) return null;
    const $start = state.doc.resolve(start);
    if (!$start.parent.type.allowsMarkType(S.marks.link)) return null;
    if ($start.marks().some((mark) => mark.type === S.marks.link || mark.type === S.marks.code))
      return null;
    // The handler sees the state *before* the trigger character was inserted, and returning a
    // transaction suppresses PM's own insertion — so the trigger has to be written back here.
    const urlStart = start + match[0].lastIndexOf(url);
    if (urlStart < start) return null;
    const link = S.marks.link.create({ href, title: null }).addToSet($start.marks());
    const tr = state.tr.replaceWith(urlStart, urlStart + url.length, state.schema.text(url, link));
    tr.insertText(typed, urlStart + url.length);
    return tr;
  },
);

/** Rules in firing order: block syntax first, inline marks last. */
export function markdownInputRules(config: RuntimeConfig): readonly InputRule[] {
  return [
    headingRule,
    emDashRule(config),
    ellipsisRule(config),
    ...smartQuoteRules(config),
    blockquoteRule,
    orderedListRule,
    bulletListRule,
    taskItemRule,
    autolinkRule,
    strongRule,
    emStarRule,
    emUnderscoreRule,
    codeRule,
    subscriptRule,
    superscriptRule,
    highlightRule,
    strikeRule,
    underlineRule,
  ];
}

export function createMarkdownInputRules(config: RuntimeConfig): Plugin {
  return inputRules({ rules: markdownInputRules(config) });
}

/* ------------------------------- on Enter -------------------------------- */

const FENCE_RE = /^(?:`{3,}|~{3,})\s*([A-Za-z0-9#+._-]*)$/;
const RULE_RE = /^(?:-{3,}|\*{3,}|_{3,})$/;

/** Split a Markdown table row into trimmed cells, tolerating the leading/trailing pipe. */
function tableRowCells(text: string): string[] {
  let row = text.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  return row.split("|").map((cell) => cell.trim());
}

/** `-`, `:-:`, `---:` etc. — a table delimiter row (single dash is valid GFM). */
const TABLE_DELIM = /^:?-{1,}:?$/;

/**
 * Match a delimiter line, e.g. `|-|-|-|` or `--- | :---:`.
 * Returns the per-column alignment so the generated table keeps it.
 */
function matchTableDelimiter(text: string): Array<"left" | "center" | "right" | null> | null {
  const cells = tableRowCells(text);
  if (cells.length < 1 || cells.some((c) => !TABLE_DELIM.test(c))) return null;
  return cells.map((cell) => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    return left && right ? "center" : right ? "right" : left ? "left" : null;
  });
}

/**
 * Enter on a delimiter line right after a header line turns both into a table.
 *
 * Typora-style: type `|a|b|` ↵ `|-|-|` ↵ → real table. The previous textblock
 * becomes the header row, the delimiter supplies alignment and is consumed.
 */
export function enterAsTable(): Command {
  return (state, dispatch) => {
    const block = caretTextblock(state);
    if (!block || block.start <= 0) return false;
    const align = matchTableDelimiter(block.text);
    if (!align) return false;

    const $before = state.doc.resolve(block.start - 1);
    const prev = $before.nodeBefore;
    if (!prev || !prev.isTextblock) return false;
    const prevStart = block.start - 1 - prev.nodeSize;
    const header = tableRowCells(prev.textContent);
    if (header.length !== align.length) return false;

    const $from = state.selection.$from;
    const parent = $from.node(-1);
    const index = $from.index(-1);
    const indexAfter = $from.indexAfter(-1);
    if (!parent.canReplaceWith(index, indexAfter, S.nodes.table)) return false;

    if (dispatch) {
      const cell = (text: string) => S.nodes.tableCell.create(null, text ? [S.text(text)] : []);
      const table = S.nodes.table.create({ align }, [
        S.nodes.tableRow.create(null, header.map(cell)),
        S.nodes.tableRow.create(
          null,
          align.map(() => cell("")),
        ),
      ]);
      const tr = state.tr.replaceWith(prevStart, block.end, table);
      // Caret in the first cell of the empty body row, ready to type.
      // Use the shared helper: table.nodeSize arithmetic is easy to get wrong with
      // variable-width cells and would drop the caret in the second column.
      const caret = cellContentPos(tr.doc, prevStart, 1, 0);
      tr.setSelection(TextSelection.create(tr.doc, Math.min(caret, tr.doc.content.size)));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** The block holding the caret, if it can still accept text (i.e. not an atom). */
function caretTextblock(state: EditorState): { text: string; start: number; end: number } | null {
  const { $from } = state.selection;
  if (!$from.parent.isTextblock) return null;
  return { text: $from.parent.textContent, start: $from.start(), end: $from.end() };
}

/** Enter on a lone ``` fence line opens a code block with that language. */
export function enterAsCodeBlock(): Command {
  return (state, dispatch) => {
    const block = caretTextblock(state);
    if (!block) return false;
    const match = FENCE_RE.exec(block.text.trim());
    if (!match) return false;
    const attrs = { lang: match[1] || null };
    const $from = state.selection.$from;
    if (!$from.node(-1).canReplaceWith($from.index(-1), $from.indexAfter(-1), S.nodes.codeBlock))
      return false;
    if (dispatch) {
      dispatch(
        state.tr
          .delete(block.start, block.end)
          .setBlockType(block.start, block.start, S.nodes.codeBlock, attrs),
      );
    }
    return true;
  };
}

/** Enter on a lone --- / *** / ___ line inserts a divider plus a fresh paragraph. */
export function enterAsHorizontalRule(): Command {
  return (state, dispatch) => {
    const block = caretTextblock(state);
    if (!block) return false;
    if (!RULE_RE.test(block.text.trim())) return false;
    const $from = state.selection.$from;
    const parent = $from.node(-1);
    const index = $from.index(-1);
    const indexAfter = $from.indexAfter(-1);
    if (
      !parent.canReplaceWith(index, indexAfter, S.nodes.horizontalRule) ||
      !parent.canReplaceWith(index, indexAfter, S.nodes.paragraph)
    )
      return false;
    if (dispatch) {
      const hr = S.nodes.horizontalRule.create();
      const paragraph = S.nodes.paragraph.create();
      const from = $from.before($from.depth);
      const to = $from.after($from.depth);
      const tr = state.tr.replaceWith(from, to, [hr, paragraph]);
      tr.setSelection(TextSelection.create(tr.doc, from + hr.nodeSize + 1));
      dispatch(tr);
    }
    return true;
  };
}

/** Split a task item so the new item starts unchecked (PM would copy `checked: true`). */
export function splitTaskItem(): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    let itemDepth = -1;
    for (let depth = $from.depth; depth > 0; depth--) {
      if ($from.node(depth).type === S.nodes.listItem) {
        itemDepth = depth;
        break;
      }
    }
    if (itemDepth < 0) return false;
    const item = $from.node(itemDepth);
    if (item.attrs.checked === null || item.attrs.checked === undefined) return false;
    const split = splitListItem(S.nodes.listItem);
    return split(state, (tr) => {
      if (!dispatch) return;
      const $pos = tr.doc.resolve(tr.selection.from);
      for (let depth = $pos.depth; depth > 0; depth--) {
        const node = $pos.node(depth);
        if (node.type === S.nodes.listItem && node.attrs.checked !== null) {
          tr.setNodeMarkup($pos.before(depth), null, { ...node.attrs, checked: false });
          break;
        }
      }
      dispatch(tr);
    });
  };
}

/** Enter behaviour: fence → table → divider → continue task list → exit empty list item. */
export function enterChain(exitEmptyListItem: Command): Command {
  return chainCommands(
    enterAsTable(),
    enterAsCodeBlock(),
    enterAsHorizontalRule(),
    splitTaskItem(),
    exitEmptyBlockquote(),
    exitEmptyListItem,
  );
}

/** Enter on an empty blockquote leaves the quote instead of nesting one more paragraph. */
export function exitEmptyBlockquote(): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    let quoteDepth = -1;
    for (let depth = $from.depth; depth > 0; depth--) {
      if ($from.node(depth).type === S.nodes.blockquote) {
        quoteDepth = depth;
        break;
      }
    }
    if (quoteDepth < 1) return false;
    const quote = $from.node(quoteDepth);
    const onlyChild = quote.childCount === 1 ? quote.firstChild! : null;
    if (!onlyChild || !onlyChild.isTextblock || onlyChild.content.size !== 0) return false;
    const $parent = state.doc.resolve($from.before(quoteDepth));
    const parent = $parent.parent;
    if (!parent.canReplaceWith($parent.index(), $parent.indexAfter(), S.nodes.paragraph))
      return false;
    if (dispatch) {
      const from = $from.before(quoteDepth);
      const to = $from.after(quoteDepth);
      const tr = state.tr.replaceWith(from, to, S.nodes.paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, from + 1));
      dispatch(tr);
    }
    return true;
  };
}

/**
 * Backspace at the very start of a heading drops the heading formatting first
 * (the text stays), instead of immediately merging it into the block above.
 */
export function demoteHeadingOnBackspace(): Command {
  return (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty || $from.parentOffset !== 0) return false;
    if ($from.parent.type !== S.nodes.heading) return false;
    if (dispatch) {
      dispatch(state.tr.setBlockType($from.start(), $from.end(), S.nodes.paragraph));
    }
    return true;
  };
}
