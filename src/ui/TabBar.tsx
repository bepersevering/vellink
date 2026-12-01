/**
 * Document tab bar (G10).
 *
 * Presentation only: ordering, pinning and "who becomes active after a close" all live in
 * core/tabs.ts. This component owns just the drag gesture and the hover affordances.
 *
 * Drag uses native HTML5 DnD because it already handles the pointer capture, the ghost
 * image and the cursor feedback; the drop side only needs the tab's midpoint to decide
 * whether the pointer means "before" or "after".
 */
import { useState } from "react";
import { t } from "../i18n";
import { Icon } from "./Icon";

export interface TabItem {
  id: string;
  title: string;
  dirty: boolean;
  pinned: boolean;
}

interface Props {
  tabs: readonly TabItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onTogglePin: (id: string) => void;
  onMove: (from: number, to: number) => void;
}

interface DropTarget {
  index: number;
  after: boolean;
}

export function TabBar({ tabs, activeId, onSelect, onClose, onTogglePin, onMove }: Props) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [drop, setDrop] = useState<DropTarget | null>(null);

  if (tabs.length === 0) return null;

  const finishDrop = () => {
    if (dragIndex !== null && drop) {
      // "Insert after index 2" means slot 3; when dragging leftwards the removed item
      // shifts everything down by one, hence the adjustment.
      const slot = drop.after ? drop.index + 1 : drop.index;
      const to = slot > dragIndex ? slot - 1 : slot;
      if (to !== dragIndex) onMove(dragIndex, to);
    }
    setDragIndex(null);
    setDrop(null);
  };

  return (
    <div className="doc-tabbar" role="tablist" aria-label={t("tabs.bar")}>
      {tabs.map((tab, index) => {
        const active = tab.id === activeId;
        const marker =
          drop && drop.index === index && dragIndex !== null && dragIndex !== index
            ? drop.after
              ? "drop-after"
              : "drop-before"
            : "";
        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={active}
            className={`doc-tab ${active ? "on" : ""} ${tab.pinned ? "pinned" : ""} ${marker} ${
              dragIndex === index ? "dragging" : ""
            }`}
            draggable
            onDragStart={(event) => {
              setDragIndex(index);
              event.dataTransfer.effectAllowed = "move";
              // WebKit refuses to start a drag without payload
              event.dataTransfer.setData("text/plain", tab.id);
            }}
            onDragOver={(event) => {
              if (dragIndex === null) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              const rect = event.currentTarget.getBoundingClientRect();
              const after = event.clientX > rect.left + rect.width / 2;
              if (drop?.index !== index || drop?.after !== after) setDrop({ index, after });
            }}
            onDragLeave={() => undefined}
            onDrop={(event) => {
              event.preventDefault();
              finishDrop();
            }}
            onDragEnd={() => {
              setDragIndex(null);
              setDrop(null);
            }}
            title={tab.title}
          >
            <button
              type="button"
              className="doc-tab-main"
              onClick={() => onSelect(tab.id)}
              onAuxClick={(event) => {
                // Middle click closes, like every other tabbed app
                if (event.button === 1 && !tab.pinned) {
                  event.preventDefault();
                  onClose(tab.id);
                }
              }}
            >
              {tab.dirty && <span className="doc-tab-dot" aria-hidden="true" />}
              <span className="doc-tab-title">{tab.title}</span>
            </button>
            <button
              type="button"
              className={`doc-tab-act ${tab.pinned ? "on" : ""}`}
              onClick={() => onTogglePin(tab.id)}
              title={tab.pinned ? t("tabs.unpin") : t("tabs.pin")}
              aria-label={tab.pinned ? t("tabs.unpin") : t("tabs.pin")}
            >
              <Icon name="pin" />
            </button>
            {!tab.pinned && (
              <button
                type="button"
                className="doc-tab-act doc-tab-close"
                onClick={() => onClose(tab.id)}
                title={t("tabs.close")}
                aria-label={t("tabs.close")}
              >
                <Icon name="close" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
