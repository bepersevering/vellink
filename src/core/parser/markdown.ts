/**
 * Markdown → DocumentIR 增量解析器。
 *
 * 技术决策（M1 探针实证，2026-11-26）：
 * - 选 @lezer/markdown 而非 tree-sitter：CodeMirror 6 原生用 Lezer，双视图同步时
 *   不会有两套 parser / 两棵语法树 / 两套 source map。且 tree-sitter-markdown npm 包
 *   只有 C 源码无 WASM，本机无 emscripten，硬走要引入额外工具链。
 * - 增量探针数据：3390 字文本改 1 字，全量 10-160ms，增量 1.5-2ms。
 * - 关键约束：增量解析后 Lezer 子树对象引用 **不复用**，所以 IR 节点 ID 必须靠
 *   结构指纹复用，不能靠对象身份。
 */

import { parser as lezerParser, GFM } from "@lezer/markdown";
import { TreeFragment, type SyntaxNode } from "@lezer/common";
import type { BlockNode, DocumentIR, InlineNode, SourceSpan } from "../ir/types";
import { splitMath, standaloneMathBlock } from "../math";
import { splitInlineStyles } from "../inline-style";
import { parseImageSize } from "../asset";
import { findFrontmatter } from "../ext-syntax";
import { findFootnotes, splitFootnoteRefs, type FootnoteRef, type Footnotes } from "../footnote";
import { classifyHtml, type HtmlRawKind } from "../html-raw";

/** 无脚注文档的共享空结果（findFootnotes 的快速路径见 parseMarkdown）。 */
const EMPTY_FOOTNOTES: Footnotes = { refs: [], defs: [] };

/** 当前解析中的脚注引用；parseMarkdown 入口设置，同步解析无并发。 */
let currentFootnoteRefs: FootnoteRef[] = [];

/** 开启 GFM：表格 / 任务列表 / 删除线 / 自动链接。注意 GFM 本身是数组，直接传入。 */
export const mdParser = lezerParser.configure(GFM);

