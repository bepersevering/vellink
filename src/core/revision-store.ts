/**
 * Revision persistence.
 *
 * Stored in localStorage, independent of the workspace folder: revision
 * history follows the app, not a particular document directory, so switching
 * folders doesn't silently drop history. Desktop and browser share the same
 * store — revisions are a local safety net, not a sync concern.
 *
 * Corrupt entries are dropped individually; one bad snapshot never breaks
 * the whole history.
 */
import {
  appendRevision,
  createRevision,
  shouldSnapshot,
  type Revision,
} from "./revisions";

const KEY = "vellink:revisions:v1";
/** Keep history bounded across all documents, not just per document. */
const GLOBAL_LIMIT = 300;

function safeStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function isRevision(value: unknown): value is Revision {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.id === "string" &&
    typeof r.docId === "string" &&
    typeof r.source === "string" &&
    typeof r.createdAt === "number" &&
    typeof r.manual === "boolean"
  );
}

export interface RevisionStore {
  list(): Revision[];
  /** Record a snapshot if worth keeping. Returns the new history. */
  record(docId: string, source: string, manual?: boolean, label?: string): Revision[];
  /** Remove all revisions for a document (e.g. after deleting it). */
  removeDoc(docId: string): void;
  /** Follow a document id change (file rename); ids include the full path on desktop. */
  rekey(from: string, to: string): void;
  /** Remove everything (settings reset / privacy). */
  clear(): void;
}

/** In-memory / localStorage-backed store with a memory fallback. */
export function createRevisionStore(storageArg?: Storage | null): RevisionStore {
  const storage = storageArg === undefined ? safeStorage() : storageArg;
  let memory: Revision[] = [];

  const read = (): Revision[] => {
    if (!storage) return memory;
    try {
      const raw = storage.getItem(KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(isRevision).slice(0, GLOBAL_LIMIT);
    } catch {
      return [];
    }
  };

  const write = (revisions: Revision[]) => {
    const trimmed = revisions.slice(0, GLOBAL_LIMIT);
    if (storage) {
      try {
        storage.setItem(KEY, JSON.stringify(trimmed));
        return;
      } catch {
        // Quota or private mode: fall back to memory for this session
      }
    }
    memory = trimmed;
  };

  return {
    list() {
      return read();
    },
    record(docId, source, manual = false, label) {
      const all = read();
      const previous = all.find((r) => r.docId === docId);
      if (!shouldSnapshot(previous, source, manual)) return all;
      const seq = all.length + 1;
      const revision = createRevision(
        docId,
        source,
        Date.now(),
        seq,
        manual,
        label,
      );
      const docHistory = appendRevision(
        all.filter((r) => r.docId === docId),
        revision,
      );
      const next = [...docHistory, ...all.filter((r) => r.docId !== docId)];
      write(next);
      return next;
    },
    removeDoc(docId) {
      write(read().filter((r) => r.docId !== docId));
    },
    rekey(from, to) {
      if (from === to) return;
      write(read().map((r) => (r.docId === from ? { ...r, docId: to } : r)));
    },
    clear() {
      write([]);
    },
  };
}
