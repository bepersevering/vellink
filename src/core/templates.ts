/**
 * Document templates for "new document".
 *
 * Built-in templates are fully translated UI strings (bodies included — they become document
 * content), assembled here via `t()`. Custom templates are user-saved snippets persisted in
 * localStorage; the App owns persistence, this module defines the shapes and normalization.
 */

import { t } from "../i18n";

export interface DocTemplate {
  /** Stable id: builtin:<name> for the shipped set, custom-<id> for user-saved ones. */
  id: string;
  /** Display name (already translated). */
  name: string;
  /** Full initial document source, `# Title` included. */
  source: string;
  /** True for user-saved templates (they can be deleted). */
  custom?: boolean;
}

/** Built-in set, newest-friendly order. Blank is handled by the plain "new document" path. */
export function builtinTemplates(): DocTemplate[] {
  return [
    { id: "builtin:meeting", name: t("tpl.meeting"), source: t("tpl.meetingBody") },
    { id: "builtin:weekly", name: t("tpl.weekly"), source: t("tpl.weeklyBody") },
    { id: "builtin:reading", name: t("tpl.reading"), source: t("tpl.readingBody") },
    { id: "builtin:blog", name: t("tpl.blog"), source: t("tpl.blogBody") },
    { id: "builtin:journal", name: t("tpl.journal"), source: t("tpl.journalBody") },
  ];
}

const CUSTOM_KEY = "vellink:custom-templates:v1";
export const MAX_CUSTOM_TEMPLATES = 50;
const MAX_TEMPLATE_SOURCE = 50_000;

export interface CustomTemplate {
  id: string;
  name: string;
  source: string;
  createdAt: number;
}

/** Any stored shape → valid list. Names/sources are truncated; garbage is dropped. */
export function normalizeCustomTemplates(raw: unknown): CustomTemplate[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomTemplate[] = [];
  for (const item of raw.slice(0, MAX_CUSTOM_TEMPLATES)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim().slice(0, 80) : "";
    const source = typeof rec.source === "string" ? rec.source.slice(0, MAX_TEMPLATE_SOURCE) : "";
    if (!name || !source) continue;
    out.push({
      id:
        typeof rec.id === "string" && rec.id.startsWith("custom-")
          ? rec.id
          : `custom-${Date.now().toString(36)}-${out.length}`,
      name,
      source,
      createdAt:
        typeof rec.createdAt === "number" && Number.isFinite(rec.createdAt)
          ? rec.createdAt
          : Date.now(),
    });
  }
  return out;
}

export function loadCustomTemplates(storage?: Storage | null): CustomTemplate[] {
  const store = storage ?? safeLocal();
  if (!store) return [];
  try {
    return normalizeCustomTemplates(JSON.parse(store.getItem(CUSTOM_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

export function saveCustomTemplates(list: CustomTemplate[], storage?: Storage | null): void {
  const store = storage ?? safeLocal();
  if (!store) return;
  try {
    store.setItem(CUSTOM_KEY, JSON.stringify(normalizeCustomTemplates(list)));
  } catch {
    /* in-memory only is fine */
  }
}

/** Save the current document as a reusable template. Returns the updated list. */
export function addCustomTemplate(
  list: CustomTemplate[],
  name: string,
  source: string,
  now = Date.now(),
): CustomTemplate[] {
  const trimmed = name.trim().slice(0, 80) || t("doc.untitled");
  const entry: CustomTemplate = {
    id: `custom-${now.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    name: trimmed,
    source: source.slice(0, MAX_TEMPLATE_SOURCE),
    createdAt: now,
  };
  return [...list, entry].slice(-MAX_CUSTOM_TEMPLATES);
}

function safeLocal(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