/** 编辑描述，与 Lezer 的 Change 结构同构（自己定义避免依赖其内部类型导出）。 */
export interface Change {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

export interface ParseInput {
  source: string;
  /** 上次解析产出的片段，传入即启用增量解析；不传则全量。 */
  fragments?: readonly TreeFragment[];
  /** 相对上次 source 的编辑列表，与 fragments 配套。 */
  changes?: readonly Change[];
  /** 上一次的 IR，用于复用未变节点 ID。 */
  previous?: DocumentIR;
}

export interface ParseResult {
  ir: DocumentIR;
  /** 保存下来供下次增量解析使用。 */
  fragments: readonly TreeFragment[];
}

/* --------------------------- 稳定 ID 生成 --------------------------- */

/** FNV-1a 32 位哈希，用于结构指纹。纯函数、无依赖。 */
function hash(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * 节点结构指纹：类型 + 自身内容 + 子节点指纹摘要。
 * 不包含绝对 span，因此插入文本导致后续节点偏移平移时，未变节点指纹保持不变。
 */
function fingerprint(type: string, own: string, children: readonly string[] = []): string {
  return `${type}:${hash(own + "|" + children.join(","))}`;
}

/**
 * 从旧 IR 收集 指纹 → 可用 ID 队列。
 *
 * 增量路径只收集**编辑区间内**的块：全树遍历在 800 块文档上是每次击键 ~20ms 的最大单项，
 * 而未受编辑影响的块会被整体复用（连 id 一起），根本不需要从池里认领。判定用旧坐标（A）：
 * 块的旧 span 与编辑区间相交才算脏。边界用 `toA >= from` 的半开区间——插入正好落在块首时
 * 该块会被重映射，它的 id 必须还在池里，否则打字就会让块换 id。
 * 非增量路径（无 changes）保持全量收集，行为与从前一致。
 */
function collectOldIds(
  ir: DocumentIR | undefined,
  changes?: readonly Change[],
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (!ir) return map;
  const wanted = changes?.length
    ? ir.children.filter((b) => changes.some((c) => c.fromA < b.span.end && c.toA >= b.span.start))
    : ir.children;
  const add = (fp: string, id: string) => {
    const q = map.get(fp);
    if (q) q.push(id);
    else map.set(fp, [id]);
  };
  const inlineFp = (n: InlineNode): string => {
    const kids = "children" in n ? n.children.map(inlineFp) : [];
    switch (n.type) {
      case "text":
      case "inlineCode":
      case "inlineMath":
      case "subscript":
      case "superscript":
      case "highlight":
      case "underline":
        return fingerprint(n.type, n.value);
      case "footnoteRef":
        return fingerprint(n.type, n.label);
      case "wikiLink":
        return fingerprint(n.type, n.target);
      case "image":
        return fingerprint(
          n.type,
          n.url + n.alt + (n.title ?? "") + (n.width ?? "") + (n.height ?? "") + (n.align ?? ""),
        );
      case "link":
        return fingerprint(n.type, n.url + (n.title ?? ""), kids);
      default:
        return fingerprint(n.type, "", kids);
    }
  };
  const blockFp = (n: BlockNode): string => {
    const kids: string[] = [];
    if ("children" in n) {
      if (n.type === "table") {
        for (const row of n.children)
          for (const cell of row.children) kids.push(...cell.children.map(inlineFp));
      } else if (n.type === "list") {
        for (const item of n.children) for (const child of item.children) kids.push(blockFp(child));
      } else {
        for (const child of n.children) {
          kids.push(isBlock(child) ? blockFp(child) : inlineFp(child as InlineNode));
        }
      }
    }
    switch (n.type) {
      case "code":
      case "mathBlock":
      case "frontmatter":
        return fingerprint(n.type, (n.type === "code" ? (n.lang ?? "") : "") + n.value);
      case "toc":
        return fingerprint(n.type, "");
      case "footnoteDef":
        return fingerprint(n.type, n.label + n.text);
      case "thematicBreak":
        return fingerprint(n.type, "");
      case "heading":
        return fingerprint(n.type, String(n.depth), kids);
      case "table":
        return fingerprint(n.type, n.align.join(","), kids);
      case "list":
        return fingerprint(n.type, String(n.ordered) + (n.start ?? ""), kids);
      default:
        return fingerprint(n.type, "", kids);
    }
  };
  for (const b of wanted) add(blockFp(b), b.id);
  return map;
}

function isBlock(n: BlockNode | InlineNode): n is BlockNode {
  return (
    n.type === "paragraph" ||
    n.type === "heading" ||
    n.type === "code" ||
    n.type === "blockquote" ||
    n.type === "list" ||
    n.type === "table" ||
    n.type === "thematicBreak" ||
    n.type === "mathBlock" ||
    n.type === "frontmatter" ||
    n.type === "toc" ||
    n.type === "footnoteDef"
  );
}

/** ID 分配器：优先复用旧 ID，否则生成新的确定性 ID。 */
class IdAllocator {
  private seq = 0;
  constructor(private readonly oldIds: Map<string, string[]>) {}

  next(fp: string): string {
    const queue = this.oldIds.get(fp);
    if (queue && queue.length) return queue.shift()!;
    return `n-${hash(fp)}-${this.seq++}`;
  }
}

/* --------------------------- 语法树 → IR --------------------------- */

/** 读取节点的源文本切片。 */
function textOf(node: SyntaxNode, source: string): string {
  return source.slice(node.from, node.to);
}

/** 取某节点的直接子节点。 */
function childrenOf(node: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) out.push(c);
  return out;
}

/** 该语法节点是否只是标记符号（不作为 IR 内容节点）。 */
function isMark(name: string): boolean {
  return (
    name === "HeaderMark" ||
    name === "QuoteMark" ||
    name === "ListMark" ||
    name === "EmphasisMark" ||
    name === "StrikethroughMark" ||
    name === "CodeMark" ||
    name === "LinkMark" ||
    name === "TaskMarker" ||
    name === "TableDelimiter" ||
    name === "URL" ||
    name === "LinkTitle" ||
    name === "CodeInfo"
  );
}

/**
 * 解析行内节点。Lezer 中普通文本不是独立节点，而是标记节点之间的"空隙"，
 * 因此按子节点边界切出文本片段，生成 TextNode。
 */
function parseInline(
  parent: SyntaxNode,
  source: string,
  ids: IdAllocator,
  opts: { skipLeadingSpaces?: boolean; inTableCell?: boolean } = {},
): InlineNode[] {
  const out: InlineNode[] = [];
  let cursor = parent.from;

  const pushText = (from0: number, to: number) => {
    let from = from0;
    // 标题里 `# ` 的空格是 HeaderMark 之后的空隙，不属于正文。
    if (out.length === 0 && opts.skipLeadingSpaces)
      while (from < to && source[from] === " ") from++;
    if (to <= from) return;
    // `$...$` 在 Lezer 里是普通文本，这里按公式切开。
    // 块级 `$$...$$` 在 mapBlock 里优先处理；行内场景下也当 atom。
    for (const chunk of splitMath(source, from, to)) {
      if (chunk.kind === "text") {
        // 下标/上标/高亮与公式一样是 Lezer 不认识的行内标记，再切一层。
        for (const styled of splitInlineStyles(source, chunk.start, chunk.end)) {
          if (styled.kind === "style") {
            out.push({
              type: styled.style,
              id: ids.next(fingerprint(styled.style, styled.value)),
              span: { start: styled.start, end: styled.end },
              value: styled.value,
            });
            continue;
          }
          for (const piece of splitFootnoteRefs(
            source,
            styled.start,
            styled.end,
            currentFootnoteRefs,
          )) {
            if (piece.kind === "text") {
              out.push({
                type: "text",
                id: ids.next(fingerprint("text", piece.value)),
                span: { start: piece.start, end: piece.end },
                value: piece.value,
              });
            } else {
              out.push({
                type: "footnoteRef",
                id: ids.next(fingerprint("footnoteRef", piece.label)),
                span: { start: piece.start, end: piece.end },
                label: piece.label,
              });
            }
          }
        }
      } else {
        out.push({
          type: "inlineMath",
          id: ids.next(fingerprint("inlineMath", chunk.value)),
          span: { start: chunk.start, end: chunk.end },
          value: chunk.value,
        });
      }
    }
  };

  let skipUntil = -1;
  for (const child of childrenOf(parent)) {
    // A paired HTML atom swallows several Lezer children; ignore any that fall inside it.
    if (child.from < skipUntil) continue;

    // Raw HTML atoms: Lezer splits `<span …>…</span>` into two HTMLTag nodes and leaves the
    // text between them, so recognise the whole construct from the source slice. Only the four
    // whitelisted shapes become nodes; unknown tags remain plain text.
    if (
      opts.inTableCell &&
      child.name === "HTMLTag" &&
      /^<br\s*\/?>$/i.test(source.slice(child.from, child.to))
    ) {
      const raw = source.slice(child.from, child.to);
      pushText(cursor, child.from);
      out.push({
        type: "lineBreak",
        id: ids.next(fingerprint("lineBreak", raw)),
        span: { start: child.from, end: child.to },
        raw,
      });
      cursor = child.to;
      continue;
    }

    if (child.name === "HTMLTag" || child.name === "Comment") {
      const endOf = child.name === "Comment" ? child.to : findRawHtmlEnd(source, child.from);
      if (endOf > child.from) {
        const raw = source.slice(child.from, endOf);
        const hit = classifyHtml(raw);
        if (hit) {
          pushText(cursor, child.from);
          out.push({
            type: "htmlInline",
            id: ids.next(fingerprint("htmlInline", hit.kind + raw)),
            span: { start: child.from, end: endOf },
            kind: hit.kind as HtmlRawKind,
            raw,
            value: hit.value,
            ...(hit.color ? { color: hit.color } : {}),
          });
          cursor = endOf;
          skipUntil = endOf;
          continue;
        }
      }
    }

    // [[双链]]：Lezer 的内层 Link 不含外层方括号，这里一并吞掉，
    // 避免外层 [ ] 被当成普通文本重复输出。
    const isWiki =
      child.name === "Link" &&
      source[child.from - 1] === "[" &&
      source[child.to] === "]" &&
      !childrenOf(child).some((c) => c.name === "URL");

    const textEnd = isWiki ? child.from - 1 : child.from;
    const advanceTo = isWiki ? child.to + 1 : child.to;

    if (isMark(child.name)) {
      pushText(cursor, child.from);
      cursor = child.to;
      continue;
    }
    pushText(cursor, textEnd);

    // CommonMark forbids spaces in a link destination, so `![alt](url =300x200 #center)` is
    // parsed by Lezer as an Image with no URL child followed by literal text. Recover the whole
    // `(…)` target ourselves so size/align suffixes become a real image node instead of text.
    let extra: { rawTarget: string; span: SourceSpan } | undefined;
    let nodeEnd = advanceTo;
    if (
      child.name === "Image" &&
      source[child.to] === "(" &&
      !childrenOf(child).some((c) => c.name === "URL")
    ) {
      const close = matchingParen(source, child.to);
      if (close > child.to) {
        extra = {
          rawTarget: source.slice(child.to + 1, close),
          span: { start: child.from, end: close + 1 },
        };
        nodeEnd = close + 1;
      }
    }

    const node = mapInline(child, source, ids, extra);
    if (node) out.push(node);
    cursor = nodeEnd;
  }
  pushText(cursor, parent.to);
  return out;
}

/**
 * End offset of a raw HTML construct starting at `from`.
 * Self-contained tags use their own span; paired tags (span / video / iframe) include the closer.
 */
function findRawHtmlEnd(source: string, from: number): number {
  const closeTag = /^<(span|video|iframe)\b/i.exec(source.slice(from));
  if (!closeTag) return from;
  const re = new RegExp(`</${closeTag[1]}\\s*>`, "ig");
  re.lastIndex = from;
  const match = re.exec(source);
  return match ? match.index + match[0].length : from;
}

/** Index of the `)` matching the `(` at `open`, honouring backslash escapes; -1 if none. */
function matchingParen(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "\\") {
      i++;
      continue;
    }
    if (source[i] === "(") depth++;
    else if (source[i] === ")") {
      depth--;
      if (depth === 0) return i;
    } else if (source[i] === "\n") return -1;
  }
  return -1;
}

