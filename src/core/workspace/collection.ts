/**
 * DocumentCollection: order, CRUD, ids and uids.
 *
 * Independent of the editor: it never creates a DocumentStore, but it does move the store maps
 * with an id when `rekey` runs — the id *is* the document's identity in every other subsystem.
 * `disposeStore` is injected so this layer can be unit-tested without the undo stack.
 */

import { docTitle } from "../outline";
import {
  newDocumentSource,
  type DocSummary,
  type WorkspaceDoc,
  type WorkspaceState,
} from "./state";

export interface CollectionHooks {
  /** Called before a document is removed, so in-flight writes and undo state are torn down. */
  disposeStore?: (id: string) => void;
}

export class DocumentCollection {
  constructor(
    private readonly state: WorkspaceState,
    private readonly hooks: CollectionHooks = {},
  ) {}

  summaries(): DocSummary[] {
    return this.state.docs.map((doc) => ({
      id: doc.id,
      uid: `uid-${this.state.uids.get(doc.id) ?? 0}`,
      title: doc.title,
      dirty: doc.source !== doc.savedSource,
      updatedAt: doc.updatedAt,
    }));
  }

  get(id: string): WorkspaceDoc | undefined {
    return this.state.docs.find((doc) => doc.id === id);
  }

  /** 新建文档：置顶 + 分配 uid；调用方决定要不要同时激活它。 */
  create(title?: string, id?: string, source?: string): WorkspaceDoc {
    const name = this.uniqueTitle(title ?? this.state.fallbackTitle);
    const timestamp = this.state.now();
    const doc: WorkspaceDoc = {
      id: id ?? this.state.idFactory(name),
      title: name,
      source: source ?? newDocumentSource(name),
      savedSource: "",
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.state.docs.unshift(doc);
    this.state.uids.set(doc.id, ++this.state.uidSeq);
    this.state.active = doc.id;
    this.state.notify();
    return doc;
  }

  /**
   * 批量导入：源码由文件提供，不走 `newDocumentSource`。
   * 一次通知即可，避免多个文件导致多次重渲染和多次自动保存排队。
   */
  importDocs(
    entries: { title: string; source: string; id?: string; saved?: boolean }[],
  ): WorkspaceDoc[] {
    const added: WorkspaceDoc[] = [];
    const timestamp = this.state.now();
    const taken = new Set(this.state.docs.map((doc) => doc.title));

    for (const entry of entries) {
      const base = entry.title.trim() || this.state.fallbackTitle;
      let title = base;
      let suffix = 2;
      while (taken.has(title)) title = `${base} ${suffix++}`;
      taken.add(title);

      const doc: WorkspaceDoc = {
        id: entry.id ?? this.state.idFactory(title),
        title,
        source: entry.source,
        savedSource: entry.saved ? entry.source : "",
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      this.state.docs.unshift(doc);
      this.state.uids.set(doc.id, ++this.state.uidSeq);
      added.push(doc);
    }

    if (added.length > 0) {
      this.state.active = added[0].id;
      this.state.notify();
    }
    return added;
  }

  /** 删除文档：始终保留至少一篇，删掉当前文档时自动切到相邻的一篇。 */
  remove(id: string): boolean {
    if (this.state.docs.length <= 1) return false;
    const index = this.state.docs.findIndex((doc) => doc.id === id);
    if (index === -1) return false;

    this.hooks.disposeStore?.(id);
    this.state.uids.delete(id);
    this.state.docs.splice(index, 1);
    if (this.state.active === id) {
      this.state.active = this.state.docs[Math.min(index, this.state.docs.length - 1)].id;
    }
    this.state.notify();
    return true;
  }

  /** 换一个 id（文件后端 = 磁盘文件重命名），撤销栈、uid 和激活态一起搬。 */
  rekey(oldId: string, nextId: string): boolean {
    if (oldId === nextId) return false;
    const doc = this.get(oldId);
    if (!doc || this.get(nextId)) return false;

    doc.id = nextId;

    const uid = this.state.uids.get(oldId);
    this.state.uids.delete(oldId);
    if (uid !== undefined) this.state.uids.set(nextId, uid);

    const store = this.state.stores.get(oldId);
    if (store) {
      this.state.stores.delete(oldId);
      this.state.stores.set(nextId, store);
    }
    const unsubscribe = this.state.unsubscribes.get(oldId);
    if (unsubscribe) {
      this.state.unsubscribes.delete(oldId);
      this.state.unsubscribes.set(nextId, unsubscribe);
    }
    if (this.state.active === oldId) this.state.active = nextId;

    this.state.notify();
    return true;
  }

  /** 重排顺序；ids 未覆盖的文档按原顺序补在末尾。 */
  reorder(ids: string[]): void {
    const order = new Map(this.state.docs.map((doc) => [doc.id, doc]));
    const next: WorkspaceDoc[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      const doc = order.get(id);
      if (doc && !seen.has(id)) {
        next.push(doc);
        seen.add(id);
      }
    }
    for (const doc of this.state.docs) if (!seen.has(doc.id)) next.push(doc);
    if (next.length === this.state.docs.length && next.every((d, i) => d === this.state.docs[i]))
      return;
    this.state.docs.splice(0, this.state.docs.length, ...next);
    this.state.notify();
  }

  /** 给外部文件新增文档用；与 create 不同，它保留文件的标题和落盘时间。 */
  adopt(file: { id: string; source: string; updatedAt: number }): boolean {
    if (this.get(file.id)) return false;
    this.state.docs.unshift({
      id: file.id,
      title: docTitle(file.source, this.state.fallbackTitle),
      source: file.source,
      savedSource: file.source,
      createdAt: file.updatedAt,
      updatedAt: file.updatedAt,
    });
    this.state.uids.set(file.id, ++this.state.uidSeq);
    return true;
  }

  private uniqueTitle(base: string): string {
    const trimmed = base.trim() || this.state.fallbackTitle;
    const taken = new Set(this.state.docs.map((doc) => doc.title));
    if (!taken.has(trimmed)) return trimmed;
    let index = 2;
    while (taken.has(`${trimmed} ${index}`)) index += 1;
    return `${trimmed} ${index}`;
  }
}
