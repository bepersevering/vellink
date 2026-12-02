/**
 * Custom prompt templates (G15).
 *
 * Prompts are data, not code: a user-editable system/user message pair with `{{name}}` slots.
 * The host validates and renders them before they ever reach a model, so a stored template
 * cannot silently change behaviour with a bad placeholder or an unbounded string.
 */

import { resolveBackend, type StorageBackend } from "../persist";

export interface PromptTemplate {
  id: string;
  title: string;
  system: string;
  user: string;
  builtin?: boolean;
}

export interface PromptSlot {
  name: string;
  /** Value is inserted verbatim after trimming; callers own escaping for their format. */
  value: string;
}

const KEY = "vellink:ai-prompts:v1";
const MAX_PROMPTS = 40;
const MAX_TEXT = 8_000;

/** Built-ins mirror the editor actions and the document assistant; ids are stable. */
export const BUILTIN_PROMPTS: readonly PromptTemplate[] = [
  {
    id: "builtin.ask",
    title: "Document Q&A",
    system: "Answer only from the provided excerpts. Cite their headings. Say when unsure.",
    user: "Excerpts:\n{{context}}\n\nQuestion: {{question}}",
    builtin: true,
  },
  {
    id: "builtin.summary",
    title: "Summarise",
    system: "Summarise the text faithfully. Keep the original language and Markdown structure.",
    user: "{{text}}",
    builtin: true,
  },
  {
    id: "builtin.continue",
    title: "Continue writing",
    system:
      "Continue the text naturally in the same voice and format. Output only the continuation.",
    user: "{{text}}",
    builtin: true,
  },
  {
    id: "builtin.polish",
    title: "Polish",
    system: "Fix grammar and flow while preserving meaning and Markdown structure.",
    user: "{{text}}",
    builtin: true,
  },
  {
    id: "builtin.translate",
    title: "Translate",
    system: "Chinese → English, everything else → Chinese. Preserve Markdown structure.",
    user: "{{text}}",
    builtin: true,
  },
];

export function normalizePrompts(raw: unknown): PromptTemplate[] {
  if (!Array.isArray(raw)) return [];
  const out: PromptTemplate[] = [];
  for (const item of raw.slice(0, MAX_PROMPTS)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== "string" || !rec.id || rec.id.startsWith("builtin.")) continue;
    const title = typeof rec.title === "string" ? rec.title.trim().slice(0, 80) : "";
    const system = typeof rec.system === "string" ? rec.system.slice(0, MAX_TEXT) : "";
    const user = typeof rec.user === "string" ? rec.user.slice(0, MAX_TEXT) : "";
    if (!title || !system || !user) continue;
    if (out.some((entry) => entry.id === rec.id)) continue;
    out.push({ id: rec.id, title, system, user });
  }
  return out;
}

export function allPrompts(custom: readonly PromptTemplate[]): PromptTemplate[] {
  return [...BUILTIN_PROMPTS, ...normalizePrompts(custom)];
}

export function loadPrompts(backend?: StorageBackend | null): PromptTemplate[] {
  try {
    return normalizePrompts(JSON.parse(resolveBackend(backend).get(KEY) ?? "[]"));
  } catch {
    return [];
  }
}

export function savePrompts(list: PromptTemplate[], backend?: StorageBackend | null): boolean {
  try {
    resolveBackend(backend).set(KEY, JSON.stringify(normalizePrompts(list)));
    return true;
  } catch {
    return false;
  }
}

export function upsertPrompt(
  list: PromptTemplate[],
  prompt: PromptTemplate,
  now = Date.now(),
): PromptTemplate[] {
  if (prompt.id.startsWith("builtin.") || !prompt.title.trim() || !prompt.system || !prompt.user)
    return list;
  const entry: PromptTemplate = {
    id: prompt.id || `custom-${now.toString(36)}`,
    title: prompt.title.trim().slice(0, 80),
    system: prompt.system.slice(0, MAX_TEXT),
    user: prompt.user.slice(0, MAX_TEXT),
  };
  return [...list.filter((item) => item.id !== entry.id), entry].slice(-MAX_PROMPTS);
}

/** Render `{{slot}}` in both fields; unknown slots stay verbatim so a renamed variable is visible. */
export function renderPrompt(
  template: PromptTemplate,
  slots: readonly PromptSlot[],
): { system: string; user: string } {
  const table = new Map(slots.map((slot) => [slot.name, slot.value]));
  const expand = (text: string) =>
    text.replace(/\{\{([a-zA-Z][\w]*)\}\}/g, (whole, name: string) => table.get(name) ?? whole);
  return { system: expand(template.system), user: expand(template.user) };
}
