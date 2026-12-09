/**
 * User preferences: font size, line width, theme, autosave interval.
 *
 * Only four fields, but each has a boundary that "must not break the UI":
 * - Font size 13–22px: smaller is unreadable, larger fits too few characters per line;
 * - Line width 560–960px: below 560 a Chinese line holds only about ten characters, above 960 you're back to full-screen long lines;
 * - Autosave 300–3000ms: below 300 means writing to disk on every keystroke.
 *
 * So values in storage are never trusted: `normalizeSettings` clamps out-of-range, wrong-typed, and even
 * hand-corrupted values back into the valid range, so what you read is always a usable Settings.
 */

import { DEFAULT_FONT_FAMILY, fontStack, normalizeFontFamily, type FontFamilyId } from "./fonts";
import { normalizeAssetFolder } from "./asset";
import { DEFAULT_IMAGE_HOST, normalizeImageHost, type ImageHostSettings } from "./image-host";
import { createStore } from "./persist";
import { DEFAULT_PREFERENCES, normalizePreferences, type Preferences } from "./preferences";
import {
  DEFAULT_IMAGE_EXPORT_FORMAT,
  DEFAULT_IMAGE_QUALITY,
  normalizeImageFormat,
  normalizeImageQuality,
  type ImageExportFormat,
} from "./image-format";
import {
  DEFAULT_EXPORT_PAGE,
  normalizeExportPage,
  type ExportPageOptions,
} from "./export/page-options";

export type ThemeMode = "light" | "dark" | "system";

export interface Settings {
  /** Body font size, in px. */
  fontSize: number;
  /** Body font family preset; resolves to an OS-native stack (see core/fonts). */
  fontFamily: FontFamilyId;
  /** Body column width, in px. */
  lineWidth: number;
  /** Theme: fixed light / fixed dark / follow system. */
  theme: ThemeMode;
  /** Autosave debounce interval, in ms. */
  autosaveMs: number;
  /** Typewriter mode: keep the current line vertically centered in the window. */
  typewriter: boolean;
  /** Focus paragraph: current paragraph stays clear, the rest fade out. */
  focusLines: boolean;
  /** Split the writing surface into two panes of the same document. */
  splitView: boolean;
  /** Active theme pack id (empty = built-in stylesheet). Packs themselves live in theme storage. */
  themePack: string;
  /** User-defined CSS (external links stripped), injected into the editor. Overrides the theme. */
  customCss: string;
  /** Max edge length for pasted images; 0 means no compression. */
  maxImageEdge: number;
  /** Automatic heading numbers (render layer only, not written into Markdown). */
  headingNumbers: boolean;
  /** Auto-number block formulas (1), (2) …; render layer only, source untouched. */
  mathNumbering: boolean;
  /** Auto-wrap multi-line block formulas with `aligned`; render layer only, source untouched. */
  mathDisplaylines: boolean;
  /** Inject KaTeX macros for the physics package (\dv, \dd, \grad …). */
  mathPhysics: boolean;
  /** With physics on, redefine \div as the divergence operator. */
  mathPhysicsDiv: boolean;
  /** Root directory for relative image paths when exporting HTML; empty means no rewriting. */
  imageBase: string;
  /** Folder below the workspace root where pasted/localised images are written. */
  imageFolder: string;
  /** Optional image host (C8). Disabled by default; secrets live in CredentialStore, not here. */
  imageHost: ImageHostSettings;
  /** Daily writing goal in characters; 0 disables the feature and the status bar widget. */
  dailyGoal: number;
  /** PlantUML server base URL; empty means the public server (see plantuml-view). */
  plantUmlServer: string;
  /** Smart punctuation while typing: -- → —, ... → …, straight quotes → curly. */
  smartPunctuation: boolean;
  /** Browser spellcheck in the WYSIWYG view (the source view stays clean on purpose). */
  spellcheck: boolean;
  /** Paper size, margins, header/footer and dark printing. */
  exportPage: ExportPageOptions;
  /** Image export: CSS page width (600–2400), pixel ratio (1–3), format and JPEG quality. */
  imageExportWidth: number;
  imageExportScale: number;
  imageExportFormat: ImageExportFormat;
  imageExportQuality: number;
  /** Power-user preferences: startup behaviour and custom key bindings. */
  preferences: Preferences;
}

