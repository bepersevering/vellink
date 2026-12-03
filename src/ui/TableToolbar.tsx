/**
 * Floating toolbar shown while the caret is inside a table (G4).
 *
 * Markdown has no column widths, so the toolbar offers what actually persists: insert/delete
 * rows and columns, and per-column alignment (which is the delimiter row `:---:`). Every
 * button maps to one command, so the palette and keyboard could trigger the same code later.
 */
import { t } from "../i18n";
import type { TableAction, TableAlign } from "../core/view/table-edit";

interface Props {
  visible: boolean;
  align: TableAlign;
  onAction: (action: TableAction) => void;
  onResetWidths?: () => void;
}

export function TableToolbar({ visible, align, onAction, onResetWidths }: Props) {
  if (!visible) return null;

  const button = (action: TableAction, label: string, title: string, active = false) => (
    <button
      className={`tb-btn ${active ? "on" : ""}`}
      onMouseDown={(event) => {
        // Keep the editor selection: a plain click would move focus out of the document
        event.preventDefault();
        onAction(action);
      }}
      title={title}
      aria-label={title}
    >
      {label}
    </button>
  );

  return (
    <div className="table-toolbar" role="toolbar" aria-label={t("table.toolbar")}>
      <span className="tb-group">
        {button("row-before", "+↑", t("table.rowBefore"))}
        {button("row-after", "+↓", t("table.rowAfter"))}
        {button("row-delete", "−", t("table.rowDelete"))}
      </span>
      <span className="tb-sep" />
      <span className="tb-group">
        {button("col-before", "+←", t("table.colBefore"))}
        {button("col-after", "+→", t("table.colAfter"))}
        {button("col-delete", "−", t("table.colDelete"))}
      </span>
      <span className="tb-sep" />
      <span className="tb-group">
        {button("align-left", "⇤", t("table.alignLeft"), align === "left")}
        {button("align-center", "↔", t("table.alignCenter"), align === "center")}
        {button("align-right", "⇥", t("table.alignRight"), align === "right")}
      </span>
      {onResetWidths && (
        <>
          <span className="tb-sep" />
          <span className="tb-group">
            <button
              className="tb-btn"
              onMouseDown={(event) => {
                event.preventDefault();
                onResetWidths();
              }}
              title={t("table.resetWidths")}
              aria-label={t("table.resetWidths")}
            >
              ↺
            </button>
          </span>
        </>
      )}
    </div>
  );
}