function mapInline(
  node: SyntaxNode,
  source: string,
  ids: IdAllocator,
  extra?: { rawTarget: string; span: SourceSpan },
): InlineNode | null {
  const span: SourceSpan = { start: node.from, end: node.to };
  const name = node.name;

  if (name === "StrongEmphasis" || name === "Emphasis" || name === "Strikethrough") {
    const type =
      name === "StrongEmphasis"
        ? "strong"
        : name === "Strikethrough"
          ? "strikethrough"
          : "emphasis";
    const kids = parseInline(node, source, ids);
    return {
      type,
      id: ids.next(
        fingerprint(
          type,
          "",
          kids.map((k) => k.id),
        ),
      ),
      span,
      children: kids,
    } as InlineNode;
  }

  if (name === "InlineCode") {
    const raw = textOf(node, source);
    let value = raw;
    if (raw.startsWith("`") && raw.endsWith("`")) value = raw.slice(1, -1);
    return { type: "inlineCode", id: ids.next(fingerprint("inlineCode", value)), span, value };
  }

  if (name === "Link" || name === "Image") {
    const kids = childrenOf(node);
    const urlNode = kids.find((c) => c.name === "URL");
    const raw = textOf(node, source);

    // 脚注引用：Lezer 把 `[^1]` 的内层当 Link，连同外层方括号识别
    if (name === "Link" && !urlNode) {
      const fm = /^\[\^([\w\u4e00-\u9fff-]+)\]$/.exec(raw);
      if (fm) {
        return {
          type: "footnoteRef",
          id: ids.next(fingerprint("footnoteRef", fm[1])),
          span,
          label: fm[1],
        };
      }
    }

    // [[双链]]：Lezer 只把内层 [双链] 当 Link（外层括号是纯文本），
    // 因此检查节点前后各一个字符是否构成额外的 [[ ]]。
    if (name === "Link" && !urlNode && source[node.from - 1] === "[" && source[node.to] === "]") {
      const target = raw.slice(1, -1);
      const wikiSpan: SourceSpan = { start: node.from - 1, end: node.to + 1 };
      return {
        type: "wikiLink",
        id: ids.next(fingerprint("wikiLink", target)),
        span: wikiSpan,
        target,
      };
    }
    // `![[Note]]` 被 Lezer 当成 Image（alt="[Note"、url 为空），先截获为嵌入链接，
    // 否则双链嵌入会退化成一张坏图，作者点不开也跳不过去。span 含前导 `!`。
    const embedMatch =
      /^!\[\[(.+)\]\]$/.exec(raw) ?? /^!\[\[(.+)\]\]$/.exec(source.slice(node.from, node.to));
    if (name === "Image" && embedMatch) {
      const target = embedMatch[1].trim();
      const embedSpan: SourceSpan = extra?.span ?? { start: node.from, end: node.to };
      return {
        type: "wikiLink",
        id: ids.next(fingerprint("wikiLink", `!${target}`)),
        span: embedSpan,
        target,
        embed: true,
      };
    }
    if (name === "Image") {
      const alt = raw.match(/^!\[([^\]]*)\]/)?.[1] ?? "";
      // A target containing spaces (size/align suffixes) isn't a Lezer URL node; use the
      // manually scanned `(…)` content in that case.
      const rawUrl = extra?.rawTarget ?? (urlNode ? textOf(urlNode, source) : "");
      const titleNode = kids.find((c) => c.name === "LinkTitle");
      const title = titleNode ? textOf(titleNode, source).replace(/^["']|["']$/g, "") : undefined;
      const sized = parseImageSize(rawUrl);
      return {
        type: "image",
        id: ids.next(
          fingerprint(
            "image",
            sized.url +
              alt +
              (title ?? "") +
              (sized.width ?? "") +
              (sized.height ?? "") +
              (sized.align ?? ""),
          ),
        ),
        span: extra?.span ?? span,
        url: sized.url,
        alt,
        ...(title ? { title } : {}),
        ...(sized.width ? { width: sized.width, height: sized.height } : {}),
        ...(sized.align ? { align: sized.align } : {}),
      };
    }
    const url = urlNode ? textOf(urlNode, source) : "";
    let children = parseInline(node, source, ids);
    // URL 与 LinkTitle 之间的空白是链接语法的一部分，不属于显示文本。
    // 去掉首尾纯空白的 text 节点，避免重新序列化时把空格带进 [] 内。
    children = children.filter(
      (c, i) =>
        !(c.type === "text" && c.value.trim() === "" && (i === 0 || i === children.length - 1)),
    );
    const title = raw.match(/"([^"]*)"\s*\)$/)?.[1];
    return {
      type: "link",
      id: ids.next(
        fingerprint(
          "link",
          url + (title ?? ""),
          children.map((c) => c.id),
        ),
      ),
      span,
      url,
      ...(title ? { title } : {}),
      children,
    };
  }

  if (name === "Autolink") {
    const value = textOf(node, source).replace(/^<|>$/g, "");
    return {
      type: "link",
      id: ids.next(fingerprint("link", value)),
      span,
      url: value,
      children: [],
    };
  }

  // 未知行内结构：降级为纯文本，保证不丢内容。
  const value = textOf(node, source);
  return { type: "text", id: ids.next(fingerprint("text", value)), span, value };
}

