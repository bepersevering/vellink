/**
 * G6 quick switch: one dialog for fuzzy file search, bookmarks and recently opened notes.
 *
 * Takes plain data snapshots so it owns no persistence and no workspace; every action is
 * delegated to the caller. Fuzzy ranking lives in core/fuzzy and is pure, so the dialog only
 * handles selection/keyboard and rendering.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../i18n";
import { fuzzyRank, highlightRuns, type FuzzyMatch } from "../core/fuzzy";
import type { Bookmark, BookmarksState } from "../core/bookmarks";
import type { RecentDoc } from "../core/recents";
import { Icon, type IconName } from "./Icon";

export interface QuickDoc {
  id: string;
  title: string;
  source?: string;
}

type Tab = "files" | "bookmarks" | "recents";

interface Props {
  open: boolean;
  docs: readonly QuickDoc[];
  bookmarks: BookmarksState;
  recents: readonly RecentDoc[];
  onOpen: (id: string, offset: number) => void;
  onRemoveBookmark: (id: string) => void;
  onClose: () => void;
}

interface Row {
  key: string;
  icon: IconName;
  label: string;
  meta?: string;
  match: FuzzyMatch;
  onPick: () => void;
  removable?: string;
}

const TABS: Tab[] = ["files", "bookmarks", "recents"];

export function QuickSwitchDialog({
  open,
  docs,
  bookmarks,
  recents,
  onOpen,
  onRemoveBookmark,
  onClose,
}: Props) {
  const [tab, setTab] = useState<Tab>("files");
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSel(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const rows = useMemo<Row[]>(() => {
    if (tab === "files") {
      return fuzzyRank(query, docs, (doc) => doc.title, 40).map(({ item, match }) => ({
        key: `file:${item.id}`,
        icon: "file" as const,
        label: item.title,
        meta: item.source ? `${item.source.length} ch` : undefined,
        match,
        onPick: () => onOpen(item.id, 0),
      }));
    }
    if (tab === "bookmarks") {
      const label = (b: Bookmark) => (b.kind === "search" ? `${b.kind}: ${b.label}` : b.label);
      return fuzzyRank(query, bookmarks, label, 40).map(({ item, match }) => ({
        key: `bm:${item.id}`,
        icon: (item.kind === "search"
          ? "search"
          : item.kind === "heading"
            ? "edit"
            : "file") as IconName,
        label: label(item),
        meta: item.kind === "doc" || item.kind === "heading" ? undefined : item.target,
        match,
        onPick: () => {
          if (item.kind === "search") return;
          onOpen(item.target, item.offset ?? 0);
        },
        removable: item.id,
      }));
    }
    return fuzzyRank(query, recents, (entry) => `${entry.title} ${entry.id}`, 40).map(
      ({ item, match }) => ({
        key: `recent:${item.id}`,
        icon: "right" as const,
        label: item.title,
        meta: item.id,
        match,
        onPick: () => onOpen(item.id, 0),
      }),
    );
  }, [tab, query, docs, bookmarks, recents, onOpen]);

  useEffect(() => setSel(0), [query, tab]);

  if (!open) return null;

  const pick = (row: Row | undefined) => {
    if (!row) return;
    row.onPick();
    onClose();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSel((s) => Math.min(s + 1, rows.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSel((s) => Math.max(s - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      pick(rows[sel]);
    } else if (event.key === "Tab") {
      event.preventDefault();
      setTab(
        (current) =>
          TABS[(TABS.indexOf(current) + (event.shiftKey ? -1 + TABS.length : 1)) % TABS.length],
      );
    }
  };

  return (
    <div className="palette-back on" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette quick-switch" onKeyDown={onKeyDown}>
        <div className="quick-tabs">
          {TABS.map((name) => (
            <button
              key={name}
              className={name === tab ? "on" : ""}
              onClick={() => setTab(name)}
              type="button"
            >
              {t(`quick.${name}`)}
            </button>
          ))}
        </div>
        <div className="palette-in">
          <Icon name="search" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("quick.placeholder")}
            aria-label={t("quick.search")}
          />
          <span className="kbd">esc</span>
        </div>
        <div className="palette-list">
          {rows.length === 0 && <div className="palette-group">{t("quick.noMatch")}</div>}
          {rows.map((row, i) => (
            <div
              key={row.key}
              className={`palette-item ${i === sel ? "sel" : ""}`}
              onMouseEnter={() => setSel(i)}
              onClick={() => pick(row)}
            >
              <Icon name={row.icon} />
              <span className="quick-label">
                {highlightRuns(row.label, row.match.positions).map((run, index) => (
                  <span key={index} className={run.hit ? "hit" : undefined}>
                    {run.text}
                  </span>
                ))}
              </span>
              {row.meta && <span className="right">{row.meta}</span>}
              {row.removable && (
                <button
                  type="button"
                  className="quick-remove"
                  title={t("quick.remove")}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveBookmark(row.removable!);
                  }}
                >
                  <Icon name="close" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