export const LIMITS = {
  fontSize: { min: 13, max: 22, step: 1, default: 16 },
  lineWidth: { min: 560, max: 960, step: 20, default: 720 },
  autosaveMs: { min: 300, max: 3000, step: 100, default: 700 },
  dailyGoal: { min: 0, max: 100_000, step: 100, default: 0 },
} as const;

export const DEFAULT_SETTINGS: Settings = {
  fontSize: LIMITS.fontSize.default,
  fontFamily: DEFAULT_FONT_FAMILY,
  lineWidth: LIMITS.lineWidth.default,
  // Follow the system by default: a writing app shouldn't show a glaring white board on a dark desktop
  theme: "system",
  themePack: "",
  autosaveMs: LIMITS.autosaveMs.default,
  typewriter: false,
  focusLines: false,
  splitView: false,
  customCss: "",
  // Default compression to 2048: clear enough for text screenshots, yet shrinks 4K images to a fraction of their size
  maxImageEdge: 2048,
  headingNumbers: false,
  mathNumbering: false,
  mathDisplaylines: false,
  mathPhysics: false,
  mathPhysicsDiv: false,
  imageBase: "",
  imageFolder: ".vellink-assets",
  imageHost: { ...DEFAULT_IMAGE_HOST },
  dailyGoal: LIMITS.dailyGoal.default,
  plantUmlServer: "",
  smartPunctuation: false,
  spellcheck: true,
  exportPage: { ...DEFAULT_EXPORT_PAGE },
  imageExportWidth: 1200,
  imageExportScale: 2,
  imageExportFormat: DEFAULT_IMAGE_EXPORT_FORMAT,
  imageExportQuality: DEFAULT_IMAGE_QUALITY,
  preferences: { ...DEFAULT_PREFERENCES, keybindings: {} },
};

const STORAGE_KEY = "vellink-settings:v1";
/** Before the settings panel existed, the theme was stored separately; migration respects the user's original choice. */
const LEGACY_THEME_KEY = "vellink-theme";