/** 从标题语法节点名提取层级。 */
function headingDepth(name: string): 1 | 2 | 3 | 4 | 5 | 6 {
  const digit = name.match(/[1-6]$/)?.[0];
  return (digit ? Number(digit) : 1) as 1 | 2 | 3 | 4 | 5 | 6;
}

function mapBlock(node: SyntaxNode, source: string, ids: IdAllocator): BlockNode | null {
  const span: SourceSpan = { start: node.from, end: node.to };
  const name = node.name;

  // Standalone raw HTML blocks (comments, colour spans, video, iframe) occupy their own block.
  if (name === "HTMLBlock" || name === "CommentBlock") {
    const raw = source.slice(node.from, node.to);
    const hit = classifyHtml(raw);
    if (hit) {
      return {
        type: "htmlBlock",
        id: ids.next(fingerprint("htmlBlock", hit.kind + raw)),
        span,
        kind: hit.kind as HtmlRawKind,
        raw,
        value: hit.value,
        ...(hit.color ? { color: hit.color } : {}),
      };
    }
  }

  if (/^(ATXHeading|SetextHeading)[1-6]$/.test(name)) {
    const depth = headingDepth(name);
    const kids = parseInline(node, source, ids, { skipLeadingSpaces: true });
    return {
      type: "heading",
      id: ids.next(
        fingerprint(
          "heading",
          String(depth),
          kids.map((k) => k.id),
        ),
      ),
      span,
      depth,
      children: kids,
    };
  }

  // 脚注定义 `[^1]: 内容`：Lezer 产出 LinkReference 节点
  if (name === "LinkReference") {
    const raw = textOf(node, source);
    const m = /^\[\^([\w\u4e00-\u9fff-]+)\]:\s*(.*)$/.exec(raw);
    if (m) {
      return {
        type: "footnoteDef",
        id: ids.next(fingerprint("footnoteDef", m[1] + m[2])),
        span,
        label: m[1],
        text: m[2].trim(),
      };
    }
  }

  // Lezer only emits LinkReference for `[^label]: text` when the body starts with
  // non-ASCII text; with an ASCII body it produces a Paragraph containing a Link.
  // Recognise that shape here so English footnote definitions are not lost.
  if (name === "Paragraph") {
    const raw = textOf(node, source);
    const m = /^\[\^([\w\u4e00-\u9fff-]+)\]:\s*(.*)$/.exec(raw);
    if (m) {
      return {
        type: "footnoteDef",
        id: ids.next(fingerprint("footnoteDef", m[1] + m[2])),
        span,
        label: m[1],
        text: m[2].trim(),
      };
    }
  }

  // 独占一行的 [TOC]：Lezer 当普通段落，截住换成目录占位节点。
  if (name === "Paragraph" && /^\s*\[TOC\]\s*$/i.test(textOf(node, source))) {
    return {
      type: "toc",
      id: ids.next(fingerprint("toc", "")),
      span,
    };
  }

  // 独占一段的 `$$...$$`：Lezer 把它当普通段落，这里先截住。
  const math = name === "Paragraph" ? standaloneMathBlock(source, node.from, node.to) : null;
  if (math) {
    return {
      type: "mathBlock",
      id: ids.next(fingerprint("mathBlock", math.value)),
      span: { start: math.start, end: math.end },
      value: math.value,
    };
  }

  if (name === "Paragraph") {
    const kids = parseInline(node, source, ids);
    return {
      type: "paragraph",
      id: ids.next(
        fingerprint(
          "paragraph",
          "",
          kids.map((k) => k.id),
        ),
      ),
      span,
      children: kids,
    };
  }

  if (name === "FencedCode" || name === "IndentedCode") {
    const info = childrenOf(node).find((c) => c.name === "CodeInfo");
    const lang = info ? textOf(info, source).trim().split(/\s+/)[0] : undefined;
    const raw = textOf(node, source);
    // 去掉围栏行与结尾围栏，保留正文（含内部换行）。
    let value = raw;
    if (name === "FencedCode") {
      const firstNl = raw.indexOf("\n");
      value = firstNl >= 0 ? raw.slice(firstNl + 1) : "";
      value = value.replace(/\n[`~]{3,}\s*$/, "");
    }
    return {
      type: "code",
      id: ids.next(fingerprint("code", (lang ?? "") + value)),
      span,
      ...(lang ? { lang } : {}),
      value,
    };
  }

  if (name === "Blockquote") {
    const kids = childrenOf(node)
      .filter((c) => c.name !== "QuoteMark")
      .map((c) => mapBlock(c, source, ids))
      .filter((b): b is BlockNode => b !== null);
    return {
      type: "blockquote",
      id: ids.next(
        fingerprint(
          "blockquote",
          "",
          kids.map((k) => k.id),
        ),
      ),
      span,
      children: kids,
    };
  }

  if (name === "BulletList" || name === "OrderedList") {
    const items = childrenOf(node)
      .filter((c) => c.name === "ListItem")
      .map((item) => {
        const itemKids = childrenOf(item);
        const task = itemKids.find((c) => c.name === "Task");
        const marker = task ? childrenOf(task).find((c) => c.name === "TaskMarker") : undefined;
        const checked = marker ? /[xX]/.test(textOf(marker, source)) : undefined;
        const blocks: BlockNode[] = itemKids
          .filter((c) => c.name !== "ListMark" && c.name !== "Task")
          .map((c) => mapBlock(c, source, ids))
          .filter((b): b is BlockNode => b !== null);
        // 任务项文本（如 "- [x] 完成项" 的 "完成项"）是 Task 节点内 TaskMarker
        // 之后的空隙，没有独立 Paragraph 包装。用 parseInline 提取成段落，
        // 否则整段内容会被 filter 掉。
        if (task) {
          const taskKids = parseInline(task, source, ids, { skipLeadingSpaces: true });
          if (taskKids.length) {
            const taskSpan: SourceSpan = { start: task.from, end: task.to };
            blocks.unshift({
              type: "paragraph",
              id: ids.next(
                fingerprint(
                  "paragraph",
                  "task",
                  taskKids.map((k) => k.id),
                ),
              ),
              span: taskSpan,
              children: taskKids,
            });
          }
        }
        const itemSpan: SourceSpan = { start: item.from, end: item.to };
        return {
          type: "listItem" as const,
          id: ids.next(
            fingerprint(
              "listItem",
              checked === undefined ? "" : String(checked),
              blocks.map((b) => b.id),
            ),
          ),
          span: itemSpan,
          ...(checked === undefined ? {} : { checked }),
          children: blocks,
        };
      });
    const ordered = name === "OrderedList";
    const start = ordered ? Number(textOf(node, source).match(/^\s*(\d+)/)?.[1] ?? 1) : undefined;
    return {
      type: "list",
      id: ids.next(
        fingerprint(
          "list",
          String(ordered) + (start ?? ""),
          items.map((i) => i.id),
        ),
      ),
      span,
      ordered,
      ...(start && start !== 1 ? { start } : {}),
      children: items,
    };
  }

  if (name === "Table") {
    const rows = childrenOf(node)
      .filter((c) => c.name === "TableHeader" || c.name === "TableRow")
      .map((row) => {
        const cells = childrenOf(row)
          .filter((c) => c.name === "TableCell")
          .map((cell) => {
            const kids = parseInline(cell, source, ids, { inTableCell: true });
            return {
              type: "tableCell" as const,
              id: ids.next(
                fingerprint(
                  "tableCell",
                  "",
                  kids.map((k) => k.id),
                ),
              ),
              span: { start: cell.from, end: cell.to } as SourceSpan,
              children: kids,
            };
          });
        return {
          type: "tableRow" as const,
          id: ids.next(
            fingerprint(
              "tableRow",
              "",
              cells.map((c) => c.id),
            ),
          ),
          span: { start: row.from, end: row.to } as SourceSpan,
          children: cells,
        };
      });
    // 分隔行的对齐标记：|---|---:|:---:| → [null,right,center]
    // 注意单元格之间的分隔符也叫 TableDelimiter（单个 |），
    // 分隔行是覆盖整行的那个，取跨度最长的。
    const delims = childrenOf(node).filter((c) => c.name === "TableDelimiter");
    const delim = delims.sort((a, b) => b.to - b.from - (a.to - a.from))[0];
    const align: Array<"left" | "center" | "right" | null> = delim
      ? textOf(delim, source)
          .split("|")
          .filter((s) => s.trim())
          .map((s) => {
            const t = s.trim();
            if (t.startsWith(":") && t.endsWith(":")) return "center";
            if (t.endsWith(":")) return "right";
            if (t.startsWith(":")) return "left";
            return null;
          })
      : [];
    return {
      type: "table",
      id: ids.next(
        fingerprint(
          "table",
          align.join(","),
          rows.map((r) => r.id),
        ),
      ),
      span,
      align,
      children: rows,
    };
  }

  if (name === "HorizontalRule" || name === "ThematicBreak") {
    return { type: "thematicBreak", id: ids.next(fingerprint("thematicBreak", "")), span };
  }

  return null;
}

/* ------------------------------ 块级复用 ------------------------------ */

/**
 * 把"新文本"的 offset 反向映射回"旧文本"坐标。
 * 落在插入区内部（无法确定对应旧位置）时返回 null。
 */
/**
 * 把新坐标反推回旧坐标；落在本次插入内容里时返回 null（脏区）。
 *
 * `sortedChanges` 必须已按 fromB 排序——2400 块的文档上这个函数每个块调用两次，
 * 排序提升到循环外做一次，而不是在这里排 4800 次，是白捡的几毫秒。
 */
export function unshiftOffset(offset: number, sortedChanges: readonly Change[]): number | null {
  let result = offset;
  for (const c of sortedChanges) {
    const inserted = c.toB - c.fromB;
    const deleted = c.toA - c.fromA;
    if (result < c.fromB) break;
    if (result < c.toB) return null; // 落在本次插入的内容里 → 脏区
    result -= inserted - deleted;
  }
  return result;
}

/**
 * 把整棵子树的 span 平移 delta。
 *
 * 复用块时只改顶层 span 是不够的：块内每个行内节点都带自己的 span，一旦块整体位移
 * （在前面插了字），子节点的坐标就会停留在旧文档里。视图靠这些 span 做双向映射，
 * 错一格光标就跳错位置——这是「复用」最容易埋的静默错误。
 */
function shiftSpans<T>(value: T, delta: number): T {
  if (!delta) return value;
  if (Array.isArray(value)) {
    return value.map((item) => shiftSpans(item, delta)) as unknown as T;
  }
  if (value && typeof value === "object") {
    // 展开运算符 + 覆盖，而不是 Object.entries 逐键重建：中段编辑时后半文档的每个节点
    // 都要走一遍这里，前者比后者快约 3 倍（2400 块文档上省 ~4ms/击键）。
    const node = value as { span?: SourceSpan; children?: unknown };
    const out = { ...(value as Record<string, unknown>) };
    if (node.span) out.span = { start: node.span.start + delta, end: node.span.end + delta };
    if (Array.isArray(node.children)) out.children = node.children.map((c) => shiftSpans(c, delta));
    return out as T;
  }
  return value;
}

/**
 * 对未受编辑影响的顶层块，直接复用旧 IR 子树，只更新 span。
 * 判定依据：新块的 span 反向映射回旧坐标后，与旧块 span 完全一致
 * （意味着源文本逐字未变，类型与子树必然相同）。
 * index 错位的块反向映射不会匹配，自动走重新映射路径，不会误复用。
 */
function reuseUnchangedBlocks(
  syntaxBlocks: SyntaxNode[],
  previous: DocumentIR | undefined,
  changes: readonly Change[] | undefined,
  source: string,
  ids: IdAllocator,
): BlockNode[] {
  if (!previous || !changes || !changes.length) {
    return syntaxBlocks
      .map((n) => mapBlock(n, source, ids))
      .filter((b): b is BlockNode => b !== null);
  }

  // 编辑区间是否与块 span 相交。等长替换时 span 完全不变，
  // 仅靠 unshiftOffset 边界比对会误判为"未变"而复用旧内容——必须显式排除。
  const dirty = (from: number, to: number) => changes.some((c) => c.fromB < to && c.toB > from);
  // 同一判定的旧坐标版：块在**旧坐标**里不与任何编辑区间相交时，新坐标又能精确映射回
  // 旧 span，则内容逐字未变是数学事实（源码只在编辑区间内不同），不必再做 memcmp。
  // memcmp 只留给被编辑波及的块——R1 的边界 bug 正是出在这些块上。
  const oldDirty = (from: number, to: number) => changes.some((c) => c.fromA < to && c.toA >= from);

  const sortedChanges = [...changes].sort((a, b) => a.fromB - b.fromB);
  const out: BlockNode[] = [];
  for (let i = 0; i < syntaxBlocks.length; i++) {
    const node = syntaxBlocks[i];
    const old = previous.children[i];
    const oldStart = unshiftOffset(node.from, sortedChanges);
    const oldEnd = unshiftOffset(node.to, sortedChanges);

    if (
      old &&
      !dirty(node.from, node.to) &&
      oldStart !== null &&
      oldEnd !== null &&
      old.span.start === oldStart &&
      old.span.end === oldEnd &&
      // 坐标相等不等于内容相同：删除正好落在块的边界上时，新块的结束位置会映射回旧块的
      // 结束位置（"## 小" 的 30..34 反向映射成 "## 小节" 的 30..35），复用它就复活了刚
      // 删掉的字符。被编辑波及的块直接比文本；远离编辑的块免比（95KB × 数千块，
      // 每次击键省下 ~1-2ms 的切片与 memcmp）。
      (!oldDirty(old.span.start, old.span.end) ||
        previous.source.slice(old.span.start, old.span.end) === source.slice(node.from, node.to))
    ) {
      // 整棵子树未变：复用节点与 id，把整棵树的 span 平移到新坐标
      // （只改顶层会让块外位移后的子节点坐标停留在旧文档里）
      out.push(shiftSpans(old, node.from - old.span.start));
    } else {
      const block = mapBlock(node, source, ids);
      if (block) out.push(block);
    }
  }
  return out;
}

/* ------------------------------ 公共 API ------------------------------ */

/**
 * 解析 Markdown 为 DocumentIR。
 *
 * 增量用法：
 * ```ts
 * const first = parseMarkdown({ source: text });
 * const second = parseMarkdown({
 *   source: newText,
 *   fragments: first.fragments,
 *   changes: [{ fromA: p, toA: p, fromB: p, toB: p + 1 }],
 * });
 * ```
 */
export function parseMarkdown(input: ParseInput): ParseResult {
  const { source, fragments, changes, previous } = input;
  // 绝大多数文档没有脚注：findFootnotes 会分配 source.length 长的标记数组并逐行扫描，
  // 95KB 文档每次击键白付 ~3ms。子串探测是原生操作，[^] 一个字节级检查就够安全——
  // 只要源码里没有 "[^" 这个字面序列，就不可能存在脚注语法。
  const footnotes = source.includes("[^") ? findFootnotes(source) : EMPTY_FOOTNOTES;
  currentFootnoteRefs = footnotes.refs;

  let tree;
  if (fragments && fragments.length && changes && changes.length) {
    tree = mdParser.parse(source, TreeFragment.applyChanges(fragments, changes));
  } else if (fragments && fragments.length) {
    tree = mdParser.parse(source, fragments);
  } else {
    tree = mdParser.parse(source);
  }

  const ids = new IdAllocator(collectOldIds(previous, changes));
  const children = reuseUnchangedBlocks(childrenOf(tree.topNode), previous, changes, source, ids);

  // frontmatter 在 Lezer 里被拆成 thematicBreak + 若干段落，用纯函数
  // 精确切出后合成一个块；其余块的 span 不变，不影响增量映射。
  const fm = findFrontmatter(source);
  let finalChildren = children;
  if (fm) {
    const fmNode: BlockNode = {
      type: "frontmatter",
      id: ids.next(fingerprint("frontmatter", fm.yaml)),
      span: { start: fm.start, end: fm.end },
      value: fm.yaml,
    };
    finalChildren = [
      fmNode,
      ...children.filter((b) => b.span.start >= fm.end || b.span.end <= fm.start),
    ];
  }

  return {
    ir: { children: finalChildren, source, version: (previous?.version ?? 0) + 1 },
    fragments: TreeFragment.addTree(tree),
  };
}
