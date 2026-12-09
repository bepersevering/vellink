/**
 * Selection context menu for the WYSIWYG surface.
 *
 * All entries are action ids handled by the Editor: format ids go through the same
 * ProseMirror command table as the menu bar, table ids through the table toolbar's
 * commands, and clipboard/insert ids through the editor's own single undo stack.
 * There is deliberately no second copy of any editing behaviour here.
 */
import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";

export interface ContextTarget {
  table: boolean;
  code: boolean;
  image: boolean;
  link: boolean;
  math: boolean;
  selection: boolean;
}

interface Props {
  x: number;
  y: number;
  target: ContextTarget;
  onAction: (id: string) => void;
  onClose: () => void;
  /** Plugin commands declared under `editorContext`, appended as their own group. */
  pluginGroups?: readonly ContextMenuGroup[];
}

export interface ContextMenuItem {
  id: string;
  label: string;
  hint?: string;
}

export interface ContextMenuGroup {
  label: string;
  items: ContextMenuItem[];
}

type Item = ContextMenuItem;
type Group = ContextMenuGroup;

const item = (id: string, label: string, hint?: string): Item => ({ id, label, hint });

function groupsFor(target: ContextTarget): Group[] {
  const groups: Group[] = [
    {
      label: "menu.edit",
      items: [
        item("clip:cut", "ctx.cut", "⌘X"),
        item("clip:copy", "ctx.copy", "⌘C"),
        item("clip:paste", "ctx.paste", "⌘V"),
        item("clip:copy-source", "ctx.copyMarkdown", "⌘⇧C"),
        item("clip:copy-html", "ctx.copyHtml"),
      ],
    },
    {
      label: "menu.paragraph",
      items: [
        item("format:paragraph", "format.paragraph", "⌘0"),
        item("format:heading-1", "format.heading1", "⌘1"),
        item("format:heading-2", "format.heading2", "⌘2"),
        item("format:blockquote", "format.blockquote"),
        item("format:code-block", "format.codeBlock"),
        item("format:bullet-list", "format.bulletList"),
      ],
    },
    {
      label: "menu.format",
      items: [
        item("format:bold", "format.bold", "⌘B"),
        item("format:italic", "format.italic", "⌘I"),
        item("format:underline", "format.underline", "⌘U"),
        item("format:strike", "format.strike"),
        item("format:code", "format.code"),
        item("format:clear-format", "format.clearFormat"),
      ],
    },
  ];

  if (target.table) {
    groups.push({
      label: "menu.table",
      items: [
        item("table:row-before", "table.rowBefore"),
        item("table:row-after", "table.rowAfter"),
        item("table:row-delete", "table.rowDelete"),
        item("table:col-before", "table.colBefore"),
        item("table:col-after", "table.colAfter"),
        item("table:col-delete", "table.colDelete"),
        item("table:align-left", "table.alignLeft"),
        item("table:align-center", "table.alignCenter"),
        item("table:align-right", "table.alignRight"),
        item("table:copy", "cmd.copyTable"),
        item("table:beautify", "cmd.beautifyTable"),
      ],
    });
  }

  if (target.link) {
    groups.push({
      label: "menu.link",
      items: [item("link:copy", "ctx.copyLink"), item("link:open", "ctx.openLink")],
    });
  }

  if (target.math) {
    groups.push({
      label: "menu.math",
      items: [item("math:edit", "ctx.editMath")],
    });
  }

  if (target.code) {
    groups.push({
      label: "menu.code",
      items: [item("code:copy", "ctx.copyCode"), item("code:indent", "ctx.indentCode")],
    });
  }

  if (target.image) {
    groups.push({
      label: "menu.image",
      items: [
        item("image:open", "ctx.openImage"),
        item("image:copy-local", "ctx.copyImageLocal"),
        item("image:upload", "ctx.uploadImage"),
        item("image:insert", "ctx.insertImage"),
      ],
    });
  }

  groups.push({
    label: "menu.insert",
    items: [
      item("insert:link", "format.insertLink", "⌘⌥K"),
      item("insert:image", "format.insertImage"),
      item("insert:table", "cmd.insertTable"),
      item("insert:footnote", "format.insertFootnote"),
      item("format:horizontal-rule", "format.horizontalRule"),
    ],
  });

  return groups;
}

export function ContextMenu({ x, y, target, onAction, onClose, pluginGroups }: Props) {
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const groups = [...groupsFor(target), ...(pluginGroups ?? [])];
  const flat = groups.flatMap((group) => group.items);

  useEffect(() => {
    rootRef.current?.querySelector<HTMLButtonElement>(".ctx-item")?.focus();
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [onClose]);

  const left = Math.max(4, Math.min(x, window.innerWidth - 232));
  const top = Math.max(4, Math.min(y, window.innerHeight - Math.min(520, 40 + flat.length * 26)));

  return (
    <div
      ref={rootRef}
      className="context-menu"
      role="menu"
      aria-label={t("menu.context")}
      style={{ left, top }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        } else if (event.key === "ArrowDown") {
          event.preventDefault();
          setActive((i) => (i + 1) % flat.length);
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          setActive((i) => (i - 1 + flat.length) % flat.length);
        } else if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onAction(flat[active].id);
        }
      }}
    >
      {groups.map((group) => (
        <div className="ctx-group" key={group.label}>
          <div className="ctx-label">{t(group.label)}</div>
          {group.items.map((entry) => {
            const index = flat.indexOf(entry);
            return (
              <button
                className={`ctx-item ${index === active ? "on" : ""}`}
                role="menuitem"
                key={entry.id}
                tabIndex={index === active ? 0 : -1}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onAction(entry.id)}
              >
                <span>{t(entry.label)}</span>
                {entry.hint && <kbd>{entry.hint}</kbd>}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
