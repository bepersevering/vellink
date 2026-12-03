/**
 * Per-document table column widths.
 *
 * Markdown has no syntax for column widths, so they live beside the document rather than
 * in it: the `.md` file stays portable and the widths are a local presentation preference.
 * Indexes are table order (top-level tables, document order) then column order.
 *
 * Stored through the persistence port; a failing backend degrades to a session-only store
 * instead of throwing into the editor's pointer handler.
 */
import { resolveBackend } from "./persist";

const KEY = "vellink:table-widths:v1";
const MIN_PX = 48;
const MAX_PX = 800;
const MAX_COLS = 12;

export type TableWidthMatrix = ReadonlyArray<readonly number[]>;

function normaliseWidths(value: unknown): number[][] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((row): row is number[] => Array.isArray(row))
    .slice(0, 64)
    .map((row) =>
      row
        .filter((n): n is number => typeof n === "number" && Number.isFinite(n))
        .slice(0, MAX_COLS)
        .map((n) => Math.max(MIN_PX, Math.min(MAX_PX, Math.round(n)))),
    );
}

export interface TableWidthStore {
  get(docId: string): TableWidthMatrix;
  set(docId: string, widths: TableWidthMatrix): void;
  removeDoc(docId: string): void;
  rekey(from: string, to: string): void;
  clear(): void;
}

export function createTableWidthStore(
  storageArg?: Parameters<typeof resolveBackend>[0],
): TableWidthStore {
  const storage = resolveBackend(storageArg);

  const readAll = (): Record<string, number[][]> => {
    try {
      const raw = storage.get(KEY);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const out: Record<string, number[][]> = {};
      for (const [docId, value] of Object.entries(parsed as Record<string, unknown>)) {
        const widths = normaliseWidths(value);
        if (widths.length) out[docId] = widths;
      }
      return out;
    } catch {
      return {};
    }
  };

  const writeAll = (all: Record<string, number[][]>) => {
    try {
      storage.set(KEY, JSON.stringify(all));
    } catch {
      // The port's shadow map already covers private mode; never break a drag on write failure.
    }
  };

  return {
    get(docId) {
      return readAll()[docId] ?? [];
    },
    set(docId, widths) {
      const all = readAll();
      const normalised = normaliseWidths(widths);
      if (normalised.length) all[docId] = normalised;
      else delete all[docId];
      writeAll(all);
    },
    removeDoc(docId) {
      const all = readAll();
      if (!(docId in all)) return;
      delete all[docId];
      writeAll(all);
    },
    rekey(from, to) {
      if (from === to) return;
      const all = readAll();
      if (!(from in all)) return;
      all[to] = all[from];
      delete all[from];
      writeAll(all);
    },
    clear() {
      writeAll({});
    },
  };
}

export {
  MIN_PX as MIN_COLUMN_WIDTH,
  MAX_PX as MAX_COLUMN_WIDTH,
  MAX_COLS as MAX_TABLE_COLS_STORED,
};
