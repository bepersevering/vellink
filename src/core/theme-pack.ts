/**
 * Theme packs: a manifest plus CSS custom properties, one set per light/dark mode.
 *
 * A pack is deliberately *data*, not code: it can only set the variables the stylesheet
 * already reads, plus an optional block of extra CSS. Three consequences shape this module:
 *
 * 1. The variable list is an allowlist. A pack cannot reach into `--doc-width` or invent
 *    `--anything` and hope it lands somewhere; unknown keys are dropped rather than
 *    rejected outright, so a pack written against a newer version still imports.
 * 2. Values are checked for the characters that would let a value escape its declaration
 *    (`;`, `}`, `{`, `!`) or start a network request (`url(`, `@import`). That is a much
 *    smaller problem than parsing CSS, and it covers the actual injection vector.
 * 3. Variables are per mode. A theme that only knows light colours would leave half the
 *    surface unreadable at sunset, so a mode it does not cover is left to the built-in
 *    stylesheet instead of being half-applied.
 */

import { sanitizeCss } from "./custom-css";

export type ResolvedTheme = "light" | "dark";

/** Variable sets per mode; an empty set means "this pack does not cover that mode". */
export interface ThemeVars {
  light: Record<string, string>;
  dark: Record<string, string>;
}

export interface ThemePack {
  /** Stable id: `builtin:<slug>` or `user:<slug>`. Re-importing a pack replaces it. */
  id: string;
  name: string;
  author: string;
  description: string;
  version: string;
  vars: ThemeVars;
  /** Optional extra CSS, sanitised on the way in. Applies in both modes. */
  css: string;
  builtin: boolean;
}

/**
 * Variables a pack may override.
 *
 * `--doc-text` / `--doc-pre-text` exist for this feature: the reading surface used to hardcode
 * its colour inside a `[data-t="dark"]` selector, which no variable override could ever reach.
 */
export const THEME_VARS: readonly string[] = [
  "--bg",
  "--bg-sub",
  "--bg-hover",
  "--bg-active",
  "--text",
  "--text-sub",
  "--text-hint",
  "--border",
  "--border-strong",
  "--accent",
  "--accent-soft",
  "--accent-text",
  "--green",
  "--amber",
  "--violet",
  "--red",
  "--shadow",
  "--font-ui",
  "--font-doc",
  "--font-mono",
  "--doc-text",
  "--doc-pre-text",
  // Design tokens: radius/shadow/blur give a theme real material character, not just colours.
  "--radius-sm",
  "--radius-md",
  "--radius-lg",
  "--shadow-sm",
  "--shadow-lg",
  "--surface-blur",
];

const VAR_SET = new Set(THEME_VARS);

/** Cap on a single value: the longest legitimate one is a font stack. */
const MAX_VALUE = 220;
/** Cap on the extra CSS block. */
const MAX_CSS = 40_000;
/** Cap on the whole file, counted before parsing. */
export const MAX_PACK_BYTES = 200_000;

/**
 * Reject anything that could break out of `prop: value;` or fetch a remote resource.
 *
 * The character class is a whitelist rather than a blacklist: colours, `rgb()`, `color-mix()`,
 * font stacks with quotes and commas, and `var(--x)` all fit inside it.
 */
