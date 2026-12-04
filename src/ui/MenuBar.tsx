/**
 * Traditional application menu bar (file / edit / paragraph / format / view / tools / help).
 *
 * Every entry is a real `CommandItem` from the shared command table, so a menu click goes
 * through the exact same dispatcher as the command palette and keyboard shortcuts — no second
 * implementation of "new document", "bold", etc. Menus are pure host UI: plugin commands are
 * contributed separately through the plugin panel / palette.
 *
 * Submenus (Paragraph → Heading, Edit → Select) use a single `children` level. Keyboard
 * support: left/right move between top-level menus, down/up walk items, Enter/Space activates
 * or opens a submenu, Home/End jump, Escape closes and restores focus.
 */
import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { storage as persist } from "../core/persist";
import { commands, type CommandItem } from "./data";

type MenuEntry = string | { label: string; actions: string[] };

interface MenuDef {
  id: string;
  label: string;
  entries: MenuEntry[];
}

const fmt = (id: string) => `format:${id}`;

/**
 * Seven menus, matching the traditional writing-app layout: file / edit / paragraph /
 * format / view / theme / help. Entries are action ids from the shared command table; an
 * unknown id is hidden, so adding a menu never duplicates behaviour.
 */
const MENUS: MenuDef[] = [
  {
    id: "file",
    label: "menu.file",
    entries: [
      "new-doc",
      "new-from-template",
      "daily-note",
      "open-folder",
      "open-file",
      "import",
      "import-rich",
      "save",
      "save-as",
      "save-all",
      "export",
      "print",
      "rename-doc",
      "move-doc",
      "restore",
      "reveal-doc",
      "properties",
      "close-doc",
    ],
  },
  {
    id: "edit",
    label: "menu.edit",
    entries: [
      "undo",
      "redo",
      "find-replace",
      "find",
      "search-library",
      "copy-source",
      "copy-html",
      "paste-plain",
      "delete-word",
      "jump-top",
      "jump-bottom",
      fmt("select-all"),
      {
        label: "menu.select",
        actions: [fmt("select-word"), fmt("select-line"), fmt("select-sentence")],
      },
      "select-style-range",
      "spellcheck",
      "word-count",
      "palette",
    ],
  },
  {
    id: "paragraph",
    label: "menu.paragraph",
    entries: [
      {
        label: "menu.heading",
        actions: [
          fmt("heading-1"),
          fmt("heading-2"),
          fmt("heading-3"),
          fmt("heading-4"),
          fmt("heading-5"),
          fmt("heading-6"),
        ],
      },
      fmt("paragraph"),
      fmt("heading-promote"),
      fmt("heading-demote"),
      fmt("blockquote"),
      fmt("lift-block"),
      fmt("bullet-list"),
      fmt("ordered-list"),
      fmt("task-list"),
      fmt("indent-list"),
      fmt("outdent-list"),
      fmt("code-block"),
      fmt("math-block"),
      fmt("horizontal-rule"),
      "copy-table",
      "beautify-table",
      fmt("insert-toc"),
      fmt("insert-frontmatter"),
      fmt("insert-link-ref"),
    ],
  },
  {
    id: "format",
    label: "menu.format",
    entries: [
      fmt("bold"),
      fmt("italic"),
      fmt("underline"),
      fmt("strike"),
      fmt("code"),
      fmt("insert-link"),
      fmt("insert-image"),
      fmt("insert-inline-math"),
      fmt("insert-footnote"),
      fmt("subscript"),
      fmt("superscript"),
      fmt("highlight"),
      fmt("clear-format"),
      "ai-continue",
      "ai-polish",
      "ai-translate",
    ],
  },
  {
    id: "view",
    label: "menu.view",
    entries: [
      "source",
      {
        label: "menu.viewPanes",
        actions: ["outline", "file-list", "file-tree"],
      },
      "typewriter",
      "toggle-focus",
      "fullscreen",
      "new-window",
      "always-on-top",
      "devtools",
      "zoom-in",
      "zoom-out",
      "webview-zoom-in",
      "webview-zoom-out",
      "webview-zoom-reset",
      "actual-size",
      "diagnostics",
      "revisions",
    ],
  },
  {
    id: "theme",
    label: "menu.theme",
    entries: ["theme:light", "theme:dark", "theme:system", "theme:manage", "theme:more"],
  },
  {
    id: "help",
    label: "menu.help",
    entries: [
      "quick-start",
      "markdown-ref",
      "feedback",
      "check-update",
      "sync",
      "snapshot",
      "settings",
      "shortcuts",
      "about",
    ],
  },
];

const byAction = new Map(commands.map((cmd) => [cmd.action, cmd]));

/** Theme mode is persisted in settings; the DOM only carries the resolved light/dark value. */
function checkedAction(action: string): boolean {
  if (action === "toggle-focus") return document.body.classList.contains("focus-mode");
  if (!action.startsWith("theme:")) return false;
  const mode = action.slice("theme:".length);
  try {
    const raw = JSON.parse(persist.get("vellink-settings:v1") ?? "{}") as { theme?: string };
    // A missing key means the default, which is "system".
    return (raw.theme ?? "system") === mode;
  } catch {
    return mode === "system";
  }
}

