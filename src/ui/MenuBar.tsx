/**
 * Traditional application menu bar (file / edit / format / view / tools / help).
 *
 * Every entry is a real `CommandItem` from the shared command table, so a menu click goes
 * through the exact same dispatcher as the command palette and keyboard shortcuts — no second
 * implementation of "new document", "export", etc. Menus are pure host UI: plugin commands are
 * contributed separately through the plugin panel / palette.
 *
 * Full keyboard support (WAI-ARIA menubar): left/right move between top-level menus, down/up
 * open and walk items, Enter/Space activates, Home/End jump, Escape closes and restores focus.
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
  {
    id: "help",
    label: "menu.help",
    actions: ["shortcuts", "about"],
  },
];

const byAction = new Map(commands.map((cmd) => [cmd.action, cmd]));

export function MenuBar({ onRun }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const [activeItem, setActiveItem] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Close on outside click / Escape: a menu that stays open after acting feels broken.
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(null);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const focusTrigger = (index: number) => {
    const wrapped = (index + MENUS.length) % MENUS.length;
    triggerRefs.current[wrapped]?.focus();
  };

  const itemCount = (menuId: string) =>
    MENUS.find((menu) => menu.id === menuId)?.actions.filter((a) => byAction.has(a)).length ?? 0;

  const onMenuKeyDown = (event: React.KeyboardEvent, menuIndex: number, menuId: string) => {
    switch (event.key) {
      case "ArrowRight":
        event.preventDefault();
        setOpen(null);
        focusTrigger(menuIndex + 1);
        break;
      case "ArrowLeft":
        event.preventDefault();
        setOpen(null);
        focusTrigger(menuIndex - 1);
        break;
      case "Home":
        event.preventDefault();
        focusTrigger(0);
        break;
      case "End":
        event.preventDefault();
        focusTrigger(MENUS.length - 1);
        break;
      case "ArrowDown":
      case "Enter":
      case " ":
        event.preventDefault();
        if (open === menuId && event.key === "ArrowDown") {
          setActiveItem((i) => (i + 1) % Math.max(1, itemCount(menuId)));
        } else {
          setOpen(menuId);
          setActiveItem(0);
        }
        break;
      case "Escape":
        event.preventDefault();
        setOpen(null);
        break;
    }
  };

  const onPopupKeyDown = (event: React.KeyboardEvent, menuIndex: number, menuId: string) => {
    const count = itemCount(menuId);
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActiveItem((i) => (i + 1) % Math.max(1, count));
        break;
      case "ArrowUp":
        event.preventDefault();
        setActiveItem((i) => (i - 1 + count) % Math.max(1, count));
        break;
      case "Home":
        event.preventDefault();
        setActiveItem(0);
        break;
      case "End":
        event.preventDefault();
        setActiveItem(count - 1);
        break;
      case "ArrowRight":
        event.preventDefault();
        setOpen(null);
        focusTrigger(menuIndex + 1);
        break;
      case "ArrowLeft":
        event.preventDefault();
        setOpen(null);
        focusTrigger(menuIndex - 1);
        break;
      case "Escape":
        event.preventDefault();
        setOpen(null);
        focusTrigger(menuIndex);
        break;
    }
  };

  return (
    <div className="menu-bar" ref={rootRef} role="menubar" aria-label={t("menu.bar")}>
      {MENUS.map((menu, index) => {
        const items = menu.actions
          .map((action) => byAction.get(action))
          .filter(Boolean) as CommandItem[];
        return (
          <div className="menu-group" key={menu.id}>
            <button
              ref={(el) => {
                triggerRefs.current[index] = el;
              }}
              className={`menu-trigger ${open === menu.id ? "on" : ""}`}
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={open === menu.id}
              tabIndex={index === 0 ? 0 : -1}
              onClick={() => {
                setOpen((current) => (current === menu.id ? null : menu.id));
                setActiveItem(0);
              }}
              onMouseEnter={() => open && setOpen(menu.id)}
              onKeyDown={(event) => onMenuKeyDown(event, index, menu.id)}
            >
              {t(menu.label)}
            </button>
            {open === menu.id && (
              <div
                className="menu-popup"
                role="menu"
                onKeyDown={(event) => onPopupKeyDown(event, index, menu.id)}
              >
                {items.map((cmd, itemIndex) => (
                  <button
                    className={`menu-item ${itemIndex === activeItem ? "on" : ""}`}
                    role="menuitem"
                    key={cmd.action}
                    tabIndex={itemIndex === activeItem ? 0 : -1}
                    onMouseEnter={() => setActiveItem(itemIndex)}
                    onClick={() => {
                      setOpen(null);
                      onRun(cmd);
                    }}
                  >
                    <span>{t(cmd.label)}</span>
                    {cmd.hint && <kbd>{cmd.hint}</kbd>}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
