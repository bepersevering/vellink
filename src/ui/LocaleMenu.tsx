/**
 * Language picker for the title bar.
 *
 * The globe button used to open the whole Settings dialog even though its label said
 * "switch language" — the language select was buried in a long settings form. This inline
 * menu makes the stated action true: click globe, pick a language, done. It shares the
 * menubar popup styling and reuses the host-rendered locale list (no plugin HTML).
 */
import { useEffect, useRef, useState } from "react";
import { listLocales, setLocale, useLocale } from "../i18n";
import { Icon } from "./Icon";
import { t } from "../i18n";

export function LocaleMenu() {
  const { locale } = useLocale();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="menu-group locale-menu" ref={rootRef}>
      <button
        className={`icon-btn ${open ? "on" : ""}`}
        aria-expanded={open}
        aria-haspopup="menu"
        title={t("titlebar.language")}
        aria-label={t("titlebar.language")}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="lang" />
      </button>
      {open && (
        <div className="menu-popup locale-popup" role="menu">
          {listLocales().map((item) => (
            <button
              className={`menu-item ${item.id === locale ? "on" : ""}`}
              role="menuitemradio"
              aria-checked={item.id === locale}
              key={item.id}
              onClick={() => {
                setLocale(item.id);
                setOpen(false);
              }}
            >
              <span>{item.label}</span>
              {item.id === locale && <span className="locale-check">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
