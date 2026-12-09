import { useCallback, useEffect, useRef, useState } from "react";
import { Plugin, PluginKey, TextSelection } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import type { EditorView } from "prosemirror-view";
import { expandReplacement, findMatches } from "../core/find";
import { buildPMTextMap, locateInPM } from "../core/find-pm";
import type { ViewBridge } from "../core/view/sync";
import type { SourceEditorHandle } from "./SourceEditor";
import type { EditorMode } from "./Editor";
import { t } from "../i18n";

interface FindDecorState {
  ranges: ReadonlyArray<{ from: number; to: number }>;
  current: number;
}

const emptyFind: FindDecorState = { ranges: [], current: -1 };

const findPluginKey = new PluginKey<FindDecorState>("vellink-find");

/**
 * 命中高亮。
 * 走 plugin meta 而不是整篇重绘：查找不产生文档变更，装饰器只负责显示位置。
 */
export const findPlugin = new Plugin<FindDecorState>({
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
export interface Hit {
  from: number;
  to: number;
  /** 命中原文，替换时回填 $&。 */
  text: string;
  groups: readonly string[];
}

interface Box<T> {
  current: T;
}

export interface FindReplaceDeps {
  viewRef: Box<EditorView | null>;
  sourceEditorRef: Box<SourceEditorHandle | null>;
  bridgeRef: Box<ViewBridge | null>;
  modeRef: Box<EditorMode>;
  cursorRef: Box<{ pm: number; source: number }>;
  source: string;
  mode: EditorMode;
  commitSource: (next: string, caret: number) => void;
  onNotify?: (message: string) => void;
}

export interface FindReplace {
  openFind(): void;
  closeFind(): void;
  bar: {
    query: string;
    onQueryChange(value: string): void;
    replaceText: string;
    onReplaceChange(value: string): void;
    showReplace: boolean;
    onToggleReplace(): void;
    caseSensitive: boolean;
    regex: boolean;
    onToggleCase(): void;
    onToggleRegex(): void;
    total: number;
    current: number;
    truncated: boolean;
    error: string;
    focusToken: number;
    onNext(): void;
    onPrev(): void;
    onReplaceOne(): void;
    onReplaceAll(): void;
    onClose(): void;
  };
  open: boolean;
}

/**
 * 查找替换的全部状态与行为。两种视图坐标系不能混用：只画当前视图，
 * 命中在切换视图的那一帧要等重算完才绘制。
 */
export function useFindReplace(deps: FindReplaceDeps): FindReplace {
  const { viewRef, sourceEditorRef, bridgeRef, modeRef, cursorRef, source, mode, commitSource } =
    deps;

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

  const paintHits = useCallback(
    (list: Hit[], current: number) => {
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
    },
    [viewRef, sourceEditorRef, modeRef],
  );

  /**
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
  }, [findQuery, findCase, findRegex, mode, source, viewRef]);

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
  }, [findOpen, hits, hitIndex, hitsMode, mode, paintHits, modeRef, sourceEditorRef, viewRef]);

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
  }, [findOpen, modeRef, sourceEditorRef, viewRef]);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    paintHits([], -1);
    if (modeRef.current === "source") {
      sourceEditorRef.current?.focusAt(cursorRef.current.source);
    } else {
      viewRef.current?.focus();
    }
  }, [paintHits, modeRef, sourceEditorRef, cursorRef, viewRef]);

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
    [findReplaceText, source, commitSource, modeRef, bridgeRef, sourceEditorRef, viewRef],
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
    deps.onNotify?.(t("find.replacedAll", { count }));
  };

  return {
    openFind,
    closeFind,
    open: findOpen,
    bar: {
      query: findQuery,
      onQueryChange: setFindQuery,
      replaceText: findReplaceText,
      onReplaceChange: setFindReplaceText,
      showReplace: findShowReplace,
      onToggleReplace: () => setFindShowReplace((v) => !v),
      caseSensitive: findCase,
      regex: findRegex,
      onToggleCase: () => setFindCase((v) => !v),
      onToggleRegex: () => setFindRegex((v) => !v),
      total: hits.length,
      current: hitIndex,
      truncated: findTruncated,
      error: findError,
      focusToken: findFocusToken,
      onNext: () => stepHit(1),
      onPrev: () => stepHit(-1),
      onReplaceOne: replaceOne,
      onReplaceAll: replaceAll,
      onClose: closeFind,
    },
  };
}