export function isSafeThemeValue(value: string): boolean {
  if (!value || value.length > MAX_VALUE) return false;
  if (/[;{}!<>\\]/.test(value)) return false;
  if (/url\s*\(|expression\s*\(|@import/i.test(value)) return false;
  return /^[#a-zA-Z0-9(),.%\s"'/_+-]+$/.test(value);
}

/** Drop unknown keys and unsafe values; the rest survives untouched. */
export function normalizeVars(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!VAR_SET.has(key)) continue;
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (!isSafeThemeValue(trimmed)) continue;
    out[key] = trimmed;
  }
  return out;
}

function text(value: unknown, max: number, fallback = ""): string {
  return typeof value === "string" ? value.trim().slice(0, max) : fallback;
}

/**
 * Read the manifest's `vars` field.
 *
 * Two shapes are accepted, because both are natural to write by hand:
 * - flat `{"--bg": "#fff"}` — one set, put into `base` (default: both);
 * - nested `{"light": {...}, "dark": {...}}` — one set per mode.
 */
function readVars(raw: unknown, base: unknown): ThemeVars {
  const empty: ThemeVars = { light: {}, dark: {} };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
  const source = raw as Record<string, unknown>;
  const nested =
    ("light" in source || "dark" in source) &&
    Object.keys(source).every((key) => key === "light" || key === "dark");
  if (nested) {
    return { light: normalizeVars(source.light), dark: normalizeVars(source.dark) };
  }
  const flat = normalizeVars(source);
  if (!Object.keys(flat).length) return empty;
  // A flat set that only makes sense in one mode goes there; otherwise it serves both
  if (base === "light") return { light: flat, dark: {} };
  if (base === "dark") return { light: {}, dark: flat };
  return { light: flat, dark: flat };
}

function packFrom(source: Record<string, unknown>, id: string, builtin: boolean): ThemePack | null {
  const name = text(source.name, 80);
  if (!name) return null;
  const vars = readVars(source.vars, source.base);
  const css = sanitizeCss(text(source.css, MAX_CSS));
  // A pack with neither variables nor CSS would change nothing; that is a mistake, not a theme
  if (!Object.keys(vars.light).length && !Object.keys(vars.dark).length && !css) return null;
  return {
    id,
    name,
    author: text(source.author, 80),
    description: text(source.description, 300),
    version: text(source.version, 20, "1.0.0") || "1.0.0",
    vars,
    css,
    builtin,
  };
}

/**
 * Human name → stable id. Non-ASCII names (most Chinese ones) slug to nothing, so fall back to
 * a hash: re-importing the same file has to land on the same id, otherwise updates would pile
 * up as duplicates instead of replacing.
 */
export function packSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  if (slug) return slug;
  let hash = 5381;
  for (let i = 0; i < name.length; i += 1) hash = ((hash << 5) + hash + name.charCodeAt(i)) >>> 0;
  return `t${hash.toString(36)}`;
}

export type ThemeParseError = "size" | "json" | "shape" | "name" | "empty";

export type ThemeParseResult =
  { ok: true; pack: ThemePack } | { ok: false; error: ThemeParseError };

/**
 * Turn raw JSON (already a string) into a pack.
 *
 * Never throws: every failure becomes an error code the UI can show, because the input comes
 * from a file the user picked and is expected to be wrong sometimes.
 */
export function parseThemePack(input: string): ThemeParseResult {
  if (typeof input !== "string" || input.length > MAX_PACK_BYTES) {
    return { ok: false, error: "size" };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(input);
  } catch {
    return { ok: false, error: "json" };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "shape" };
  }
  const source = raw as Record<string, unknown>;
  if (!text(source.name, 80)) return { ok: false, error: "name" };
  const pack = packFrom(source, `user:${packSlug(text(source.name, 80))}`, false);
  if (!pack) return { ok: false, error: "empty" };
  return { ok: true, pack };
}

/** Rehydrate a stored pack; storage is as untrusted as a file on disk. */
export function normalizeThemePack(raw: unknown): ThemePack | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const name = text(source.name, 80);
  if (!name) return null;
  const id =
    typeof source.id === "string" && source.id.startsWith("user:")
      ? source.id
      : `user:${packSlug(name)}`;
  return packFrom(source, id, false);
}

/**
 * Build a pack from a plugin's `contributes.themes` declaration.
 *
 * The declaration is untrusted JSON from a manifest, so it goes through exactly the same
 * variable allowlist and CSS sanitiser as an imported file. Unlike `parseThemePack`, the id is
 * supplied by the plugin (namespaced by the manifest validator) so that disabling a plugin can
 * remove precisely its packs from the picker and any stored selection is restored on re-enable.
 */
export function themePackFromContribution(raw: unknown): ThemePack | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const id = text(source.id, 120);
  const name = text(source.name, 80);
  if (!id || !name) return null;
  const vars = readVars(source.vars, source.base);
  const css = sanitizeCss(text(source.css, MAX_CSS));
  if (!Object.keys(vars.light).length && !Object.keys(vars.dark).length && !css) return null;
  return {
    id,
    name,
    author: text(source.author, 80),
    description: text(source.description, 300),
    version: text(source.version, 20, "1.0.0") || "1.0.0",
    vars,
    css,
    builtin: false,
  };
}

/** Serialise for export: a version marker plus the fields the importer reads. */
export function serializeThemePack(pack: ThemePack): string {
  const light = Object.keys(pack.vars.light).length ? pack.vars.light : null;
  const dark = Object.keys(pack.vars.dark).length ? pack.vars.dark : null;
  const same = light && dark && JSON.stringify(light) === JSON.stringify(dark) ? light : null;
  return `${JSON.stringify(
    {
      vellinkTheme: 1,
      name: pack.name,
      author: pack.author,
      description: pack.description,
      version: pack.version,
      // Flat when one set serves both modes; nested otherwise
      vars: same ?? { light: light ?? {}, dark: dark ?? {} },
      css: pack.css || undefined,
    },
    null,
    2,
  )}\n`;
}

