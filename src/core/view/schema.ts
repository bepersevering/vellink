/**
 * Vellink 的 ProseMirror schema —— WYSIWYG 视图的数据模型。
 * 与 DocumentIR 的节点类型一一对应，但不是 IR 本身（IR 仍是唯一真源，含 source map）。
 *
 * 关键：这是一棵"无 markdown 标记"的树。源码里的 #、**、`、[]() 等标记
 * 在 PM 里表现为 heading 节点类型 / strong/em/code mark，不占文本内容。
 * 光标映射的难点正是这套"标记字符 ↔ 节点/mark 边界"的坐标换算。
 */
import { Schema, type MarkType, type NodeType } from "prosemirror-model";
import { headingAnchor } from "../ext-syntax";

export const vellinkSchema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: {
      content: "inline*",
      group: "block",
      parseDOM: [{ tag: "p" }],
      toDOM: () => ["p", 0],
    },
    heading: {
      content: "inline*",
      group: "block",
      attrs: { level: { default: 1 } },
      parseDOM: [
        { tag: "h1", attrs: { level: 1 } },
        { tag: "h2", attrs: { level: 2 } },
        { tag: "h3", attrs: { level: 3 } },
      ],
      toDOM: (node) => [`h${node.attrs.level}`, { id: headingAnchor(node.textContent) }, 0],
    },
    blockquote: {
      content: "block+",
      group: "block",
      parseDOM: [{ tag: "blockquote" }],
      toDOM: () => ["blockquote", 0],
    },
    bulletList: {
      content: "listItem+",
      group: "block",
      parseDOM: [{ tag: "ul" }],
      toDOM: () => ["ul", 0],
    },
    orderedList: {
      content: "listItem+",
      group: "block",
      attrs: { start: { default: 1 } },
      parseDOM: [{ tag: "ol" }],
      toDOM: (node) => ["ol", node.attrs.start === 1 ? {} : { start: node.attrs.start }, 0],
    },
    listItem: {
      content: "paragraph block*",
      group: "listItem",
      attrs: { checked: { default: null } },
      parseDOM: [{ tag: "li" }],
      toDOM: (node) => {
        const attrs =
          node.attrs.checked === null ? {} : { "data-checked": String(node.attrs.checked) };
        return ["li", attrs, 0];
      },
    },
    codeBlock: {
      content: "text*",
      group: "block",
      attrs: { lang: { default: null } },
      marks: "",
      parseDOM: [{ tag: "pre" }],
      toDOM: (node) => [
        "pre",
        node.attrs.lang ? { "data-lang": node.attrs.lang } : {},
        ["code", 0],
      ],
    },
    // Generic extension block: the fence language decides which plugin renderer fills it.
    // The core owns the atom; plugins only supply rendering behaviour.
    extensionBlock: {
      group: "block",
      atom: true,
      attrs: { lang: {}, code: {} },
      parseDOM: [
        {
          tag: "div[data-extension-block]",
          getAttrs: (dom) => ({
            lang: (dom as HTMLElement).getAttribute("data-extension-block") ?? "",
            code: (dom as HTMLElement).getAttribute("data-extension-code") ?? "",
          }),
        },
      ],
      toDOM: (node) => [
        "div",
        {
          class: "vellink-extension-block",
          "data-extension-block": String(node.attrs.lang ?? ""),
          "data-extension-code": String(node.attrs.code ?? ""),
          "data-extension-state": "pending",
        },
        `${String(node.attrs.lang ?? "")}: ${String(node.attrs.code ?? "").slice(0, 60)}`,
      ],
    },
    horizontalRule: { group: "block", parseDOM: [{ tag: "hr" }], toDOM: () => ["hr"] },
    table: {
      content: "tableRow+",
      group: "block",
      // 对齐信息必须从 IR 带进来，否则 WYSIWYG 编辑后序列化会丢失 align
      attrs: { align: { default: null } },
      parseDOM: [{ tag: "table" }],
      // ProseMirror needs a single `0` hole here to map positions for editing, so rows must
      // stay as children. Carry per-column alignment as CSS variables instead: the stylesheet
      // maps nth-child → the right variable, and the first row gets header styling.
      toDOM: (node) => {
        const align = (node.attrs.align ?? []) as Array<"left" | "center" | "right" | null>;
        // CSS custom properties only take effect through `style`, never as plain attributes.
        const style = align
          .map((value, index) => `--col-align-${index + 1}:${value ?? "left"}`)
          .join(";");
        return ["table", style ? { style } : {}, ["tbody", 0]];
      },
    },
    tableRow: {
      content: "tableCell+",
      group: "tableRow",
      parseDOM: [{ tag: "tr" }],
      toDOM: () => ["tr", 0],
    },
    tableCell: {
      content: "inline*",
      group: "tableCell",
      parseDOM: [{ tag: "td" }],
      toDOM: () => ["td", 0],
    },
    text: { group: "inline" },
    hardBreak: { group: "inline", inline: true, parseDOM: [{ tag: "br" }], toDOM: () => ["br"] },
    // 图片是 atom：光标不进内部，反向序列化时从 attrs 还原 markdown，
    // 不用拿 alt 文本占位——那样 WYSIWYG 里永远看不到图。
    image: {
      inline: true,
      group: "inline",
      atom: true,
      attrs: {
        src: {},
        alt: { default: "" },
        title: { default: null },
        width: { default: null },
        height: { default: null },
        align: { default: null },
      },
      parseDOM: [
        {
          tag: "img",
          getAttrs: (dom) => {
            const el = dom as HTMLElement;
            const raw = el.getAttribute("align");
            return {
              src: el.getAttribute("src") ?? "",
              alt: el.getAttribute("alt") ?? "",
              title: el.getAttribute("title") || null,
              align: raw === "left" || raw === "center" || raw === "right" ? raw : null,
            };
          },
        },
      ],
      toDOM: (node) => [
        "img",
        {
          src: String(node.attrs.src ?? ""),
          alt: String(node.attrs.alt ?? ""),
          ...(node.attrs.title ? { title: String(node.attrs.title) } : {}),
          ...(node.attrs.width ? { width: String(node.attrs.width) } : {}),
          ...(node.attrs.height ? { height: String(node.attrs.height) } : {}),
          ...(node.attrs.align
            ? {
                align: String(node.attrs.align),
                class: `img-align-${String(node.attrs.align)}`,
              }
            : {}),
        },
      ],
    },
    // 公式是 atom：schema 只输出占位 DOM，真正的 KaTeX 渲染在视图层
    // （core/view/math-view.ts）做。这样 schema 保持纯数据，node 测试
    // 不需要 DOM，浏览器里又能看到排版好的公式。
    inlineMath: {
      inline: true,
      group: "inline",
      atom: true,
      attrs: { value: {} },
      parseDOM: [
        {
          tag: "span[data-math]",
          getAttrs: (dom) => ({ value: (dom as HTMLElement).getAttribute("data-math") ?? "" }),
        },
      ],
      toDOM: (node) => [
        "span",
        { class: "vellink-math", "data-math": String(node.attrs.value ?? "") },
        `$${String(node.attrs.value ?? "")}$`,
      ],
    },
    // Raw HTML atoms render as labelled placeholders in WYSIWYG: the editable surface never
    // injects user HTML into the DOM (XSS), while exports emit a sanitised representation.
    htmlInline: {
      inline: true,
      group: "inline",
      atom: true,
      attrs: { kind: {}, raw: {}, value: {}, color: { default: null } },
      parseDOM: [
        {
          tag: "span[data-html-raw]",
          getAttrs: (dom) => {
            const el = dom as HTMLElement;
            return {
              kind: el.getAttribute("data-html-kind") ?? "comment",
              raw: el.getAttribute("data-html-raw") ?? "",
              value: el.getAttribute("data-html-value") ?? "",
              color: el.getAttribute("data-html-color"),
            };
          },
        },
      ],
      toDOM: (node) => [
        "span",
        {
          class: "vellink-html-raw",
          "data-html-kind": String(node.attrs.kind ?? ""),
          "data-html-raw": String(node.attrs.raw ?? ""),
          "data-html-value": String(node.attrs.value ?? ""),
          ...(node.attrs.color ? { "data-html-color": String(node.attrs.color) } : {}),
        },
        String(node.attrs.raw ?? ""),
      ],
    },
    htmlBlock: {
      group: "block",
      atom: true,
      attrs: { kind: {}, raw: {}, value: {}, color: { default: null } },
      parseDOM: [
        {
          tag: "div[data-html-block]",
          getAttrs: (dom) => {
            const el = dom as HTMLElement;
            return {
              kind: el.getAttribute("data-html-kind") ?? "comment",
              raw: el.getAttribute("data-html-raw") ?? "",
              value: el.getAttribute("data-html-value") ?? "",
              color: el.getAttribute("data-html-color"),
            };
          },
        },
      ],
      toDOM: (node) => [
        "div",
        {
          class: "vellink-html-block",
          "data-html-kind": String(node.attrs.kind ?? ""),
          "data-html-block": String(node.attrs.raw ?? ""),
          "data-html-value": String(node.attrs.value ?? ""),
          ...(node.attrs.color ? { "data-html-color": String(node.attrs.color) } : {}),
        },
        String(node.attrs.raw ?? ""),
      ],
    },
    mathBlock: {
      group: "block",
      atom: true,
      attrs: { value: {} },
      parseDOM: [
        {
          tag: "div[data-math-block]",
          getAttrs: (dom) => ({
            value: (dom as HTMLElement).getAttribute("data-math-block") ?? "",
          }),
        },
      ],
      toDOM: (node) => [
        "div",
        { class: "vellink-mathblock", "data-math-block": String(node.attrs.value ?? "") },
        `$$${String(node.attrs.value ?? "")}$$`,
      ],
    },
    frontmatter: {
      group: "block",
      atom: true,
      attrs: { value: {} },
      parseDOM: [
        {
          tag: "div[data-frontmatter]",
          getAttrs: (dom) => ({
            value: (dom as HTMLElement).getAttribute("data-frontmatter") ?? "",
          }),
        },
      ],
      toDOM: (node) => [
        "div",
        { class: "vellink-frontmatter", "data-frontmatter": String(node.attrs.value ?? "") },
        "文档属性",
      ],
    },
    toc: {
      group: "block",
      atom: true,
      parseDOM: [{ tag: "div[data-toc]" }],
      toDOM: () => ["div", { class: "vellink-toc", "data-toc": "" }, "[TOC]"],
    },
    footnoteRef: {
      inline: true,
      group: "inline",
      atom: true,
      attrs: { label: {} },
      parseDOM: [
        {
          tag: "sup[data-footnote]",
          getAttrs: (dom) => ({ label: (dom as HTMLElement).getAttribute("data-footnote") ?? "" }),
        },
      ],
      toDOM: (node) => [
        "sup",
        { class: "vellink-footnote-ref", "data-footnote": String(node.attrs.label ?? "") },
        `[^${String(node.attrs.label ?? "")}]`,
      ],
    },
    footnoteDef: {
      group: "block",
      atom: true,
      attrs: { label: {}, text: {} },
      parseDOM: [
        {
          tag: "div[data-footnote-def]",
          getAttrs: (dom) => ({
            label: (dom as HTMLElement).getAttribute("data-footnote-def") ?? "",
            text: (dom as HTMLElement).getAttribute("data-text") ?? "",
          }),
        },
      ],
      toDOM: (node) => [
        "div",
        {
          class: "vellink-footnote-def",
          "data-footnote-def": String(node.attrs.label ?? ""),
          "data-text": String(node.attrs.text ?? ""),
        },
        `[^${String(node.attrs.label ?? "")}]: ${String(node.attrs.text ?? "")}`,
      ],
    },
  },
  marks: {
    strong: { parseDOM: [{ tag: "strong" }, { tag: "b" }], toDOM: () => ["strong", 0] },
    em: { parseDOM: [{ tag: "em" }, { tag: "i" }], toDOM: () => ["em", 0] },
    strikethrough: {
      parseDOM: [{ tag: "s" }, { tag: "del" }, { tag: "strike" }],
      toDOM: () => ["s", 0],
    },
    underline: { parseDOM: [{ tag: "u" }], toDOM: () => ["u", 0] },
    code: { parseDOM: [{ tag: "code" }], toDOM: () => ["code", 0] },
    subscript: { parseDOM: [{ tag: "sub" }], toDOM: () => ["sub", 0] },
    superscript: { parseDOM: [{ tag: "sup" }], toDOM: () => ["sup", 0] },
    highlight: { parseDOM: [{ tag: "mark" }], toDOM: () => ["mark", 0] },
    link: {
      attrs: { href: {}, title: { default: null } },
      inclusive: false,
      parseDOM: [
        {
          tag: "a",
          getAttrs: (dom) => ({ href: (dom as HTMLElement).getAttribute("href") ?? "" }),
        },
      ],
      toDOM: (mark) => [
        "a",
        { href: mark.attrs.href, ...(mark.attrs.title ? { title: mark.attrs.title } : {}) },
        0,
      ],
    },
    wikiLink: {
      attrs: { target: {}, embed: { default: false } },
      inclusive: false,
      parseDOM: [
        {
          tag: "span[data-wikilink]",
          getAttrs: (dom) => ({
            target: (dom as HTMLElement).getAttribute("data-wikilink") ?? "",
            embed: (dom as HTMLElement).getAttribute("data-embed") === "true",
          }),
        },
      ],
      toDOM: (mark) =>
        mark.attrs.embed
          ? [
              "span",
              {
                "data-wikilink": mark.attrs.target,
                "data-embed": "true",
                contenteditable: "false",
              },
              0,
            ]
          : ["span", { "data-wikilink": mark.attrs.target }, 0],
    },
  },
  topNode: "doc",
});

export type PMNodeType = NodeType;
export type PMMarkType = MarkType;

export const T = vellinkSchema.nodes;
export const M = vellinkSchema.marks;