/** One typed store per call, so tests can inject their own backend without global state. */
function settingsStore(storage?: Storage | null) {
  return createStore<Settings>({
    key: STORAGE_KEY,
    backend: storage,
    fallback: { ...DEFAULT_SETTINGS },
    normalize: normalizeSettings,
    // Users who explicitly picked a theme before the settings panel existed keep that choice.
    legacy: {
      key: LEGACY_THEME_KEY,
      parse: (raw) =>
        raw === "light" || raw === "dark" ? { ...DEFAULT_SETTINGS, theme: raw } : undefined,
    },
  });
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** Any input → valid settings. All entry points (load, import, tests) go through here. */
export function normalizeSettings(raw: unknown): Settings {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const theme = input.theme;
  return {
    fontSize: clampNumber(
      input.fontSize,
      LIMITS.fontSize.min,
      LIMITS.fontSize.max,
      DEFAULT_SETTINGS.fontSize,
    ),
    fontFamily: normalizeFontFamily(input.fontFamily),
    lineWidth: clampNumber(
      input.lineWidth,
      LIMITS.lineWidth.min,
      LIMITS.lineWidth.max,
      DEFAULT_SETTINGS.lineWidth,
    ),
    theme:
      theme === "light" || theme === "dark" || theme === "system" ? theme : DEFAULT_SETTINGS.theme,
    autosaveMs: clampNumber(
      input.autosaveMs,
      LIMITS.autosaveMs.min,
      LIMITS.autosaveMs.max,
      DEFAULT_SETTINGS.autosaveMs,
    ),
    typewriter: input.typewriter === true,
    focusLines: input.focusLines === true,
    splitView: input.splitView === true,
    themePack: typeof input.themePack === "string" ? input.themePack.slice(0, 80) : "",
    customCss: typeof input.customCss === "string" ? input.customCss.slice(0, 20000) : "",
    maxImageEdge: clampNumber(input.maxImageEdge, 0, 4096, DEFAULT_SETTINGS.maxImageEdge),
    headingNumbers: input.headingNumbers === true,
    mathNumbering: input.mathNumbering === true,
    mathDisplaylines: input.mathDisplaylines === true,
    mathPhysics: input.mathPhysics === true,
    mathPhysicsDiv: input.mathPhysicsDiv === true,
    imageBase: typeof input.imageBase === "string" ? input.imageBase.slice(0, 200) : "",
    imageFolder: normalizeAssetFolder(input.imageFolder),
    imageHost: normalizeImageHost(input.imageHost),
    dailyGoal: clampNumber(
      input.dailyGoal,
      LIMITS.dailyGoal.min,
      LIMITS.dailyGoal.max,
      DEFAULT_SETTINGS.dailyGoal,
    ),
    plantUmlServer:
      typeof input.plantUmlServer === "string" ? input.plantUmlServer.slice(0, 500) : "",
    smartPunctuation: Boolean(input.smartPunctuation),
    spellcheck:
      input.spellcheck === undefined ? DEFAULT_SETTINGS.spellcheck : Boolean(input.spellcheck),
    exportPage: normalizeExportPage(input.exportPage),
    imageExportWidth: clampNumber(
      input.imageExportWidth,
      600,
      2400,
      DEFAULT_SETTINGS.imageExportWidth,
    ),
    imageExportScale: clampNumber(input.imageExportScale, 1, 3, DEFAULT_SETTINGS.imageExportScale),
    imageExportFormat: normalizeImageFormat(input.imageExportFormat),
    imageExportQuality: normalizeImageQuality(input.imageExportQuality),
    preferences: normalizePreferences(input.preferences),
  };
}

/**
 * Load settings.
 *
 * For long-time users who never saved settings, migrate an explicitly chosen light/dark theme from
 * `vellink-theme` into the same explicit choice — don't change their UI just because "the default is follow system".
 */
export function loadSettings(storage?: Storage | null): Settings {
  return settingsStore(storage).get();
}

export function saveSettings(settings: Settings, storage?: Storage | null): void {
  // Validate before writing, not just on read: a bad value must never reach storage.
  settingsStore(storage).set(normalizeSettings(settings));
}

/**
 * Apply settings as CSS variables.
 *
 * Use variables rather than inline styles: `--doc-font` / `--doc-width` are referenced in multiple places
 * in the stylesheet (body, headings, source view, export preview), so writing once takes effect globally
 * without touching each node.
 */
export function applySettings(
  settings: Settings,
  root: HTMLElement | null = typeof document === "undefined" ? null : document.documentElement,
): void {
  if (!root) return;
  root.style.setProperty("--doc-font", `${settings.fontSize}px`);
  root.style.setProperty("--font-doc", fontStack(settings.fontFamily));
  root.style.setProperty("--doc-width", `${settings.lineWidth}px`);
}

/** Theme mode + system preference → the one actually in effect. */
export function resolveTheme(mode: ThemeMode, systemDark: boolean): "light" | "dark" {
  if (mode === "system") return systemDark ? "dark" : "light";
  return mode;
}

/**
 * Whether it equals defaults (used by the 'Reset to defaults' button to decide whether to disable).
 *
 * `customCss` and `themePack` count: choosing a theme is a visible change, and leaving the button
 * disabled would strand anyone who picked one and wants the plain look back.
 */
export function isDefaultSettings(settings: Settings): boolean {
  return (
    settings.fontSize === DEFAULT_SETTINGS.fontSize &&
    settings.fontFamily === DEFAULT_SETTINGS.fontFamily &&
    settings.lineWidth === DEFAULT_SETTINGS.lineWidth &&
    settings.theme === DEFAULT_SETTINGS.theme &&
    settings.autosaveMs === DEFAULT_SETTINGS.autosaveMs &&
    settings.themePack === DEFAULT_SETTINGS.themePack &&
    settings.customCss === DEFAULT_SETTINGS.customCss
  );
}

/** Milliseconds → seconds for display, one decimal place (300ms → "0.3"). */
export function secondsOf(ms: number): string {
  return (ms / 1000).toFixed(1);
}
