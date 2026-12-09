import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { EditorState, Plugin, PluginKey, TextSelection } from "prosemirror-state";
import { Decoration, DecorationSet, EditorView } from "prosemirror-view";
import { baseKeymap, chainCommands, toggleMark } from "prosemirror-commands";
import { keymap } from "prosemirror-keymap";
import type { DocumentIR } from "../core/ir/types";
import { requireRuntimeConfig, type RuntimeConfig } from "../core/runtime-config";
import type { DocumentStore } from "../core/store";
import { vellinkSchema } from "../core/view/schema";
import { ViewBridge } from "../core/view/sync";
import { expandReplacement, findMatches } from "../core/find";
import { buildPMTextMap, locateInPM } from "../core/find-pm";
import { isImageType } from "../core/asset";
import { diagnostics } from "../core/diagnostics";
import { lineAt, TextStats } from "../core/text/stats";
import { renderMath } from "../core/view/math-view";
import type { RefDoc } from "../core/block-refs";
import { useEmbedCards } from "./useEmbedCards";
import { renderExtSyntax } from "../core/view/ext-view";
import { renderFrontmatterCards } from "./frontmatter-cards";
import { renderExtensionBlocks, resetExtensionBlocks } from "../core/view/block-renderers";
import { registerBuiltinBlockRenderers } from "../core/view/builtin-renderers";
import { clipboardHtml, htmlToMarkdown } from "../core/paste-html";
import { createHighlightPlugin } from "../core/view/highlight-plugin";
import { createAutoPairPlugin } from "../core/view/auto-pair";
import { createEmojiPlugin } from "../core/view/emoji-plugin";
import {
  createMarkdownInputRules,
  demoteHeadingOnBackspace,
  enterChain,
} from "../core/view/input-rules";
import { undoInputRule } from "prosemirror-inputrules";
import { convertListCommand, exitEmptyListItem } from "../core/view/list-type";
import { runFormatCommand } from "../core/view/format-commands";
import { wordDeleteKeymap } from "../core/view/edit-commands";
import { codeBlockEnter } from "../core/view/code-indent-command";
import { tableKeymap } from "../core/view/editor-keymap";
import { multiCursorPlugin } from "../core/view/multi-cursor";
import { useBreadcrumbs } from "./app/useBreadcrumbs";
import { moveTableCell } from "../core/view/table-move";
import {
  columnAlign,
  inTable,
  tableCommand,
  type TableAction,
  type TableAlign,
} from "../core/view/table-edit";
import { codeBlockAt, setCodeBlockLang } from "../core/view/code-lang-edit";
import { TableToolbar } from "./TableToolbar";
import {
  attachTableWidthDrag,
  createTableWidthPlugin,
  tableWidthPluginKey,
} from "../core/view/table-width-plugin";
import type { TableWidthStore } from "../core/table-width-store";
import { CodeLangPicker, type CodeAnchor } from "./CodeLangPicker";
import { ImageLightbox } from "./ImageLightbox";
import { collectImages, findImageIndex, type GalleryImage } from "../core/lightbox";
import { t } from "../i18n";
import { readText } from "../core/copy-source";
import { ContextMenu } from "./ContextMenu";
import { pluginContextGroups } from "./editor-plugin-menus";
import { useEditorContextMenu } from "./editor-context-actions";
import { SourceEditor, type SourceEditorHandle } from "./SourceEditor";
import { FindBar } from "./FindBar";

export type EditorMode = "wysiwyg" | "source";

/** 传给状态栏的实时统计，也作为双视图已接通的可观测证据。 */
export interface DocStats {
  line: number;
  chars: number;
  pm: number;
  source: number;
  /** 阅读时间（分钟），由增量统计器维护，无需把全文再扫一遍。 */
  reading: number;
}

/** 暴露给 App 的编辑入口——撤销权威在 DocumentStore，定位走 source map。 */
export interface EditorHandle {
  undo(): boolean;
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  /**
   * 跳到源码偏移（大纲点击 / 全库搜索命中），两种视图都支持。
   * 给了 `length` 就顺带选中那一段，让用户看见「就是这里」。
   */
  seek(offset: number, length?: number): boolean;
  /**
   * 当前选区在源码坐标系里的区间（导出用）。
   * 两个视图各算各的，`pmToSource` 换到同一套偏移；没有选区返回 null。
   */
  selectionRange(): { from: number; to: number } | null;
  /** 在当前光标/选区插入一段 Markdown（图片粘贴用），和打字共用一次撤销。 */
  insertMarkdown(text: string, options?: { block?: boolean }): boolean;
  /** Replace the whole document (version restore); one undo step via DocumentStore. */
  replaceAll(source: string): boolean;
  /**
   * Replace a source-coordinate range with new text (AI selection ops).
   * One undo step via DocumentStore; keeps the caret at the end of the inserted text.
   */
  replaceRange(from: number, to: number, text: string): boolean;
  /** Typora-style format command; id is the short key in formatCommands. */
  runFormat(id: string): boolean;
  /** Paste clipboard text verbatim, bypassing the HTML→Markdown converter. */
  pastePlain(): Promise<boolean>;
  /** 打开查找替换浮层（⌘F）；已有选区时以选区为初始查询。 */
  openFind(): void;
  closeFind(): void;
  /** 编辑区滚动位置：切换文档标签时保存/恢复阅读位置（G10）。 */
  scrollTop(): number;
  setScrollTop(value: number): void;
}

interface Props {
  /** 显式运行上下文：编辑器、渲染器与插件宿主共用同一份配置快照。 */
  config: RuntimeConfig;
  /** 当前文档的撤销权威，由 Workspace 持有，切换文档时整体替换。 */
  store: DocumentStore | null;
  docId: string;
  /** 稳定标识：改名只变 docId（路径）不变 docUid；源码视图用它做 key 以免重建 CodeMirror。 */
  docUid: string;
  docName: string;
  mode: EditorMode;
  onStats?: (stats: DocStats) => void;
  /** 替换结果之类的轻提示，交给 App 的 toast。 */
  onNotify?: (message: string) => void;
  /** 打开文档属性面板（点击 frontmatter 卡片）。 */
  onEditProperties?: () => void;
  /** 浏览器拼写检查（仅富文本视图；源码视图故意不启用）。 */
  spellcheck?: boolean;
  /** 粘进来 / 拖进来的图片，由 App 决定落盘方式，再回调本组件插入。 */
  onImages?: (files: File[]) => void;
  /** 打字机模式：当前行保持在窗口垂直中央。 */
  typewriter?: boolean;
  /** 聚焦段落：当前段落清晰，其余淡化。 */
  focusLines?: boolean;
  /** Bumped when plugin/built-in renderer settings change, so rendered blocks refresh. */
  settingsVersion?: number;
  onRunPluginCommand?: (id: string) => Promise<{ ok: boolean; notified: boolean }> | undefined;
  /** Active locale: widget cards are rebuilt when it changes. */
  locale?: string;
  /** Local-only column widths; Markdown itself has no syntax for them. */
  tableWidthStore?: TableWidthStore;
  /** G5: library snapshots used to expand `![[note]]` embeds into read-only cards. */
  getEmbedDocs?: () => readonly RefDoc[];
}