/** Does this pack have anything to say about the given mode? */
export function coversMode(pack: ThemePack, theme: ResolvedTheme): boolean {
  return Object.keys(pack.vars[theme]).length > 0;
}

/**
 * CSS to inject for the active pack.
 *
 * Scoped to `html[data-t="…"]` so the same pack can be re-picked for the other mode without
 * reloading, and so a light-mode variable can never leak into dark.
 *
 * It has to be `html`, not `body`: a rule on `body[data-t="light"]` has specificity (0,1,1) and
 * would beat a user's `body { --accent: … }` (0,0,1) no matter what order the two stylesheets
 * are in. Put the variables on the root element and they are merely *inherited* by body — so any
 * declaration targeting body or a descendant wins outright, which is what people expect from
 * "my custom CSS overrides the theme".
 */
export function themeCssFor(pack: ThemePack | null, theme: ResolvedTheme): string {
  if (!pack) return "";
  const blocks: string[] = [];
  const vars = pack.vars[theme];
  const declarations = Object.entries(vars)
    .map(([key, value]) => `${key}: ${value};`)
    .join(" ");
  if (declarations) blocks.push(`html[data-t="${theme}"] { ${declarations} }`);
  // Extra CSS is the author's own; they scope it with the same selector when it is mode-specific
  if (pack.css) blocks.push(pack.css);
  return blocks.join("\n");
}

/**
 * Theme first, user CSS second — the order decides who wins when both set `--accent`.
 *
 * Doing it here rather than in two style elements keeps the cascade obvious: one stylesheet,
 * one place to look when a variable has an unexpected value.
 */
export function composeStyles(themeCss: string, customCss: string): string {
  const parts = [themeCss.trim(), customCss.trim()].filter(Boolean);
  return parts.join("\n");
}

/* ------------------------------- Built-ins ------------------------------- */

/**
 * Built-ins are variable sets only — no extra CSS, no imports.
 *
 * Each covers both modes: a theme that turns into an unreadable page when the OS switches to
 * dark at sunset would be worse than no theme at all.
 */