/** Visible entries of a menu: submenus count as one item, unknown actions are hidden. */
function visibleEntries(menu: MenuDef): MenuEntry[] {
  return menu.entries.filter((entry) =>
    typeof entry === "string" ? byAction.has(entry) : entry.actions.some((a) => byAction.has(a)),
  );
}

export function MenuBar({ onRun }: { onRun: (cmd: CommandItem) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [submenu, setSubmenu] = useState<string | null>(null);
  const [activeItem, setActiveItem] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(null);
        setSubmenu(null);
      }
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const focusTrigger = (index: number) => {
    const wrapped = (index + MENUS.length) % MENUS.length;
    triggerRefs.current[wrapped]?.focus();
  };

  const openMenu = (id: string) => {
    setOpen(id);
    setSubmenu(null);
    setActiveItem(0);
  };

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
        openMenu(menuId);
        break;
      case "Escape":
        event.preventDefault();
        setOpen(null);
        break;
    }
  };

  const onPopupKeyDown = (
    event: React.KeyboardEvent,
    menuIndex: number,
    menu: MenuDef,
    count: number,
  ) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActiveItem((i) => (i + 1) % Math.max(1, count));
        setSubmenu(null);
        break;
      case "ArrowUp":
        event.preventDefault();
        setActiveItem((i) => (i - 1 + count) % Math.max(1, count));
        setSubmenu(null);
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
        if (typeof visibleEntries(menu)[activeItem] === "object") {
          event.preventDefault();
          const entry = visibleEntries(menu)[activeItem] as { label: string };
          setSubmenu(entry.label);
        } else {
          event.preventDefault();
          setOpen(null);
          focusTrigger(menuIndex + 1);
        }
        break;
      case "ArrowLeft":
        event.preventDefault();
        if (submenu) setSubmenu(null);
        else {
          setOpen(null);
          focusTrigger(menuIndex - 1);
        }
        break;
      case "Escape":
        event.preventDefault();
        if (submenu) setSubmenu(null);
        else {
          setOpen(null);
          focusTrigger(menuIndex);
        }
        break;
    }
  };

  const run = (cmd: CommandItem | undefined) => {
    setOpen(null);
    setSubmenu(null);
    if (cmd) onRun(cmd);
  };

  return (
    <div className="menu-bar" ref={rootRef} role="menubar" aria-label={t("menu.bar")}>
      {MENUS.map((menu, index) => {
        const entries = visibleEntries(menu);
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
              onMouseDown={(event) => event.preventDefault()}
              onClick={() =>
                open === menu.id ? (setOpen(null), setSubmenu(null)) : openMenu(menu.id)
              }
              onMouseEnter={() => open && openMenu(menu.id)}
              onKeyDown={(event) => onMenuKeyDown(event, index, menu.id)}
            >
              {t(menu.label)}
            </button>
            {open === menu.id && (
              <div
                className="menu-popup"
                role="menu"
                onKeyDown={(event) => onPopupKeyDown(event, index, menu, entries.length)}
              >
                {entries.map((entry, itemIndex) => {
                  if (typeof entry === "string") {
                    const cmd = byAction.get(entry)!;
                    return (
                      <button
                        className={`menu-item ${itemIndex === activeItem ? "on" : ""}`}
                        role="menuitem"
                        key={cmd.action}
                        tabIndex={itemIndex === activeItem ? 0 : -1}
                        onMouseEnter={() => {
                          setActiveItem(itemIndex);
                          setSubmenu(null);
                        }}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => run(cmd)}
                      >
                        <span className="menu-check" aria-hidden="true">
                          {checkedAction(cmd.action) ? "✓" : ""}
                        </span>
                        <span>{t(cmd.label)}</span>
                        {cmd.hint && <kbd>{cmd.hint}</kbd>}
                      </button>
                    );
                  }
                  const isOpen = submenu === entry.label;
                  return (
                    <div
                      className="menu-subgroup"
                      key={entry.label}
                      onMouseEnter={() => {
                        setActiveItem(itemIndex);
                        setSubmenu(entry.label);
                      }}
                    >
                      <button
                        className={`menu-item ${itemIndex === activeItem ? "on" : ""}`}
                        role="menuitem"
                        aria-haspopup="menu"
                        aria-expanded={isOpen}
                        tabIndex={itemIndex === activeItem ? 0 : -1}
                      >
                        <span>{t(entry.label)}</span>
                        <span aria-hidden="true">›</span>
                      </button>
                      {isOpen && (
                        <div className="menu-popup menu-subpopup" role="menu">
                          {entry.actions
                            .filter((a) => byAction.has(a))
                            .map((action) => {
                              const cmd = byAction.get(action)!;
                              return (
                                <button
                                  className="menu-item"
                                  role="menuitem"
                                  key={cmd.action}
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={() => run(cmd)}
                                >
                                  <span className="menu-check" aria-hidden="true">
                                    {checkedAction(cmd.action) ? "✓" : ""}
                                  </span>
                                  <span>{t(cmd.label)}</span>
                                  {cmd.hint && <kbd>{cmd.hint}</kbd>}
                                </button>
                              );
                            })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
