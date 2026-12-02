/**
 * Shared state for the Workspace layers.
 *
 * A5 splits the old 484-line class along responsibility lines. The layers deliberately share one
 * mutable state object instead of copying data between owners: a document's source, uid and undo
 * stack must move together on rename, and a second copy would immediately disagree with the
 * first. What is split is *behaviour* (collection / session / search / external sync), not the
 * data itself — the same FreeBSD GEOM idea of thin layers over one provider.
 */

import type { DocumentStore } from "../store";

export interface WorkspaceDoc {
  id: string;
  /** 由 src 派生的显示标题，不单独编辑。 */
  title: string;
  source: string;
  /** 最后一次落盘的源码；与 source 不同即 dirty。 */
  savedSource: string;
  createdAt: number;
  updatedAt: number;
}

/** 给 UI 的只读摘要，不含正文。 */
export interface DocSummary {
  id: string;
  /**
   * 与 `id` 相对的稳定标识：文件后端改标题会重命名文件，`id`（路径）随之变化，
   * 但 `uid` 不变。React 用它做 key，改名时编辑器不会被重建、光标和焦点不丢。
   */
  uid: string;
  title: string;
  dirty: boolean;
  updatedAt: number;
}

/** 磁盘上读到的一篇文档快照，用于校正工作区。 */
export interface ExternalFile {
  id: string;
  source: string;
  updatedAt: number;
}

/** 全库搜索的一条结果。 */
export interface NoteMatch {
  id: string;
  title: string;
  /** 命中在源码里的偏移；标题命中时是标题文字的位置。 */
  offset: number;
  /** 命中长度，跳转时用来选中这段文字。 */
  length: number;
  /** 命中词前后的片段（换行已压平）。 */
  snippet: string;
  /** 这次命中来自标题而不是正文。 */
  inTitle: boolean;
}

export interface SearchOptions {
  /** 最多返回多少条。 */
  limit?: number;
  /** 同一篇文档最多取几条，避免一篇长文占满列表。 */
  perDoc?: number;
}

export interface WorkspaceOptions {
  now?: () => number;
  /** 新文档的 id 生成器；文件后端用它把 id 绑成文件路径。 */
  idFactory?: (title: string) => string;
  /** 没有标题且内容为空时的兜底名。 */
  fallbackTitle?: string;
}

/** 新建文档的初始正文：一级标题 + 空行，方便直接开写。 */
export function newDocumentSource(title: string): string {
  return `# ${title}\n\n`;
}

let counter = 0;

function defaultId(): string {
  counter += 1;
  return `doc-${Date.now().toString(36)}-${counter.toString(36)}`;
}

export interface WorkspaceState {
  docs: WorkspaceDoc[];
  uids: Map<string, number>;
  uidSeq: number;
  active: string | null;
  stores: Map<string, DocumentStore>;
  unsubscribes: Map<string, () => void>;
  listeners: Set<() => void>;
  now: () => number;
  idFactory: (title: string) => string;
  fallbackTitle: string;
  notify: () => void;
}

/** Build a fresh state. Injectable so each layer can be tested on its own. */
export function createWorkspaceState(
  initial: WorkspaceDoc[] = [],
  options: WorkspaceOptions = {},
): WorkspaceState {
  const state: WorkspaceState = {
    docs: initial.map((doc) => ({ ...doc })),
    uids: new Map(),
    uidSeq: 0,
    active: initial[0]?.id ?? null,
    stores: new Map(),
    unsubscribes: new Map(),
    listeners: new Set(),
    now: options.now ?? (() => Date.now()),
    idFactory: options.idFactory ?? defaultId,
    fallbackTitle: options.fallbackTitle ?? "Untitled",
    notify: () => {
      for (const listener of state.listeners) listener();
    },
  };
  for (const doc of state.docs) state.uids.set(doc.id, ++state.uidSeq);
  return state;
}
