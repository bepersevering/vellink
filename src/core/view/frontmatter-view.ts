/**
 * Inline summary for the frontmatter atom.
 *
 * The PM node holds the raw YAML in `data-frontmatter` and renders a plain placeholder; this
 * fills it with `key: value` chips so the properties are visible while writing, and marks the
 * card as clickable (the editor delegates clicks to the properties dialog).
 *
 * The card is rebuilt only when its YAML changes, so typing elsewhere does not disturb it.
 */

import { parseFrontmatter, propertyDisplay, type PropertyEntry } from "../frontmatter";

export interface FrontmatterLabels {
  /** e.g. `属性 (3)` */
  title: (count: number) => string;
  /** Shown when the block exists but holds no properties. */
  empty: string;
  /** e.g. `点击编辑` */
  hint: string;
}

/** Chips for one property, truncated so a long value cannot blow up the card. */
function chipFor(entry: PropertyEntry): string {
  const text = propertyDisplay(entry);
  const trimmed = text.length > 60 ? `${text.slice(0, 59)}…` : text;
  return `${entry.key}: ${trimmed}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Fill every frontmatter card under `host`. Idempotent: unchanged cards are skipped. */
export function renderFrontmatter(host: HTMLElement, labels: FrontmatterLabels): void {
  for (const el of host.querySelectorAll<HTMLElement>("div[data-frontmatter]")) {
    const yaml = el.getAttribute("data-frontmatter") ?? "";
    if (el.dataset.fmRendered === yaml) continue;
    el.dataset.fmRendered = yaml;

    const { entries } = parseFrontmatter(yaml);
    const chips = entries.map(chipFor);
    const body = chips.length
      ? `<span class="fm-chips">${chips
          .map((chip) => `<span class="fm-chip">${escapeHtml(chip)}</span>`)
          .join("")}</span>`
      : `<span class="fm-empty">${escapeHtml(labels.empty)}</span>`;

    el.innerHTML =
      `<span class="fm-head"><span class="fm-title">${escapeHtml(labels.title(entries.length))}</span>` +
      `<span class="fm-hint">${escapeHtml(labels.hint)}</span></span>` +
      `<span class="fm-body">${body}</span>`;
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
    el.title = labels.hint;
  }
}
