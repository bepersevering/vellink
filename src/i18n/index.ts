/**
 * Minimal zero-dependency i18n.
 * Locale packs are flat key-value dictionaries; values may contain {name}
 * placeholders resolved by t(). The active locale is persisted via the storage port
 * and defaults to the browser language. React components subscribe via
 * useLocale() and re-render on switch.
 */
import { useSyncExternalStore } from "react";
import { en } from "./en";
import { zhCN } from "./zh-CN";
import { ja } from "./ja";
import { ko } from "./ko";
import { fr } from "./fr";
import { es } from "./es";
import { de } from "./de";
import { it } from "./it";
import { th } from "./th";
import { vi } from "./vi";
import { id } from "./id";
import { ms } from "./ms";
import { fil } from "./fil";

export type Locale =
  "en" | "zh-CN" | "ja" | "ko" | "fr" | "es" | "de" | "it" | "th" | "vi" | "id" | "ms" | "fil";

const PACKS: Record<Locale, Record<string, string>> = {
  en,
  "zh-CN": zhCN,
  ja,
  ko,
  fr,
  es,
  de,
  it,
  th,
  vi,
  id,
  ms,
  fil,
};

/** Native names — shown in the language picker so users find their own language. */
const LOCALES: ReadonlyArray<{ id: Locale; label: string }> = [
  { id: "en", label: "English" },
  { id: "zh-CN", label: "简体中文" },
  { id: "ja", label: "日本語" },
  { id: "ko", label: "한국어" },
  { id: "fr", label: "Français" },
  { id: "es", label: "Español" },
  { id: "de", label: "Deutsch" },
  { id: "it", label: "Italiano" },
  { id: "th", label: "ไทย" },
  { id: "vi", label: "Tiếng Việt" },
  { id: "id", label: "Bahasa Indonesia" },
  { id: "ms", label: "Bahasa Melayu" },
  { id: "fil", label: "Filipino" },
];

/**
 * Translations stay a leaf: instead of importing the persistence port (which would make every
 * locale pack depend on the app's storage layer), the composition root injects a two-method
 * seam. Tests and non-browser hosts simply do not inject it and get browser/default detection.
 */
export interface LocalePersistence {
  get(): string | null;
  set(value: string): void;
}

let persistence: LocalePersistence | null = null;

/** Install locale persistence, then re-read the saved choice (modules initialise before this). */
export function setLocalePersistence(next: LocalePersistence): void {
  persistence = next;
  current = detectLocale();
}

const storage = {
  get: () => persistence?.get() ?? null,
  set: (value: string) => persistence?.set(value),
};

function isLocale(value: string | null): value is Locale {
  return value !== null && Object.prototype.hasOwnProperty.call(PACKS, value);
}

/**
 * Map a browser language tag (e.g. "zh-TW", "pt-BR", "en-US") to a pack.
 * Match on the primary subtag so regional variants still land somewhere useful;
 * zh-TW maps to Simplified Chinese as the only Chinese pack available.
 */
function matchBrowserLocale(tag: string | undefined): Locale | null {
  if (!tag) return null;
  const primary = tag.toLowerCase().split("-")[0];
  switch (primary) {
    case "en":
      return "en";
    case "zh":
      return "zh-CN";
    case "ja":
      return "ja";
    case "ko":
      return "ko";
    case "fr":
      return "fr";
    case "es":
      return "es";
    case "de":
      return "de";
    case "it":
      return "it";
    case "th":
      return "th";
    case "vi":
      return "vi";
    case "id":
      return "id";
    case "ms":
      return "ms";
    case "fil":
    case "tl":
      return "fil";
    default:
      return null;
  }
}

function detectLocale(): Locale {
  const saved = storage.get();
  if (isLocale(saved)) return saved;
  return (
    matchBrowserLocale(typeof navigator !== "undefined" ? navigator.language : undefined) ?? "en"
  );
}

let current: Locale = typeof navigator !== "undefined" ? detectLocale() : "en";

const listeners = new Set<() => void>();

export function getLocale(): Locale {
  return current;
}

export function setLocale(locale: Locale): void {
  if (locale === current) return;
  current = locale;
  storage.set(locale);
  for (const notify of listeners) notify();
}

/** Cycle to the next locale. Kept for keyboard shortcuts; the UI uses a picker. */
export function toggleLocale(): void {
  const index = LOCALES.findIndex((entry) => entry.id === current);
  setLocale(LOCALES[(index + 1) % LOCALES.length].id);
}

export type Translate = (key: string, params?: Record<string, string | number>) => string;

export function t(key: string, params?: Record<string, string | number>): string {
  let text = PACKS[current][key] ?? PACKS.en[key] ?? key;
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }
  // t() is called for plugin-provided labels too; a real i18n key resolves to
  // text, an arbitrary label passes through untouched.
  return text;
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

/** React binding: re-renders the component when the locale changes. */
export function useLocale(): { locale: Locale; t: Translate } {
  useSyncExternalStore(subscribe, getLocale);
  return { locale: current, t };
}

export function listLocales(): ReadonlyArray<{ id: Locale; label: string }> {
  return LOCALES;
}
