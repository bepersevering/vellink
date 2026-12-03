/**
 * Table column widths in the WYSIWYG view.
 *
 * Widths are presentation-only: they never enter the IR or the Markdown source. The plugin
 * paints them as CSS variables through a node decoration (so ProseMirror keeps them across
 * redraws), and a delegated pointer handler on the host adjusts the nearest column edge.
 * No document transaction is produced by a drag — widths aren't undoable document edits.
 */
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import type { TableWidthMatrix } from "../table-width-store";
import { MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH } from "../table-width-store";

export const tableWidthPluginKey = new PluginKey<number>("vellink-table-width");

/** Paint stored widths without touching the document. */
export function createTableWidthPlugin(getWidths: () => TableWidthMatrix): Plugin {
  return new Plugin({
    key: tableWidthPluginKey,
    state: {
      init: () => 0,
      apply(tr, version) {
        return tr.getMeta(tableWidthPluginKey) ? version + 1 : version;
      },
    },
    props: {
      decorations(state) {
        const widths = getWidths();
        if (!widths.length) return null;
        const decorations: Decoration[] = [];
        let tableIndex = 0;
        state.doc.descendants((node, pos) => {
          if (node.type.name !== "table") return;
          const row = widths[tableIndex++];
          if (!row?.length) return;
          // Include the existing alignment variables so a decoration style that replaces
          // (rather than merges with) the node's own style never loses column alignment.
          const align = (node.attrs.align as Array<string | null> | null) ?? [];
          const style = [
            ...row.map((px, i) => `--col-width-${i + 1}:${Math.round(px)}px`),
            ...align.map((a, i) => (a ? `--col-align-${i + 1}:${a}` : "")).filter(Boolean),
          ].join(";");
          decorations.push(
            Decoration.node(pos, pos + node.nodeSize, { style, "data-table-widths": "1" }),
          );
        });
        return decorations.length ? DecorationSet.create(state.doc, decorations) : null;
      },
    },
  });
}

export interface TableWidthControllerOptions {
  getWidths(): TableWidthMatrix;
  setWidths(widths: TableWidthMatrix): void;
  /** Ask the editor to dispatch a meta transaction so decorations are recomputed. */
  refresh(): void;
}

/** Delegate pointer events on the editor host; returns a disposer. */
export function attachTableWidthDrag(
  host: HTMLElement,
  options: TableWidthControllerOptions,
): () => void {
  let active: {
    tableIndex: number;
    col: number;
    startX: number;
    startWidth: number;
    widths: number[][];
  } | null = null;

  const onDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const cell = (event.target as HTMLElement | null)?.closest("td, th");
    const table = cell?.closest("table");
    if (!cell || !table || !host.contains(table)) return;
    // Only grab the right 6px of a cell, so normal text selection still works.
    const rect = cell.getBoundingClientRect();
    if (rect.right - event.clientX > 6 || event.clientX > rect.right + 2) return;
    const tables = Array.from(host.querySelectorAll("table"));
    const tableIndex = tables.indexOf(table);
    const col = (cell as HTMLTableCellElement).cellIndex;
    if (tableIndex < 0 || col < 0) return;

    const stored = options.getWidths()[tableIndex]?.slice() ?? [];
    const measured = Array.from(table.rows[0]?.cells ?? []).map((c) =>
      Math.round(c.getBoundingClientRect().width),
    );
    const base = stored.length === measured.length ? stored.slice() : measured;
    if (!base.length || !base[col]) return;
    event.preventDefault();
    active = {
      tableIndex,
      col,
      startX: event.clientX,
      startWidth: base[col],
      widths: options.getWidths().map((row) => row.slice()),
    };
    active.widths[tableIndex] = base;
    host.setPointerCapture(event.pointerId);
  };

  const onMove = (event: PointerEvent) => {
    if (!active) return;
    const next = Math.max(
      MIN_COLUMN_WIDTH,
      Math.min(MAX_COLUMN_WIDTH, active.startWidth + event.clientX - active.startX),
    );
    if (next === active.widths[active.tableIndex][active.col]) return;
    active.widths[active.tableIndex][active.col] = next;
    options.setWidths(active.widths);
    options.refresh();
    event.preventDefault();
  };

  const onUp = (event: PointerEvent) => {
    if (!active) return;
    active = null;
    if (host.hasPointerCapture(event.pointerId)) host.releasePointerCapture(event.pointerId);
  };

  host.addEventListener("pointerdown", onDown);
  host.addEventListener("pointermove", onMove);
  host.addEventListener("pointerup", onUp);
  host.addEventListener("pointercancel", onUp);
  return () => {
    host.removeEventListener("pointerdown", onDown);
    host.removeEventListener("pointermove", onMove);
    host.removeEventListener("pointerup", onUp);
    host.removeEventListener("pointercancel", onUp);
  };
}
