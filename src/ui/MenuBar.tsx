/**
 * Traditional application menu bar (file / edit / format / view / tools / help).
 *
 * Every entry is a real `CommandItem` from the shared command table, so a menu click goes
 * through the exact same dispatcher as the command palette and keyboard shortcuts — no second
 * implementation of "new document", "export", etc. Menus are pure host UI: plugin commands are
 * contributed separately through the plugin panel / palette.
 */

import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { commands, type CommandItem } from "./data";

interface Props {
  onRun: (cmd: CommandItem) => void;
}

/** Action ids grouped under each top-level menu (kept here so data.ts stays palette-oriented). */
const MENUS: Array<{ id: string; label: string; actions: string[] }> = [
  {
    id: "file",
    label: "menu.file",
    actions: [
      "new-doc",
      "new-from-template",
      "daily-note",
      "open-folder",
      "open-file",
      "import",
      "save",
      "export",
      "properties",
    ],
  },
  {
    id: "edit",
    label: "menu.edit",
    actions: ["undo", "redo", "find", "search-library", "copy-source"],
  },
  {
    id: "format",
    label: "menu.format",
    actions: ["insert-table", "ai-continue", "ai-polish", "ai-translate"],
  },
  {
    id: "view",
    label: "menu.view",
    actions: ["source", "toggle-focus", "toggle-theme", "revisions"],
  },
  {
    id: "tools",
    label: "menu.tools",
    actions: ["sync", "check-update", "snapshot", "settings"],
  },
];

const byAction = new Map(commands.map((cmd) => [cmd.action, cmd]));

export function MenuBar({ onRun }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Close on outside click / Escape: a menu that stays open after acting feels broken.
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(null);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="menu-bar" ref={rootRef} role="menubar" aria-label={t("menu.bar")}>
      {MENUS.map((menu) => (
        <div className="menu-group" key={menu.id}>
          <button
            className={`menu-trigger ${open === menu.id ? "on" : ""}`}
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === menu.id}
            onClick={() => setOpen((current) => (current === menu.id ? null : menu.id))}
            onMouseEnter={() => open && setOpen(menu.id)}
          >
            {t(menu.label)}
          </button>
          {open === menu.id && (
            <div className="menu-popup" role="menu">
              {menu.actions.map((action) => {
                const cmd = byAction.get(action);
                if (!cmd) return null;
                return (
                  <button
                    className="menu-item"
                    role="menuitem"
                    key={action}
                    onClick={() => {
                      setOpen(null);
                      onRun(cmd);
                    }}
                  >
                    <span>{t(cmd.label)}</span>
                    {cmd.hint && <kbd>{cmd.hint}</kbd>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