/* ------------------------------ 查找高亮（PM 侧） ------------------------------ */

interface FindDecorState {
  ranges: ReadonlyArray<{ from: number; to: number }>;
  current: number;
}

const emptyFind: FindDecorState = { ranges: [], current: -1 };

const findPluginKey = new PluginKey<FindDecorState>("vellink-find");

/**
 * 命中高亮。
 *
 * 走 plugin meta 而不是整篇重绘：查找不产生任何文档变更，装饰器只负责
 * 让用户看见「都在哪、现在在哪一处」。
 */
const findPlugin = new Plugin<FindDecorState>({
  key: findPluginKey,
  state: {
    init: () => emptyFind,
    apply(tr, value) {
      const meta = tr.getMeta(findPluginKey) as FindDecorState | undefined;
      if (meta) return meta;
      return tr.docChanged ? emptyFind : value;
    },
  },
  props: {
    decorations(state) {
      const value = findPluginKey.getState(state);
      if (!value || value.ranges.length === 0) return null;
      const size = state.doc.content.size;
      const decorations = value.ranges.map((range, index) =>
        Decoration.inline(Math.min(range.from, size), Math.min(range.to, size), {
          class: index === value.current ? "find-hit find-hit-on" : "find-hit",
        }),
      );
      return DecorationSet.create(state.doc, decorations);
    },
  },
});

/** 一处命中在「当前视图坐标」里的位置。 */
interface Hit {
  from: number;
  to: number;
  /** 命中原文，替换时回填 $&。 */
  text: string;
  groups: readonly string[];
}

/**
 * 编辑区：真实编辑器挂载点。
 * IME：composition 期间只更新视图，结束后一次性提交，避免拼音中间态污染撤销历史。
 * 双来源刷新：本组件事务直接更新视图；插件/撤销等外部写入经 store.subscribe 回灌，
 * 用 internalRef 区分以避免自触发。
 */
