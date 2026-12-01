/**
 * Installed (user-imported) theme packs, persisted in localStorage.
 *
 * Kept out of `Settings` on purpose: settings are a small, frequently written object, while a
 * pack carries up to 40 KB of CSS. Mixing them would rewrite the whole theme payload on every
 * font-size tick.
 *
 * Storage is treated as hostile input — a pack may have been hand-edited, or written by an
 * older build — so every entry goes back through `normalizeThemePack` on load.
 */

import { builtinThemePacks, normalizeThemePack, type ThemePack } from "./theme-pack";

/** Enough for a hobbyist's collection; beyond this the settings grid stops being usable. */
const MAX_PACKS = 24;
const STORAGE_KEY = "vellink-themes:v1";

function safeStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadThemePacks(storage?: Storage | null): ThemePack[] {
  const store = safeStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const packs: ThemePack[] = [];
    const seen = new Set<string>();
    for (const item of parsed.slice(0, MAX_PACKS)) {
      const pack = normalizeThemePack(item);
      // Duplicate ids would make selection ambiguous; first one wins
      if (!pack || seen.has(pack.id)) continue;
      seen.add(pack.id);
      packs.push(pack);
    }
    return packs;
  } catch {
    /* Corrupt payload: behave as if nothing was installed */
    return [];
  }
}

export function saveThemePacks(packs: readonly ThemePack[], storage?: Storage | null): boolean {
  const store = safeStorage(storage);
  if (!store) return false;
  try {
    const payload = packs
      .filter((pack) => !pack.builtin)
      .slice(0, MAX_PACKS)
      .map((pack) => ({
        id: pack.id,
        name: pack.name,
        author: pack.author,
        description: pack.description,
        version: pack.version,
        vars: pack.vars,
        css: pack.css,
      }));
    store.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

/**
 * Add a pack, replacing any earlier import with the same id.
 *
 * Replacement (rather than appending) is what makes "import the new version" work: the id is
 * derived from the name, so re-importing never piles up duplicates.
 */
export function upsertThemePack(packs: readonly ThemePack[], pack: ThemePack): ThemePack[] {
  const rest = packs.filter((item) => item.id !== pack.id);
  return [pack, ...rest].slice(0, MAX_PACKS);
}

export function removeThemePack(packs: readonly ThemePack[], id: string): ThemePack[] {
  return packs.filter((pack) => pack.id !== id);
}

/** Built-ins first, then imports in install order (newest first, as stored). */
export function allThemePacks(user: readonly ThemePack[]): ThemePack[] {
  return [...builtinThemePacks(), ...user.filter((pack) => !pack.builtin)];
}

/**
 * The pack actually in effect.
 *
 * A stored id whose pack has since been deleted (or whose storage was cleared) falls back to
 * "no pack" instead of throwing away the user's choice of the built-in defaults.
 */
export function effectivePack(packs: readonly ThemePack[], id: string): ThemePack | null {
  if (!id) return null;
  return packs.find((pack) => pack.id === id) ?? null;
}