const BUILTIN: readonly ThemePack[] = [
  {
    id: "builtin:ink",
    name: "墨 Ink",
    author: "Vellink",
    description: "暖白纸面、墨黑正文、朱砂强调色。",
    version: "1.0.0",
    builtin: true,
    css: "",
    vars: {
      light: {
        "--bg": "#fbf7ee",
        "--bg-sub": "#f4eee1",
        "--bg-hover": "#ece4d4",
        "--bg-active": "#e3d8c4",
        "--text": "#1f1e1b",
        "--text-sub": "#6b6457",
        "--text-hint": "#9c9486",
        "--border": "#e7e0d1",
        "--border-strong": "#d5cab5",
        "--accent": "#a8492f",
        "--accent-soft": "#f6e7e0",
        "--accent-text": "#8a3924",
        "--doc-text": "#262420",
        "--doc-pre-text": "#3d3931",
        "--shadow": "0 8px 32px rgba(60, 44, 30, 0.14), 0 2px 8px rgba(60, 44, 30, 0.06)",
      },
      dark: {
        "--bg": "#1a1917",
        "--bg-sub": "#211f1c",
        "--bg-hover": "#2b2825",
        "--bg-active": "#332f2a",
        "--text": "#e9e3d6",
        "--text-sub": "#a9a294",
        "--text-hint": "#7d776a",
        "--border": "#312e28",
        "--border-strong": "#433f37",
        "--accent": "#d97757",
        "--accent-soft": "#3a2a22",
        "--accent-text": "#eda184",
        "--doc-text": "#ded8ca",
        "--doc-pre-text": "#b9b2a4",
        "--shadow": "0 8px 32px rgba(0, 0, 0, 0.45), 0 2px 8px rgba(0, 0, 0, 0.3)",
      },
    },
  },
  {
    id: "builtin:moss",
    name: "森 Moss",
    author: "Vellink",
    description: "冷绿底色、低反光，适合长时间阅读。",
    version: "1.0.0",
    builtin: true,
    css: "",
    vars: {
      light: {
        "--bg": "#f6faf1",
        "--bg-sub": "#edf4e6",
        "--bg-hover": "#e4eede",
        "--bg-active": "#dbe8d2",
        "--text": "#1d231c",
        "--text-sub": "#5d6a58",
        "--text-hint": "#929c8d",
        "--border": "#e2e9dc",
        "--border-strong": "#cdd8c5",
        "--accent": "#4b7a4a",
        "--accent-soft": "#e3eedb",
        "--accent-text": "#3c663b",
        "--doc-text": "#242b22",
        "--doc-pre-text": "#394436",
      },
      dark: {
        "--bg": "#151a16",
        "--bg-sub": "#1b211c",
        "--bg-hover": "#242c25",
        "--bg-active": "#2c352d",
        "--text": "#e0e8dc",
        "--text-sub": "#a3ada0",
        "--text-hint": "#78836f",
        "--border": "#2a332b",
        "--border-strong": "#3a463a",
        "--accent": "#7fb877",
        "--accent-soft": "#24331f",
        "--accent-text": "#a5d49c",
        "--doc-text": "#d9e1d5",
        "--doc-pre-text": "#b4bfae",
      },
    },
  },
  {
    id: "builtin:night",
    name: "夜 Nightfall",
    author: "Vellink",
    description: "深靛蓝表面，配柔和的蓝紫强调色。",
    version: "1.0.0",
    builtin: true,
    css: "",
    vars: {
      light: {
        "--bg": "#f5f7fc",
        "--bg-sub": "#ebf0f9",
        "--bg-hover": "#e2e9f4",
        "--bg-active": "#d8e1f0",
        "--text": "#1c2030",
        "--text-sub": "#5a6178",
        "--text-hint": "#8f96a9",
        "--border": "#e2e6f0",
        "--border-strong": "#cdd4e4",
        "--accent": "#4053b8",
        "--accent-soft": "#e3e9fa",
        "--accent-text": "#33439a",
        "--doc-text": "#232838",
        "--doc-pre-text": "#3a4152",
      },
      dark: {
        "--bg": "#12131a",
        "--bg-sub": "#191b24",
        "--bg-hover": "#22252f",
        "--bg-active": "#2a2e3a",
        "--text": "#e2e5ef",
        "--text-sub": "#9aa1b5",
        "--text-hint": "#6f7688",
        "--border": "#262a36",
        "--border-strong": "#363b4a",
        "--accent": "#8f9ff0",
        "--accent-soft": "#232840",
        "--accent-text": "#b3bef7",
        "--doc-text": "#dcdfe9",
        "--doc-pre-text": "#b6bccb",
      },
    },
  },
  {
    id: "builtin:sand",
    name: "沙 Sand",
    author: "Vellink",
    description: "米黄纸感、对比柔和、琥珀强调色。",
    version: "1.0.0",
    builtin: true,
    css: "",
    vars: {
      light: {
        "--bg": "#f6f0e2",
        "--bg-sub": "#efe7d6",
        "--bg-hover": "#e7ddc8",
        "--bg-active": "#ded1b8",
        "--text": "#33302a",
        "--text-sub": "#6f685c",
        "--text-hint": "#9c9484",
        "--border": "#e6ddcd",
        "--border-strong": "#d5c9b4",
        "--accent": "#b07a33",
        "--accent-soft": "#f6ede0",
        "--accent-text": "#8f6124",
        "--doc-text": "#38342c",
        "--doc-pre-text": "#4a453b",
      },
      dark: {
        "--bg": "#1c1a17",
        "--bg-sub": "#24211d",
        "--bg-hover": "#2e2a25",
        "--bg-active": "#37322b",
        "--text": "#e8e2d6",
        "--text-sub": "#aba396",
        "--text-hint": "#7f7769",
        "--border": "#332f29",
        "--border-strong": "#46403a",
        "--accent": "#d9a761",
        "--accent-soft": "#382e21",
        "--accent-text": "#e6bb84",
        "--doc-text": "#ded7c9",
        "--doc-pre-text": "#bab2a2",
      },
    },
  },

  {
    id: "builtin:pearl",
    name: "珠 Pearl",
    author: "Vellink",
    description: "中性灰白、柔和分层与轻微通透感，接近系统原生界面。",
    version: "1.0.0",
    builtin: true,
    css: "",
    vars: {
      light: {
        "--bg": "#fdfdfd",
        "--bg-sub": "#f5f5f7",
        "--bg-hover": "#ececf0",
        "--bg-active": "#e2e2e8",
        "--text": "#1d1d1f",
        "--text-sub": "#6e6e73",
        "--text-hint": "#a1a1a6",
        "--border": "#e5e5ea",
        "--border-strong": "#d2d2d7",
        "--accent": "#3b6fd4",
        "--accent-soft": "#eaf1fd",
        "--accent-text": "#2d56a8",
        "--doc-text": "#232326",
        "--doc-pre-text": "#3a3a3f",
        "--shadow": "0 8px 30px rgba(0,0,0,0.10), 0 1px 4px rgba(0,0,0,0.05)",
        "--shadow-sm": "0 1px 2px rgba(0,0,0,0.06)",
        "--shadow-lg": "0 16px 48px rgba(0,0,0,0.16), 0 2px 8px rgba(0,0,0,0.06)",
        "--radius-sm": "6px",
        "--radius-md": "10px",
        "--radius-lg": "14px",
        "--surface-blur": "12px",
      },
      dark: {
        "--bg": "#171719",
        "--bg-sub": "#1e1e21",
        "--bg-hover": "#29292d",
        "--bg-active": "#343439",
        "--text": "#f5f5f7",
        "--text-sub": "#a1a1a6",
        "--text-hint": "#6e6e73",
        "--border": "#2c2c31",
        "--border-strong": "#3d3d43",
        "--accent": "#6ba3f5",
        "--accent-soft": "#1e2c42",
        "--accent-text": "#a5c8fb",
        "--doc-text": "#e8e8ed",
        "--doc-pre-text": "#c4c4cc",
        "--shadow": "0 8px 30px rgba(0,0,0,0.45), 0 1px 4px rgba(0,0,0,0.3)",
        "--shadow-sm": "0 1px 2px rgba(0,0,0,0.4)",
        "--shadow-lg": "0 16px 48px rgba(0,0,0,0.6), 0 2px 8px rgba(0,0,0,0.4)",
        "--radius-sm": "6px",
        "--radius-md": "10px",
        "--radius-lg": "14px",
        "--surface-blur": "12px",
      },
    },
  },
  {
    id: "builtin:studio",
    name: "砚 Studio",
    author: "Vellink",
    description: "低饱和冷灰工作台，弱化装饰、突出正文，适合长时间写作。",
    version: "1.0.0",
    builtin: true,
    css: "",
    vars: {
      light: {
        "--bg": "#f7f8fa",
        "--bg-sub": "#eef0f4",
        "--bg-hover": "#e4e7ed",
        "--bg-active": "#d9dde6",
        "--text": "#22262e",
        "--text-sub": "#677080",
        "--text-hint": "#9aa2b1",
        "--border": "#e3e6ec",
        "--border-strong": "#ced3dd",
        "--accent": "#b4712c",
        "--accent-soft": "#f7ecdc",
        "--accent-text": "#8e561b",
        "--doc-text": "#282d36",
        "--doc-pre-text": "#3f4652",
        "--shadow": "0 6px 24px rgba(40,50,70,0.10), 0 1px 3px rgba(40,50,70,0.05)",
        "--shadow-sm": "0 1px 2px rgba(40,50,70,0.08)",
        "--shadow-lg": "0 14px 40px rgba(40,50,70,0.18), 0 2px 8px rgba(40,50,70,0.07)",
        "--radius-sm": "4px",
        "--radius-md": "7px",
        "--radius-lg": "10px",
        "--surface-blur": "0px",
      },
      dark: {
        "--bg": "#181c22",
        "--bg-sub": "#1f242c",
        "--bg-hover": "#2a303a",
        "--bg-active": "#343b47",
        "--text": "#e4e8ef",
        "--text-sub": "#98a2b3",
        "--text-hint": "#6d7789",
        "--border": "#2c323d",
        "--border-strong": "#3d4552",
        "--accent": "#d39a5b",
        "--accent-soft": "#3a2d1d",
        "--accent-text": "#e8b782",
        "--doc-text": "#dce1ea",
        "--doc-pre-text": "#b6bfcd",
        "--shadow": "0 6px 24px rgba(0,0,0,0.45), 0 1px 3px rgba(0,0,0,0.3)",
        "--shadow-sm": "0 1px 2px rgba(0,0,0,0.4)",
        "--shadow-lg": "0 14px 40px rgba(0,0,0,0.6), 0 2px 8px rgba(0,0,0,0.4)",
        "--radius-sm": "4px",
        "--radius-md": "7px",
        "--radius-lg": "10px",
        "--surface-blur": "0px",
      },
    },
  },
];

/** Built-in packs, deep-copied so a caller cannot mutate the shared table. */
export function builtinThemePacks(): ThemePack[] {
  return BUILTIN.map((pack) => ({
    ...pack,
    vars: { light: { ...pack.vars.light }, dark: { ...pack.vars.dark } },
  }));
}

/** Look up any pack (built-in or user) by id. */
export function findThemePack(packs: readonly ThemePack[], id: string): ThemePack | null {
  return packs.find((pack) => pack.id === id) ?? null;
}
