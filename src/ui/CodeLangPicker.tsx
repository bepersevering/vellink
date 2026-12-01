/**
 * Code-block language picker (G8).
 *
 * The chip is pinned to the top-right corner of the code block the caret (or pointer)
 * is inside; opening it shows a searchable list of fence languages plus an escape
 * hatch for anything not in the catalog. Picking a row writes the language into the
 * fence attribute, which the highlight plugin turns into fresh decorations — so the
 * code recolours without leaving WYSIWYG.
 *
 * Positioning is `fixed` against viewport coordinates handed in by the editor: the
 * document scrolls inside its own container, so measuring the block on every scroll
 * frame is simpler and more accurate than nesting an absolutely-positioned layer.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { canonicalLang, fenceLangFor, langLabel, searchLangs } from "../core/view/code-lang";
import { t } from "../i18n";

export interface CodeAnchor {
  top: number;
  right: number;
  bottom: number;
}

interface Props {
  /** Viewport rect of the code block; null hides the chip entirely. */
  anchor: CodeAnchor | null;
  /** Current fence language ("" when the fence has none). */
  lang: string;
  open: boolean;
  onToggle: () => void;
  onPick: (lang: string) => void;
  onClose: () => void;
}

export function CodeLangPicker({ anchor, lang, open, onToggle, onPick, onClose }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  // Reset the filter each time the menu opens so it never reopens on a stale search.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    // autoFocus is unreliable inside a freshly mounted portal-less layer
    const id = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onClose();
    };
    // Capture phase: the editor's own handlers must not swallow this.
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, onClose]);

  const items = useMemo(() => searchLangs(query), [query]);

  /**
   * Trailing "use whatever I typed" row. Shown when the query is not already a known
   * spelling, so a custom fence (`protobuf2`, `abc`) is one Enter away.
   */
  const custom = useMemo(() => {
    const value = query.trim();
    if (!value) return null;
    const picked = fenceLangFor(value);
    return items.some((item) => item.id === picked) ? null : picked;
  }, [query, items]);

  const rows = custom ? items.length + 1 : items.length;
  const current = canonicalLang(lang);

  /**
   * "Plain text" is the one catalog row that must follow the UI language; every other
   * label is a product name (JavaScript, Rust) that stays as-is in all locales.
   */
  const labelOf = (raw: string) =>
    canonicalLang(raw) === "text" ? t("code.lang.plain") : langLabel(raw);

  useEffect(() => {
    if (active >= rows) setActive(Math.max(0, rows - 1));
  }, [rows, active]);

  useEffect(() => {
    if (!open) return;
    const node = listRef.current?.querySelector<HTMLElement>(`[data-row="${active}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  if (!anchor) return null;

  const commit = (value: string) => {
    onPick(value);
    onClose();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!rows) return;
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setActive((prev) => (prev + delta + rows) % rows);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (custom && active === items.length) commit(custom);
      else if (items[active]) commit(items[active].id);
      else if (query.trim()) commit(fenceLangFor(query));
    }
  };

  return (
    <div
      className="code-lang"
      style={{ top: anchor.top, left: anchor.right }}
      ref={rootRef}
      onKeyDown={onKeyDown}
    >
      <button
        type="button"
        className={`code-lang-chip ${open ? "on" : ""}`}
        // Keep the editor selection: a plain click would move the caret out of the block
        onMouseDown={(event) => event.preventDefault()}
        onClick={onToggle}
        title={t("code.lang.title")}
        aria-label={t("code.lang.title")}
        aria-expanded={open}
      >
        {lang ? labelOf(lang) : t("code.lang.plain")}
      </button>

      {open && (
        <div className="code-lang-menu" role="dialog" aria-label={t("code.lang.title")}>
          <input
            ref={inputRef}
            className="code-lang-search"
            value={query}
            placeholder={t("code.lang.search")}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
          />
          <div className="code-lang-list" ref={listRef}>
            {items.map((item, index) => (
              <button
                key={item.id}
                type="button"
                data-row={index}
                className={`code-lang-row ${index === active ? "active" : ""} ${
                  item.id === current ? "current" : ""
                }`}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => commit(item.id)}
              >
                <span className="code-lang-name">{labelOf(item.id)}</span>
                <span className="code-lang-id">{item.id}</span>
              </button>
            ))}
            {custom && (
              <button
                type="button"
                data-row={items.length}
                className={`code-lang-row ${active === items.length ? "active" : ""}`}
                onMouseEnter={() => setActive(items.length)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => commit(custom)}
              >
                <span className="code-lang-name">{t("code.lang.custom", { name: custom })}</span>
              </button>
            )}
            {!rows && <div className="code-lang-empty">{t("code.lang.empty")}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
