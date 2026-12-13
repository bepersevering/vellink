/**
 * Workspace — 多文档权威状态的门面（A5 后）。
 *
 * 每个文档持有自己的 DocumentStore（独立撤销栈），工作区订阅 store 通知，
 * 把「编辑器 / 插件写入 / 撤销」统一折算成 source + dirty + title。
 * 标题不单独存储：永远由首个一级标题派生，避免标题与正文两处真源。
 *
 * 具体职责已按 FreeBSD GEOM 的方式分层：集合 CRUD / 激活态 / 全库搜索 / 外部同步
 * 各有一个可独立构造的层，共享同一份可变 state；这里只保留撤销权威（store 的懒创建
 * 与订阅）、落盘标记和订阅分发，并把其余调用转发下去。这里不做持久化也不碰 React。
 */

import { createRegistry } from "./command/registry";
import { docTitle } from "./outline";
import { parseMarkdown } from "./parser/markdown";
import { DocumentStore } from "./store";
import { DocumentCollection } from "./workspace/collection";
import { ActiveSession } from "./workspace/session";
import { LibrarySearch } from "./workspace/search";
import { ExternalSync, resetStoreFromSource } from "./workspace/sync";
import { createWorkspaceState, type WorkspaceState } from "./workspace/state";

export type {
  WorkspaceDoc,
  DocSummary,
  ExternalFile,
  NoteMatch,
  SearchOptions,
  WorkspaceOptions,
} from "./workspace/state";
export { newDocumentSource } from "./workspace/state";
import type {
  DocSummary,
  ExternalFile,
  NoteMatch,
  SearchOptions,
  WorkspaceDoc,
  WorkspaceOptions,
} from "./workspace/state";

export class Workspace {
  private readonly state: WorkspaceState;
  private readonly collection: DocumentCollection;
  private readonly session: ActiveSession;
  private readonly searchEngine: LibrarySearch;
  private readonly external: ExternalSync;

  constructor(initial: WorkspaceDoc[] = [], options: WorkspaceOptions = {}) {
    this.state = createWorkspaceState(initial, options);
    this.collection = new DocumentCollection(this.state, {
      disposeStore: (id) => this.disposeStore(id),
    });
    this.session = new ActiveSession(this.state);
    this.searchEngine = new LibrarySearch(this.state);
    this.external = new ExternalSync(this.state, this.collection, {
      resetStore: (id, source) => resetStoreFromSource(this.state, id, source),
    });
  }

  /* ------------------------------ 读取 ------------------------------ */

  summaries(): DocSummary[] {
    return this.collection.summaries();
  }

  get(id: string): WorkspaceDoc | undefined {
    return this.collection.get(id);
  }

  get activeId(): string | null {
    return this.session.activeId;
  }

  activeDoc(): WorkspaceDoc | null {
    return this.session.activeDoc();
  }

  search(query: string, options: SearchOptions = {}): NoteMatch[] {
    return this.searchEngine.search(query, options);
  }

  /* ------------------------------ 变更 ------------------------------ */

  setActive(id: string): boolean {
    return this.session.setActive(id);
  }

  create(title?: string, id?: string, source?: string): WorkspaceDoc {
    return this.collection.create(title, id, source);
  }

  importDocs(
    entries: { title: string; source: string; id?: string; saved?: boolean }[],
  ): WorkspaceDoc[] {
    return this.collection.importDocs(entries);
  }

  remove(id: string): boolean {
    return this.collection.remove(id);
  }

  rekey(oldId: string, nextId: string): boolean {
    return this.collection.rekey(oldId, nextId);
  }

  reorder(ids: string[]): void {
    this.collection.reorder(ids);
  }

  /** 落盘成功后调用：把当前源码标记为已保存。 */
  markSaved(id: string, source?: string): void {
    const doc = this.get(id);
    if (!doc) return;
    const saved = source ?? doc.source;
    if (doc.savedSource === saved) return;
    doc.savedSource = saved;
    this.state.notify();
  }

  /**
   * Resolve an external-edit conflict by adopting the disk version ("use theirs").
   * Unlike `syncExternal` this overrides dirty memory on purpose: the user explicitly chose the
   * disk content, and the undo stack is reset so they can't undo into the discarded draft.
   */
  adoptExternal(id: string, source: string, updatedAt?: number): void {
    const doc = this.get(id);
    if (!doc) return;
    doc.source = source;
    doc.savedSource = source;
    doc.title = docTitle(source, this.state.fallbackTitle);
    if (updatedAt !== undefined) doc.updatedAt = updatedAt;
    this.state.stores.get(id)?.reset(parseMarkdown({ source }).ir);
    this.state.notify();
  }

  syncExternal(
    files: ExternalFile[],
    presentIds: string[],
  ): { added: string[]; updated: string[]; removed: string[] } {
    return this.external.syncExternal(files, presentIds);
  }

  /* ------------------------------ 撤销权威 ------------------------------ */

  /**
   * 取（并懒创建）文档的 DocumentStore。
   *
   * 每个 store 用独立的 CommandRegistry：多文档同时存在时，全局注册表里
   * 只该有一份 doc.undo，否则第二个文档一创建就撞 "already registered"。
   */
  store(id: string): DocumentStore | null {
    const doc = this.get(id);
    if (!doc) return null;
    const existing = this.state.stores.get(id);
    if (existing) return existing;

    const store = new DocumentStore(parseMarkdown({ source: doc.source }).ir, createRegistry());
    this.state.stores.set(id, store);
    // 捕获文档对象而不是 id：重命名后 id 会变，靠 id 再查就查不到了
    this.state.unsubscribes.set(
      id,
      store.subscribe(() => {
        const { source } = store.getDocument();
        if (source === doc.source) return;
        doc.source = source;
        doc.title = docTitle(source, this.state.fallbackTitle);
        doc.updatedAt = this.state.now();
        this.state.notify();
      }),
    );
    return store;
  }

  /* ------------------------------ 订阅 ------------------------------ */

  subscribe(listener: () => void): () => void {
    this.state.listeners.add(listener);
    return () => this.state.listeners.delete(listener);
  }

  dispose(): void {
    for (const id of [...this.state.stores.keys()]) this.disposeStore(id);
    this.state.listeners.clear();
  }

  private disposeStore(id: string): void {
    this.state.unsubscribes.get(id)?.();
    this.state.unsubscribes.delete(id);
    this.state.stores.get(id)?.dispose();
    this.state.stores.delete(id);
  }
}