export const Editor = forwardRef<EditorHandle, Props>(function Editor(
  {
    config,
    store,
    docId,
    docUid,
    docName,
    mode,
    onStats,
    onNotify,
    onImages,
    typewriter,
    focusLines,
    onEditProperties,
    spellcheck = true,
    settingsVersion,
    onRunPluginCommand,
    locale,
    tableWidthStore,
    getEmbedDocs,
  },
  ref,
) {
  const runtime = requireRuntimeConfig(config, "Editor");
  registerBuiltinBlockRenderers(runtime);
  const widthStoreRef = useRef(tableWidthStore);
  widthStoreRef.current = tableWidthStore;
  const widthDocIdRef = useRef(docId);
  widthDocIdRef.current = docId;
  const embed = useEmbedCards(getEmbedDocs, docId);

  const hostRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  /** 光标是否在表格内 + 当前列对齐，用来显示表格工具条。 */
  const [tableState, setTableState] = useState<{ active: boolean; align: TableAlign }>({
    active: false,
    align: null,
  });
  /**
   * 代码块语言选择器（G8）：命中的代码块位置、当前语言、以及它在屏幕上的位置。
   * 位置用视口坐标（chip 是 fixed），随滚动重算——正文滚动发生在 .editor 内部，
   * 嵌套绝对定位反而要处理两个坐标系。
   */
  const [codeState, setCodeState] = useState<{
    pos: number;
    lang: string;
    anchor: CodeAnchor;
  } | null>(null);
  const codeStateRef = useRef<typeof codeState>(null);
  const [codeOpen, setCodeOpen] = useState(false);
  /**
   * 菜单是否展开（ref 同步镜像）。展开期间冻结 chip 的目标块：鼠标移进菜单会让
   * 编辑器收到 mouseleave，若照常重算就会把 chip 的目标清掉、菜单当场消失。
   */
  const codeOpenRef = useRef(false);
  const setCodeMenu = useCallback((open: boolean) => {
    codeOpenRef.current = open;
    setCodeOpen(open);
  }, []);
  /** 鼠标悬停的代码块位置（优先于光标，方便直接点另一个块的语言）。 */
  const hoverCodePosRef = useRef<number | null>(null);
  /** 图片预览（G9）：打开时冻结当时的图片列表与下标。 */
  const [lightbox, setLightbox] = useState<{ images: GalleryImage[]; index: number } | null>(null);
  const sourceEditorRef = useRef<SourceEditorHandle>(null);
  const viewRef = useRef<EditorView | null>(null);
  const bridgeRef = useRef<ViewBridge | null>(null);
  const storeRef = useRef<DocumentStore | null>(store);
  /** 源码输入 / 撤销回灌引发 PM dispatch 时，跳过再次提交事务。 */
  const fromSourceRef = useRef(false);
  /** 本组件发起的写入：store 通知回来时不再回灌。 */
  const internalRef = useRef(false);
  /** 输入法组合中：暂缓一切序列化与事务提交。 */
  const composingRef = useRef(false);
  const cursorRef = useRef({ pm: 1, source: 0 });
  const editPropsRef = useRef(onEditProperties);
  editPropsRef.current = onEditProperties;
  useEffect(() => {
    viewRef.current?.setProps({
      attributes: { spellcheck: spellcheck ? "true" : "false", lang: locale ?? "en" },
    });
  }, [spellcheck, locale]);

  const modeRef = useRef(mode);
  modeRef.current = mode;
  useEffect(() => {
    // Renderer settings / locale changed: drop previous results and let the generic layer re-render.
    const host = hostRef.current;
    if (!host) return;
    resetExtensionBlocks(host);
    void renderExtensionBlocks(host, runtime);
    // G5: refresh embed-card widgets (labels may have changed with the locale).
    embed.refresh(viewRef.current);
  }, [settingsVersion, locale]);

  const initialSource = store?.getDocument().source ?? "";
  const [source, setSource] = useState(initialSource);
  const [cursor, setCursor] = useState({ pm: 1, source: 0 });

  /* ------------------------------ 查找状态 ------------------------------ */
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findReplaceText, setFindReplaceText] = useState("");
  const [findCase, setFindCase] = useState(false);
  const [findRegex, setFindRegex] = useState(false);
  const [findShowReplace, setFindShowReplace] = useState(false);
  const [hits, setHits] = useState<Hit[]>([]);
  /** `hits` 是在哪个视图里算出来的：切换视图的那一帧要跳过旧坐标系。 */
  const [hitsMode, setHitsMode] = useState<EditorMode>(mode);
  const [hitIndex, setHitIndex] = useState(-1);
  const [findError, setFindError] = useState("");
  const [findTruncated, setFindTruncated] = useState(false);

  /** 本组件主动写 store：期间屏蔽订阅回调。 */
  const applyInternal = (ops: Parameters<DocumentStore["apply"]>[0], mergeKey: string) => {
    const target = storeRef.current;
    if (!target) return;
    internalRef.current = true;
    try {
      target.apply(ops, { mergeKey });
    } finally {
      internalRef.current = false;
    }
  };

  /** PM 变更 → 源码/IR/撤销栈。组合输入期间由调用方跳过。 */
  const commitPM = (state: EditorState, docChanged: boolean) => {
    const bridge = bridgeRef.current;
    if (!bridge) return;

    const before = bridge.source;
    const snap = bridge.fromPM(state, docChanged);
    if (docChanged && snap.source !== before) {
      applyInternal(
        [
          {
            type: "replaceDocument",
            children: snap.ir.children,
            source: snap.source,
          },
        ],
        "wysiwyg",
      );
    }
    cursorRef.current = snap.cursor;
    setSource(snap.source);
    setCursor(snap.cursor);
    sourceEditorRef.current?.setDocument(snap.source, snap.cursor.source);
  };

  /** 源码变更 → PM 文档/IR/撤销栈。重复值直接忽略（IME 结束后的 onChange）。 */
  const commitSource = (next: string, caret: number) => {
    const bridge = bridgeRef.current;
    const view = viewRef.current;
    if (!bridge || !view) return;

    if (next === bridge.source) {
      const c = { ...cursorRef.current, source: caret };
      cursorRef.current = c;
      setCursor(c);
      return;
    }

    fromSourceRef.current = true;
    try {
      const { doc, snapshot } = bridge.fromSource(next, caret);
      const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, doc.content);
      const pos = Math.min(snapshot.cursor.pm, tr.doc.content.size);
      tr.setSelection(TextSelection.create(tr.doc, pos));
      view.dispatch(tr);

      applyInternal(
        [
          {
            type: "replaceDocument",
            children: snapshot.ir.children,
            source: next,
          },
        ],
        "source",
      );

      cursorRef.current = snapshot.cursor;
      setSource(next);
      setCursor(snapshot.cursor);
    } finally {
      fromSourceRef.current = false;
    }
  };

  /* ------------------------------ 查找与替换 ------------------------------ */

  /**
   * 把命中画到当前视图上。
   *
   * 两个视图的坐标系不是一回事（PM 位置 vs 源码偏移），绝不能把一份区间同时
   * 发给两边：切视图时隐藏的那一侧会拿到错位的装饰，等再切回来就正好错一格。
   * 所以只画当前视图，另一侧显式清空。
   */
  const paintHits = useCallback((list: Hit[], current: number) => {
    const ranges = list.map(({ from, to }) => ({ from, to }));
    const view = viewRef.current;
    const sourceView = sourceEditorRef.current;
    const toSource = modeRef.current === "source";

    if (view) {
      view.dispatch(
        view.state.tr.setMeta(findPluginKey, {
          ranges: toSource ? [] : ranges,
          current: toSource ? -1 : current,
        }),
      );
    }
    sourceView?.setFindHits(toSource ? ranges : [], toSource ? current : -1);
  }, []);

  /**
   * 算命中。
   *
   * WYSIWYG 搜「可见文本」（拍平后的 PM 文档），源码视图搜原始 Markdown：
   * 两边都是「搜你看见的字」，不把 `**`、`#` 这类标记卷进结果。
   */
  const computeHits = useCallback((): {
    list: Hit[];
    error: string;
    truncated: boolean;
  } => {
    if (!findQuery) return { list: [], error: "", truncated: false };
    const options = { caseSensitive: findCase, regex: findRegex };

    if (mode === "wysiwyg") {
      const view = viewRef.current;
      if (!view) return { list: [], error: "", truncated: false };
      const map = buildPMTextMap(view.state.doc);
      const result = findMatches(map.text, findQuery, options);
      if (result.error) {
        return { list: [], error: "find.invalidRegex", truncated: false };
      }
      const list: Hit[] = [];
      for (const match of result.matches) {
        const range = locateInPM(map, match.from, match.to);
        // 跨块的命中在 WYSIWYG 里没有对应区间：不列出，也好过高亮错位
        if (!range) continue;
        list.push({
          from: range.from,
          to: range.to,
          text: match.text,
          groups: match.groups,
        });
      }
      return { list, error: "", truncated: result.truncated };
    }

    const result = findMatches(source, findQuery, options);
    if (result.error) return { list: [], error: "find.invalidRegex", truncated: false };
    return {
      list: result.matches.map((match) => ({
        from: match.from,
        to: match.to,
        text: match.text,
        groups: match.groups,
      })),
      error: "",
      truncated: result.truncated,
    };
  }, [findQuery, findCase, findRegex, mode, source]);

  // 查询 / 选项 / 正文 / 视图任一变化都重算命中
  useEffect(() => {
    if (!findOpen) {
      setHits([]);
      setHitIndex(-1);
      setFindError("");
      setFindTruncated(false);
      paintHits([], -1);
      return;
    }
    const { list, error, truncated } = computeHits();
    setHits(list);
    setHitsMode(mode);
    setFindError(error);
    setFindTruncated(truncated);
    // 替换掉一处后停在原序号，等于「接着往下找」
    setHitIndex((prev) => (list.length === 0 ? -1 : Math.min(Math.max(prev, 0), list.length - 1)));
  }, [findOpen, computeHits, paintHits, mode]);

  // 高亮 + 把当前一处选中并滚进视野
  useEffect(() => {
    if (!findOpen) return;
    // 命中还是上一个视图的坐标系：等重算完再画，避免错位一帧
    if (hitsMode !== mode) return;
    paintHits(hits, hitIndex);
    const hit = hits[hitIndex];
    if (!hit) return;

    if (modeRef.current === "source") {
      // 不抢焦点：用户还要在查找框里继续敲
      sourceEditorRef.current?.selectRange(hit.from, hit.to);
      return;
    }
    const view = viewRef.current;
    if (!view) return;
    const size = view.state.doc.content.size;
    view.dispatch(
      view.state.tr
        .setSelection(
          TextSelection.create(view.state.doc, Math.min(hit.from, size), Math.min(hit.to, size)),
        )
        .scrollIntoView(),
    );
  }, [findOpen, hits, hitIndex, hitsMode, mode, paintHits]);

  const focusTokenRef = useRef(0);
  const [findFocusToken, setFindFocusToken] = useState(0);

  const openFind = useCallback(() => {
    if (findOpen) {
      // 已经开着：⌘F 只是把焦点交回查找框
      focusTokenRef.current += 1;
      setFindFocusToken(focusTokenRef.current);
      return;
    }
    // 有选区就以选区为初始查询，符合直觉
    let selected = "";
    if (modeRef.current === "source") {
      selected = sourceEditorRef.current?.getSelectedText() ?? "";
    } else {
      const view = viewRef.current;
      if (view) {
        const { from, to } = view.state.selection;
        if (to > from) selected = view.state.doc.textBetween(from, to, "\n");
      }
    }
    const usable = selected.length <= 80 && !selected.includes("\n") ? selected : "";
    setFindQuery(usable);
    focusTokenRef.current += 1;
    setFindFocusToken(focusTokenRef.current);
    setFindOpen(true);
    // 查询词可能是选区，先算一轮命中，浮层出现时就有高亮
  }, [findOpen]);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    paintHits([], -1);
    if (modeRef.current === "source") {
      sourceEditorRef.current?.focusAt(cursorRef.current.source);
    } else {
      viewRef.current?.focus();
    }
  }, [paintHits]);

  const stepHit = useCallback(
    (delta: number) => {
      setHitIndex((prev) => {
        if (hits.length === 0) return -1;
        if (prev < 0) return delta > 0 ? 0 : hits.length - 1;
        return (prev + delta + hits.length) % hits.length;
      });
    },
    [hits.length],
  );

  /** 替换给定的命中（一处或全部）。两种视图各走各的原生写入路径。 */
  const replaceHits = useCallback(
    (targets: Hit[]) => {
      if (targets.length === 0) return;

      if (modeRef.current === "source") {
        const current = bridgeRef.current?.source ?? source;
        let next = current;
        for (let i = targets.length - 1; i >= 0; i -= 1) {
          const hit = targets[i];
          next =
            next.slice(0, hit.from) + expandReplacement(findReplaceText, hit) + next.slice(hit.to);
        }
        if (next === current) return;
        const caret = Math.min(
          next.length,
          targets[0].from + expandReplacement(findReplaceText, targets[0]).length,
        );
        commitSource(next, caret);
        // 程序化改文本：commitSource 只回写 PM 与 store，CM 得单独同步
        sourceEditorRef.current?.setDocument(next, caret);
        return;
      }

      const view = viewRef.current;
      if (!view) return;
      const tr = view.state.tr;
      // 从后往前改，前面的偏移才不会失效
      for (const hit of [...targets].sort((a, b) => b.from - a.from)) {
        const size = tr.doc.content.size;
        const from = Math.max(0, Math.min(hit.from, size));
        const to = Math.max(from, Math.min(hit.to, size));
        if (to <= from) continue;
        // insertText 会继承插入点的 mark（跟手打一致）；replaceWith 会把粗体弄丢
        tr.insertText(expandReplacement(findReplaceText, hit), from, to);
      }
      if (!tr.docChanged) return;
      view.dispatch(tr.scrollIntoView());
    },
    [findReplaceText, source],
  );

  const replaceOne = () => {
    const hit = hits[hitIndex];
    if (!hit) return;
    replaceHits([hit]);
  };

  const replaceAll = () => {
    if (hits.length === 0) return;
    const count = hits.length;
    replaceHits(hits);
    onNotify?.(t("find.replacedAll", { count }));
  };

  /** 把 IR 回灌到两个视图（撤销 / 插件写入 / 外部变更共用的唯一入口）。 */
  const restoreDocument = (ir: DocumentIR) => {
    const view = viewRef.current;
    const bridge = bridgeRef.current;
    if (!view || !bridge) return;

    bridge.reset(ir);
    fromSourceRef.current = true;
    try {
      const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, bridge.doc.content);
      const pos = Math.min(bridge.sourceToPM(cursorRef.current.source), tr.doc.content.size);
      tr.setSelection(TextSelection.create(tr.doc, pos));
      view.dispatch(tr);
    } finally {
      fromSourceRef.current = false;
    }

    const snap = bridge.fromPM(view.state, false);
    cursorRef.current = snap.cursor;
    setSource(snap.source);
    setCursor(snap.cursor);
    sourceEditorRef.current?.setDocument(snap.source, snap.cursor.source);
  };

  /** 当前选区的源码偏移；两种视图各算各的，再统一换到源码坐标系。 */
  const sourceSelectionRange = useCallback((): { from: number; to: number } | null => {
    if (modeRef.current === "source") {
      const range = sourceEditorRef.current?.getRange();
      return range && range.to > range.from ? range : null;
    }
    const view = viewRef.current;
    const bridge = bridgeRef.current;
    if (!view || !bridge) return null;
    const { from, to } = view.state.selection;
    if (to <= from) return null;
    const start = bridge.pmToSource(from);
    const end = bridge.pmToSource(to);
    return { from: Math.min(start, end), to: Math.max(start, end) };
  }, []);

  /**
   * 在当前光标/选处插入一段 Markdown。block:true 时放到当前行之后，
   * 避免在标题的 `# ` 中间插入把标题拆坏。图片与网页粘贴都走这里，
   * 因此共享 DocumentStore 的一次撤销。
   */
  const insertText = (text: string, options?: { block?: boolean }): boolean => {
    const bridge = bridgeRef.current;
    if (!bridge || !text) return false;
    const range = sourceSelectionRange();
    const from = range?.from ?? cursorRef.current.source;
    const to = range?.to ?? from;
    let insertion = text;
    let at = from;
    if (options?.block) {
      const lineEnd = bridge.source.indexOf("\n", to);
      at = lineEnd === -1 ? bridge.source.length : lineEnd;
      const before = at > 0 && bridge.source[at - 1] !== "\n" ? "\n" : "";
      insertion = `${before}\n${text}\n`;
    }
    const next =
      bridge.source.slice(0, at) + insertion + bridge.source.slice(options?.block ? at : to);
    commitSource(next, at + insertion.length);
    return true;
  };
  const insertTextRef = useRef(insertText);
  insertTextRef.current = insertText;

  /** Stable clipboard paste, shared by the imperative handle and the context menu. */
  const pastePlainText = useCallback(async () => {
    const text = await readText();
    return text ? insertTextRef.current(text.replace(/\r\n?/g, "\n")) : false;
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      undo: () => {
        const current = storeRef.current;
        if (!current) return false;
        internalRef.current = true;
        let ok = false;
        try {
          ok = current.undo();
        } finally {
          internalRef.current = false;
        }
        if (!ok) return false;
        restoreDocument(current.getDocument());
        return true;
      },
      redo: () => {
        const current = storeRef.current;
        if (!current) return false;
        internalRef.current = true;
        let ok = false;
        try {
          ok = current.redo();
        } finally {
          internalRef.current = false;
        }
        if (!ok) return false;
        restoreDocument(current.getDocument());
        return true;
      },
      canUndo: () => storeRef.current?.canUndo() ?? false,
      canRedo: () => storeRef.current?.canRedo() ?? false,
      seek: (offset: number, length?: number) => {
        const view = viewRef.current;
        const bridge = bridgeRef.current;
        if (!view || !bridge) return false;
        const safe = Math.max(0, Math.min(offset, bridge.source.length));
        const span = length && length > 0 ? length : 0;

        if (modeRef.current === "source") {
          cursorRef.current = { ...cursorRef.current, source: safe };
          setCursor(cursorRef.current);
          sourceEditorRef.current?.focusAt(safe, safe + span);
          return true;
        }

        const size = view.state.doc.content.size;
        const pos = Math.min(bridge.sourceToPM(safe), size);
        const stop = Math.min(pos + span, size);
        view.dispatch(
          view.state.tr
            .setSelection(TextSelection.create(view.state.doc, pos, stop))
            .scrollIntoView(),
        );
        view.focus();
        cursorRef.current = { pm: pos, source: safe };
        setCursor(cursorRef.current);
        return true;
      },
      selectionRange: sourceSelectionRange,
      insertMarkdown: insertText,
      replaceAll: (source: string) => {
        if (!bridgeRef.current) return false;
        commitSource(source, 0);
        return true;
      },
      replaceRange: (from: number, to: number, text: string) => {
        if (!bridgeRef.current) return false;
        const current = bridgeRef.current.source ?? source;
        if (from < 0 || to > current.length || from > to) return false;
        const next = current.slice(0, from) + text + current.slice(to);
        const caret = Math.min(next.length, from + text.length);
        commitSource(next, caret);
        // Programmatic edit: commitSource writes PM and the store; CM needs its own sync.
        sourceEditorRef.current?.setDocument(next, caret);
        return true;
      },
      runFormat: (id) => {
        // Source mode keeps a hidden, stale PM view. Dispatching on it would apply the
        // command at an old selection and commitSource could overwrite live CodeMirror text.
        if (modeRef.current === "source") return false;
        const view = viewRef.current;
        if (!view) return false;
        const cmd = runFormatCommand(id);
        return cmd ? cmd(view.state, view.dispatch, view) : false;
      },
      pastePlain: pastePlainText,
      openFind,
      closeFind,
      scrollTop: () => {
        const scroller = hostRef.current?.closest(".editor");
        return scroller instanceof HTMLElement ? scroller.scrollTop : 0;
      },
      setScrollTop: (value: number) => {
        const scroller = hostRef.current?.closest(".editor");
        if (!(scroller instanceof HTMLElement)) return;
        const apply = () => {
          scroller.scrollTop = Math.max(0, value);
        };
        apply();
        // seek() 会顺带 scrollIntoView，下一帧再压一次，位置才不会被拉回去
        window.requestAnimationFrame(apply);
      },
    }),
    [openFind, closeFind, pastePlainText, sourceSelectionRange],
  );

  /**
   * 图片粘贴 / 拖入。
   *
   * 必须在 capture 阶段拦：PM 和 CodeMirror 都有自己的 paste 处理器，
   * 等冒泡到父节点再 preventDefault 已经晚了，普通文本会被插进正文。
   * 只有剪贴板里真的有图片文件才拦，平时复制粘贴完全不受影响。
   */
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;

    const onPaste = (event: ClipboardEvent) => {
      // 网页复制的内容带 text/html：转成 Markdown 再插入，避免把网页样式
      // 直接灌进编辑器。纯文本或没有 HTML 时交给 PM / CM 原生处理。
      const html = clipboardHtml(event);
      if (html) {
        const { markdown } = htmlToMarkdown(html, document);
        if (markdown) {
          event.preventDefault();
          event.stopPropagation();
          insertTextRef.current(markdown, { block: true });
          onNotify?.(t("toast.pasteConverted"));
          return;
        }
      }
      const items = event.clipboardData?.items;
      if (!items || !onImages) return;
      const files = Array.from(items)
        .filter((item) => item.kind === "file")
        .map((item) => item.getAsFile())
        .filter((file): file is File => Boolean(file && isImageType(file.type)));
      if (files.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      onImages(files);
    };
    const onDrop = (event: DragEvent) => {
      if (!onImages) return;
      const files = Array.from(event.dataTransfer?.files ?? []).filter((file) =>
        isImageType(file.type),
      );
      if (files.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      onImages(files);
    };
    const onDragOver = (event: DragEvent) => {
      if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) {
        event.preventDefault();
      }
    };
    el.addEventListener("paste", onPaste, true);
    el.addEventListener("drop", onDrop, true);
    el.addEventListener("dragover", onDragOver, true);
    return () => {
      el.removeEventListener("paste", onPaste, true);
      el.removeEventListener("drop", onDrop, true);
      el.removeEventListener("dragover", onDragOver, true);
    };
  }, [onImages]);

  /** 光标进出表格、或列对齐变化时才 setState，避免每次按键都重渲染工具条。 */
  const syncTableState = useCallback((state: EditorState) => {
    const active = inTable(state.doc, state.selection.from);
    const align = active ? columnAlign(state) : null;
    setTableState((prev) =>
      prev.active === active && prev.align === align ? prev : { active, align },
    );
  }, []);

  /** 代码块在视口里的矩形；完全滚出编辑区时返回 null（chip 跟着隐藏）。 */
  const measureCodeAnchor = useCallback((view: EditorView, pos: number): CodeAnchor | null => {
    const dom = view.nodeDOM(pos);
    if (!(dom instanceof HTMLElement)) return null;
    const box = dom.getBoundingClientRect();
    const scroller = hostRef.current?.closest(".editor");
    const frame = scroller instanceof HTMLElement ? scroller.getBoundingClientRect() : null;
    if (frame && (box.bottom < frame.top + 4 || box.top > frame.bottom - 4)) return null;
    return {
      top: Math.round(Math.max(box.top, frame?.top ?? 0) + 6),
      // 贴着代码块右内边缘，并夹在可视区内，避免横向滚动后 chip 飘出窗口
      right: Math.round(Math.min(box.right, frame?.right ?? window.innerWidth) - 6),
      bottom: Math.round(box.bottom),
    };
  }, []);

  /**
   * 重新计算「当前该显示哪个代码块的语言 chip」。
   *
   * 优先看鼠标悬停的块（想改另一个块的语言时不必先点进去），否则看光标所在的块。
   * 内容与位置都没变时不 setState，避免每次按键/滚动都重渲染。
   */
  const refreshCodeBar = useCallback(
    (state: EditorState, view: EditorView) => {
      // 菜单展开时 chip 与菜单都不动：滚动/悬停变化不该把正在选语言的浮层抽走
      if (codeOpenRef.current) return;
      const clear = () => {
        if (!codeStateRef.current) return;
        codeStateRef.current = null;
        setCodeState(null);
      };
      const hover = hoverCodePosRef.current;
      let pos: number | null = null;
      if (hover !== null && state.doc.nodeAt(hover)?.type.name === "codeBlock") pos = hover;
      else {
        const caret = codeBlockAt(state);
        if (caret) pos = caret.pos;
      }
      if (pos === null) return clear();

      const node = state.doc.nodeAt(pos);
      if (!node || node.type.name !== "codeBlock") return clear();
      const anchor = measureCodeAnchor(view, pos);
      if (!anchor) return clear();

      const lang = String(node.attrs.lang ?? "");
      const prev = codeStateRef.current;
      if (
        prev &&
        prev.pos === pos &&
        prev.lang === lang &&
        prev.anchor.top === anchor.top &&
        prev.anchor.right === anchor.right
      ) {
        return;
      }
      const next = { pos, lang, anchor };
      codeStateRef.current = next;
      setCodeState(next);
    },
    [measureCodeAnchor],
  );

  /** 选中语言：写回围栏属性，高亮插件随后重建装饰，光标交还编辑器。 */
  const pickCodeLang = useCallback((lang: string) => {
    const view = viewRef.current;
    const target = codeStateRef.current;
    if (!view || !target) return;
    // 先解除「菜单冻结」：dispatch 引发的 refreshCodeBar 只在未展开时才更新 chip
    codeOpenRef.current = false;
    setCodeOpen(false);
    setCodeBlockLang(target.pos, lang)(view.state, view.dispatch);
    view.focus();
  }, []);

  const runTableAction = useCallback((action: TableAction) => {
    const view = viewRef.current;
    if (!view) return;
    tableCommand(action)(view.state, view.dispatch);
    view.focus();
  }, []);

  const breadcrumbs = useBreadcrumbs(() => viewRef.current);
  const context = useEditorContextMenu({
    view: () => viewRef.current,
    source: () => bridgeRef.current?.source ?? "",
    selection: sourceSelectionRange,
    insertText: (text, options) => insertTextRef.current(text, options),
    commitSource: (next, caret) => commitSource(next, caret),
    pastePlain: pastePlainText,
    notify: (key) => onNotify?.(t(key)),
    table: runTableAction,
    openImage: () => {},
    uploadImage: () => {},
    prompt: (key, fallback) => window.prompt(t(key), fallback) ?? null,
    runPlugin: onRunPluginCommand,
    sourceMode: () => modeRef.current === "source",
  });

  // 挂载 ProseMirror；切换文档时整体重建视图
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !store) return;

    storeRef.current = store;
    const bridge = new ViewBridge(store.getDocument().source, runtime);
    bridgeRef.current = bridge;

    const state = EditorState.create({
      doc: bridge.doc,
      schema: vellinkSchema,
      plugins: [
        // 基础编辑行为（回车拆分、退格合并、方向键）必须由 keymap 提供，
        // 否则浏览器原生编辑会绕过 PM，直接改写 DOM。
        keymap({
          "Mod-b": toggleMark(vellinkSchema.marks.strong),
          "Mod-i": toggleMark(vellinkSchema.marks.em),
          "Mod-u": toggleMark(vellinkSchema.marks.underline),
          "Mod-`": toggleMark(vellinkSchema.marks.code),
          "Mod-Shift-x": toggleMark(vellinkSchema.marks.strikethrough),
          ...Object.fromEntries(
            [1, 2, 3, 4, 5, 6].map((level) => [
              `Mod-${level}`,
              runFormatCommand(`heading-${level}`)!,
            ]),
          ),
          "Mod-0": runFormatCommand("paragraph")!,
          "Mod-=": runFormatCommand("heading-demote")!,
          "Mod--": runFormatCommand("heading-promote")!,
          ...tableKeymap,
          "Mod-Shift-7": convertListCommand("bullet"),
          "Mod-Shift-8": convertListCommand("ordered"),
          "Mod-Shift-9": convertListCommand("task"),
          Enter: chainCommands(codeBlockEnter, enterChain(exitEmptyListItem())),
          Backspace: chainCommands(undoInputRule, demoteHeadingOnBackspace()),
          ...wordDeleteKeymap,
          // 表格内 Alt + 方向键移动当前行 / 列（Markdown 无列宽概念，改成列顺序）
          "Alt-ArrowUp": moveTableCell("row", -1),
          "Alt-ArrowDown": moveTableCell("row", 1),
          "Alt-ArrowLeft": moveTableCell("column", -1),
          "Alt-ArrowRight": moveTableCell("column", 1),
        }),
        keymap(baseKeymap),
        findPlugin,
        multiCursorPlugin(),
        embed.plugin,
        ...(widthStoreRef.current
          ? [createTableWidthPlugin(() => widthStoreRef.current!.get(widthDocIdRef.current))]
          : []),
        createHighlightPlugin(),
        createAutoPairPlugin(),
        createEmojiPlugin(),
        // 打字即成型：`## ` 变标题、`- ` 变列表、`**粗**` 变粗体等
        createMarkdownInputRules(runtime),
      ],
    });
    /**
     * 输入延迟采样：从按键 / beforeinput 到达，到 PM 完成 DOM 更新（含公式、图表、代码高亮
     * 这些后处理）为止。这是用户真正感知的那段，而不是 `apply()` 的耗时。
     *
     * 只在 docChanged 事务上记；程序性事务（撤销回灌、外部写入）没有起始时间戳，直接跳过，
     * 否则「切换文档」会被算成一次巨大的击键延迟，把 p95 永久污染。
     */
    let inputAt = 0;
    const markInput = () => {
      inputAt = performance.now();
    };
    const view = new EditorView(host, {
      state,
      attributes: { spellcheck: spellcheck ? "true" : "false", lang: locale ?? "en" },
      dispatchTransaction(tr) {
        const next = view.state.apply(tr);
        view.updateState(next);
        // PM 重绘 DOM 后把公式占位节点换成 KaTeX 输出；幂等，不会重复渲染
        // （fromSourceRef 分支之前）和首次挂载也能着色。两个函数都幂等。
        syncTableState(next);
        refreshCodeBar(next, view);
        renderMath(host);
        renderFrontmatterCards(host);
        void renderExtensionBlocks(host, runtime);
        if (bridgeRef.current) renderExtSyntax(host, bridgeRef.current.source);
        if (tr.docChanged && inputAt) {
          diagnostics.observe("input", performance.now() - inputAt);
          inputAt = 0;
        }
        // 源码输入 / 撤销回灌引发的事务不再反向提交，避免循环
        if (fromSourceRef.current) return;
        // 输入法组合中的中间态：不序列化、不进撤销栈
        if (composingRef.current || view.composing) return;
        commitPM(next, tr.docChanged);
      },
    });
    viewRef.current = view;
    syncTableState(state);
    refreshCodeBar(state, view);
    renderMath(host);
    renderFrontmatterCards(host);
    void renderExtensionBlocks(host, runtime);
    renderExtSyntax(host, bridge.source);

    // 外部写入（插件命令、工作区恢复）→ 回灌两个视图
    const unsubscribe = store.subscribe(() => {
      if (internalRef.current) return;
      restoreDocument(store.getDocument());
    });

    const onCompositionStart = () => {
      composingRef.current = true;
    };
    const onCompositionEnd = () => {
      composingRef.current = false;
      // PM 自己的 compositionend 处理会 flush DOM，用宏任务排在其后读取最终文档
      window.setTimeout(() => {
        const v = viewRef.current;
        if (v) commitPM(v.state, true);
      }, 0);
    };
    const onCardClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest(".vellink-frontmatter")) return;
      event.preventDefault();
      editPropsRef.current?.();
    };
    // 点击图片打开全屏预览（G9）。capture 阶段拦下，PM 的 click 处理不会把事件吃掉。
    const onImageClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const img = target?.closest?.("img");
      if (!img || !host.contains(img)) return;
      const src = img.getAttribute("src") ?? "";
      if (!src) return;
      const images = collectImages(view.state.doc);
      const index = findImageIndex(images, src);
      if (index < 0) return;
      event.preventDefault();
      event.stopPropagation();
      setLightbox({ images, index });
    };
    const detachWidthDrag = widthStoreRef.current
      ? attachTableWidthDrag(host, {
          getWidths: () => widthStoreRef.current!.get(widthDocIdRef.current),
          setWidths: (widths) => widthStoreRef.current!.set(widthDocIdRef.current, widths),
          refresh: () => {
            const v = viewRef.current;
            if (v) v.dispatch(v.state.tr.setMeta(tableWidthPluginKey, true));
          },
        })
      : () => undefined;

    host.addEventListener("click", onCardClick);
    host.addEventListener("click", onImageClick, true);
    host.addEventListener("compositionstart", onCompositionStart);
    host.addEventListener("compositionend", onCompositionEnd);
    // 两种入口都标时间：普通输入只有 keydown，输入法 / 粘贴 / 拖拽不会走 keydown，只有
    // beforeinput。都挂 capture，确保先于 PM 自己的处理拿到时间戳。
    host.addEventListener("keydown", markInput, true);
    host.addEventListener("beforeinput", markInput, true);

    // 代码块语言 chip 的跟随：悬停切换目标块，滚动重算屏幕坐标。
    // 一次 rAF 合并连续事件，避免 mousemove 每帧都算一遍几何。
    let codeRaf = 0;
    const scheduleCodeRefresh = () => {
      if (codeRaf) return;
      codeRaf = window.requestAnimationFrame(() => {
        codeRaf = 0;
        const v = viewRef.current;
        if (v) refreshCodeBar(v.state, v);
      });
    };
    const onCodeHover = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const pre = target?.closest?.("pre");
      if (!pre || !host.contains(pre)) {
        if (hoverCodePosRef.current === null) return;
        hoverCodePosRef.current = null;
        scheduleCodeRefresh();
        return;
      }
      let pos: number;
      try {
        // posAtDOM 给的是内容起点（块位置 + 1）
        pos = view.posAtDOM(pre, 0) - 1;
      } catch {
        return;
      }
      if (hoverCodePosRef.current === pos) return;
      hoverCodePosRef.current = pos;
      scheduleCodeRefresh();
    };
    const onCodeHoverEnd = () => {
      if (hoverCodePosRef.current === null) return;
      hoverCodePosRef.current = null;
      scheduleCodeRefresh();
    };
    const codeScroller = host.closest(".editor");
    host.addEventListener("mousemove", onCodeHover);
    host.addEventListener("mouseleave", onCodeHoverEnd);
    codeScroller?.addEventListener("scroll", scheduleCodeRefresh, { passive: true });
    window.addEventListener("resize", scheduleCodeRefresh);

    const initial = bridge.fromPM(state, false);
    cursorRef.current = initial.cursor;
    setSource(initial.source);
    setCursor(initial.cursor);
    sourceEditorRef.current?.setDocument(initial.source, initial.cursor.source);

    // 新建文档只有一行标题时补一个空正文段落：PM 必须有真实文本块才能把光标
    // 渲染在标题之后，否则浏览器会把输入直接拼进标题。空段落序列化后不产出
    // 额外字符（块间由 "\n" 连接），所以正文与脏标记都不受影响。
    const onlyHeading = bridge.ir.children.length === 1 && bridge.ir.children[0].type === "heading";
    if (onlyHeading) {
      const tr = view.state.tr.insert(
        view.state.doc.content.size,
        vellinkSchema.nodes.paragraph.create(),
      );
      tr.setSelection(TextSelection.create(tr.doc, tr.doc.content.size - 1));
      view.dispatch(tr);
      if (modeRef.current === "wysiwyg") view.focus();
      else sourceEditorRef.current?.focusAt(initial.source.length);
    }

    return () => {
      unsubscribe();
      detachWidthDrag();
      host.removeEventListener("click", onCardClick);
      host.removeEventListener("click", onImageClick, true);
      host.removeEventListener("compositionstart", onCompositionStart);
      host.removeEventListener("compositionend", onCompositionEnd);
      host.removeEventListener("keydown", markInput, true);
      host.removeEventListener("beforeinput", markInput, true);
      host.removeEventListener("mousemove", onCodeHover);
      host.removeEventListener("mouseleave", onCodeHoverEnd);
      codeScroller?.removeEventListener("scroll", scheduleCodeRefresh);
      window.removeEventListener("resize", scheduleCodeRefresh);
      if (codeRaf) window.cancelAnimationFrame(codeRaf);
      hoverCodePosRef.current = null;
      view.destroy();
      viewRef.current = null;
      bridgeRef.current = null;
    };
  }, [store]);

  // 切换视图时把光标带到另一侧：同一份映射，不重新解析、不重排文档。
  useEffect(() => {
    if (mode === "source") {
      // 切到源码视图时语言菜单没有意义（chip 靠 WYSIWYG 的块位置定位），顺手收起
      if (codeOpenRef.current) {
        codeOpenRef.current = false;
        setCodeOpen(false);
      }
      sourceEditorRef.current?.focusAt(cursorRef.current.source);
      return;
    }
    const view = viewRef.current;
    if (!view) return;
    view.focus();
    const pos = Math.min(cursorRef.current.pm, view.state.doc.content.size);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
  }, [mode]);

  // 换文档或切视图时收起预览：它捕获的是上一份文档的图片列表
  useEffect(() => {
    setLightbox(null);
  }, [store, mode]);

  // 状态栏：字数与阅读时长随源码增量维护；行号用 lineAt，不再复制/切分整篇源码。
  const textStatsRef = useRef(new TextStats());
  useEffect(() => {
    if (!onStats) return;
    const counts = textStatsRef.current.update(source);
    onStats({
      line: lineAt(source, cursor.source),
      chars: counts.chars,
      pm: cursor.pm,
      source: cursor.source,
      reading: counts.reading,
    });
  }, [source, cursor, onStats]);

  // 打字机模式：光标所在行滚到编辑区垂直中央。两种视图都生效。
  useEffect(() => {
    if (!typewriter || mode !== "wysiwyg") return;
    const view = viewRef.current;
    if (!view) return;
    view.dispatch(view.state.tr.scrollIntoView());
    const nativeSel = window.getSelection();
    const anchor = nativeSel?.anchorNode;
    const el = anchor instanceof Element ? anchor : anchor?.parentElement;
    const line = el?.closest("p, h1, h2, h3, h4, h5, h6, li, pre");
    if (line && "scrollIntoView" in line) {
      (line as HTMLElement).scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [cursor, typewriter, mode]);

  // 聚焦段落：给 PM 文档加 class，CSS 淡化非当前段落
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.classList.toggle("focus-lines", Boolean(focusLines));
  }, [focusLines]);

  const handleSourceChange = (next: string, caret: number, composing: boolean) => {
    // 组合中间态只更新显示与光标，不解析、不进撤销栈
    setSource(next);
    if (composing || composingRef.current) {
      cursorRef.current = { ...cursorRef.current, source: caret };
      return;
    }
    commitSource(next, caret);
  };

  const handleSourceCompositionEnd = (next: string, caret: number) => {
    composingRef.current = false;
    commitSource(next, caret);
  };

  return (
    <main className="editor-shell">
      <TableToolbar
        visible={mode === "wysiwyg" && tableState.active}
        align={tableState.align}
        onAction={runTableAction}
        onResetWidths={
          widthStoreRef.current
            ? () => {
                const store = widthStoreRef.current;
                const docId = widthDocIdRef.current;
                if (!store?.get(docId).length) return;
                store.set(docId, []);
                const v = viewRef.current;
                if (v) v.dispatch(v.state.tr.setMeta(tableWidthPluginKey, true));
              }
            : undefined
        }
      />
      <CodeLangPicker
        anchor={mode === "wysiwyg" ? (codeState?.anchor ?? null) : null}
        lang={codeState?.lang ?? ""}
        open={codeOpen && Boolean(codeState)}
        onToggle={() => setCodeMenu(!codeOpenRef.current)}
        onPick={pickCodeLang}
        onClose={() => setCodeMenu(false)}
      />
      {lightbox && (
        <ImageLightbox
          images={lightbox.images}
          index={Math.min(lightbox.index, lightbox.images.length - 1)}
          onIndex={(index) => setLightbox((prev) => (prev ? { ...prev, index } : prev))}
          onClose={() => setLightbox(null)}
        />
      )}
      <div className="editor" id="editor">
        <div className="doc-breadcrumbs">{breadcrumbs.map((c) => c.label).join(" › ")}</div>
        <div ref={wrapRef} className="doc-wrap" data-editor-id={docId} data-editor-host={docName}>
          {!store && <div className="doc-empty">{t("editor.loading")}</div>}
          <div
            ref={hostRef}
            className={`doc-body pm-host ${mode === "wysiwyg" ? "" : "hidden"}`}
            data-view="wysiwyg"
            aria-hidden={mode !== "wysiwyg"}
            onContextMenu={context.onContextMenu}
          />
          <div className={`source-wrap ${mode === "source" ? "" : "hidden"}`}>
            <SourceEditor
              key={docUid || docId}
              ref={sourceEditorRef}
              initialValue={initialSource}
              onChange={handleSourceChange}
              onSelection={(caret) => {
                cursorRef.current = { ...cursorRef.current, source: caret };
                setCursor(cursorRef.current);
              }}
              onCompositionEnd={handleSourceCompositionEnd}
            />
          </div>
        </div>
      </div>

      {findOpen && (
        <FindBar
          query={findQuery}
          onQueryChange={setFindQuery}
          replaceText={findReplaceText}
          onReplaceChange={setFindReplaceText}
          showReplace={findShowReplace}
          onToggleReplace={() => setFindShowReplace((v) => !v)}
          caseSensitive={findCase}
          regex={findRegex}
          onToggleCase={() => setFindCase((v) => !v)}
          onToggleRegex={() => setFindRegex((v) => !v)}
          total={hits.length}
          current={hitIndex}
          truncated={findTruncated}
          error={findError}
          focusToken={findFocusToken}
          onNext={() => stepHit(1)}
          onPrev={() => stepHit(-1)}
          onReplaceOne={replaceOne}
          onReplaceAll={replaceAll}
          onClose={closeFind}
        />
      )}
      {context.menu && (
        <ContextMenu
          x={context.menu.x}
          y={context.menu.y}
          target={context.menu.target}
          onAction={context.run}
          pluginGroups={pluginContextGroups(config.contributions)}
          onClose={() => context.setMenu(null)}
        />
      )}
      <input
        ref={context.uploadRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          if (files.length) onImages?.(files);
          event.target.value = "";
        }}
      />
    </main>
  );
});
