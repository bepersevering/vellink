/**
 * Font stacks shared by the editor UI, the document surface and every export.
 *
 * All stacks prefer fonts shipped with the operating system: no web font is downloaded and the
 * document looks native on each platform. `document` font is deliberately a sans-serif UI stack —
 * the old serif default resolved to SimSun (宋体) on Windows, which is a bitmap-era screen font.
 *
 * Ids are persisted in Settings, so never rename an existing one: `normalizeFontFamily` maps
 * unknown values back to `system` rather than dropping the user's whole settings object.
 */

export type FontFamilyId = "system" | "serif" | "mono" | "rounded";

export interface FontPreset {
  id: FontFamilyId;
  /** i18n key used by the settings dialog. */
  label: string;
  /** i18n key for the one-line sample shown under the picker. */
  hint: string;
  stack: string;
}

const SYSTEM =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", system-ui, sans-serif';
const SERIF =
  'ui-serif, Georgia, "Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", "Times New Roman", serif';
const MONO =
  'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", "Courier New", monospace';
const ROUNDED =
  '"SF Pro Rounded", "Segoe UI Variable", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif';

export const FONT_PRESETS: readonly FontPreset[] = [
  {
    id: "system",
    label: "settings.font.system",
    hint: "settings.font.systemHint",
    stack: SYSTEM,
  },
  {
    id: "serif",
    label: "settings.font.serif",
    hint: "settings.font.serifHint",
    stack: SERIF,
  },
  {
    id: "mono",
    label: "settings.font.mono",
    hint: "settings.font.monoHint",
    stack: MONO,
  },
  {
    id: "rounded",
    label: "settings.font.rounded",
    hint: "settings.font.roundedHint",
    stack: ROUNDED,
  },
];

export const DEFAULT_FONT_FAMILY: FontFamilyId = "system";

/** Any stored value → a preset id. Unknown / corrupted values fall back to the system stack. */
export function normalizeFontFamily(raw: unknown): FontFamilyId {
  return FONT_PRESETS.some((preset) => preset.id === raw)
    ? (raw as FontFamilyId)
    : DEFAULT_FONT_FAMILY;
}

/** Resolve the CSS stack for a preset id (also used by exports, which have no DOM). */
export function fontStack(id: FontFamilyId): string {
  return (FONT_PRESETS.find((preset) => preset.id === normalizeFontFamily(id)) ?? FONT_PRESETS[0])
    .stack;
}

/** Monospace stack: independent of the body font so code stays aligned in every theme. */
export const MONO_STACK = MONO;
