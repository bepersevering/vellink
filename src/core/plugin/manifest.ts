/**
 * Plugin manifest — the sole declarative contract between a plugin and the host.
 *
 * Design principles:
 * 1. Validation happens at install time; a bad manifest must never crash the host (errors include the field path).
 * 2. Command/view/theme ids must start with the plugin id namespace, so plugins can't collide with each other.
 * 3. Permissions are an explicit allowlist and the runtime actually gates APIs — not a paper declaration.
 */

import { themePackFromContribution, type ThemePack } from "../theme-pack";

export const PLUGIN_PERMISSIONS = [
  "storage",
  "documents:read",
  "documents:write",
  "network",
  "credentials",
  "ai",
  "shell",
] as const;

export type PluginPermission = (typeof PLUGIN_PERMISSIONS)[number];

export type ActivationEvent =
  "onStartup" | `onCommand:${string}` | `onView:${string}` | `onLanguage:${string}`;

export interface ManifestCommand {
  command: string;
  title: string;
  keybinding?: string;
}

export interface ManifestView {
  id: string;
  title: string;
  location: "leftDrawer" | "rightDrawer" | "editor";
  icon?: string;
}

/** A host-rendered settings field. The plugin never draws HTML: it declares data, we render it. */
export interface ManifestSetting {
  key: string;
  title: string;
  type: "boolean" | "string" | "number" | "select";
  default?: boolean | string | number;
  options?: Array<{ value: string; label: string }>;
  hint?: string;
}

/** A theme pack is validated and normalised once, at install time; the runtime stores the result. */
export interface ManifestTheme {
  id: string;
  pack: ThemePack;
}

export interface ManifestContributes {
  commands?: ManifestCommand[];
  menus?: Array<{ location: "commandPalette" | "editorContext"; commands: string[] }>;
  views?: ManifestView[];
  settings?: ManifestSetting[];
  blockRenderers?: Array<{ type: string; label?: string }>;
  /**
   * Declares which file extensions a plugin's language id applies to. This is metadata only:
   * the editor does not load grammars from it, so it does not enable syntax highlighting by
   * itself. A plugin needing real highlighting must contribute a block renderer or use the
   * source view's built-in Markdown grammar.
   */
  syntax?: Array<{ id: string; extensions?: string[] }>;
  providers?: Array<{ kind: "storage" | "vfs" | "ai" | "vector"; id: string }>;
  themes?: ManifestTheme[];
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  license?: string;
  /** ESM entry point, relative to the plugin directory; absolute paths, traversal and remote URLs are forbidden. */
  entry: string;
  /** Compatible app version range, e.g. "^0.1.0". */
  engines?: { vellink?: string };
  activationEvents?: ActivationEvent[];
  permissions?: PluginPermission[];
  contributes?: ManifestContributes;
  /** Publisher signature, verified before any package code is imported. */
  signature?: { signer: string; value: string };
}

export class PluginManifestError extends Error {
  constructor(
    public readonly field: string,
    message: string,
  ) {
    super(`${field}: ${message}`);
    this.name = "PluginManifestError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  required = true,
): string | undefined {
  const value = obj[key];
  if (value === undefined) {
    if (required) throw new PluginManifestError(path, "missing required field");
    return undefined;
  }
  if (typeof value !== "string" || value.trim().length === 0)
    throw new PluginManifestError(path, "must be a non-empty string");
  return value.trim();
}

function readOptionalStringArray(
  obj: Record<string, unknown>,
  key: string,
  path: string,
): string[] | undefined {
  const value = obj[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string"))
    throw new PluginManifestError(path, "must be an array of strings");
  return value as string[];
}

/** Lightweight semver parsing: x.y.z[-prerelease], enough for engines declarations. */
function parseVersion(input: string): [number, number, number, string | undefined] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(input);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4]];
}

type Version = NonNullable<ReturnType<typeof parseVersion>>;

function compare(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) {
    const av = a[i] as number;
    const bv = b[i] as number;
    if (av !== bv) return av < bv ? -1 : 1;
  }
  if (!a[3] && !b[3]) return 0;
  if (!a[3]) return 1; // stable > prerelease
  if (!b[3]) return -1;
  return a[3] < b[3] ? -1 : a[3] > b[3] ? 1 : 0;
}

function matchesComparator(version: Version, part: string): boolean {
  if (part === "*" || part === "x") return true;
  const operators = [">=", "<=", ">", "<", "^", "~"] as const;
  const op = operators.find((candidate) => part.startsWith(candidate));
  const raw = op ? part.slice(op.length) : part;
  const base = parseVersion(raw);
  if (!base)
    throw new PluginManifestError("engines.vellink", `unrecognized version range: ${part}`);

  switch (op) {
    case ">=":
      return compare(version, base) >= 0;
    case "<=":
      return compare(version, base) <= 0;
    case ">":
      return compare(version, base) > 0;
    case "<":
      return compare(version, base) < 0;
    case "^": {
      // 0.x locks the minor version; >=1 locks the major version
      const upper: Version =
        base[0] === 0
          ? base[1] === 0
            ? [0, 0, base[2] + 1, undefined]
            : [0, base[1] + 1, 0, undefined]
          : [base[0] + 1, 0, 0, undefined];
      return compare(version, base) >= 0 && compare(version, upper) < 0;
    }
    case "~": {
      const upper: Version = [base[0], base[1] + 1, 0, undefined];
      return compare(version, base) >= 0 && compare(version, upper) < 0;
    }
    default:
      return compare(version, base) === 0;
  }
}

/** Check whether an app version satisfies engines.vellink; space-separated comparators mean AND. */
export function satisfiesVersion(version: string, range: string): boolean {
  const parsed = parseVersion(version);
  if (!parsed) return false;
  const parts = range.trim().split(/\s+/).filter(Boolean);
  return parts.length > 0 && parts.every((part) => matchesComparator(parsed, part));
}

function validateActivationEvents(manifest: Record<string, unknown>): ActivationEvent[] {
  const raw = manifest.activationEvents;
  if (raw === undefined) return [];
  const values = readOptionalStringArray(manifest, "activationEvents", "activationEvents") ?? [];
  return values.map((value, index) => {
    const path = `activationEvents[${index}]`;
    if (
      value === "onStartup" ||
      /^onCommand:[a-z][a-z0-9.-]*$/.test(value) ||
      /^onView:[a-z][a-z0-9.-]*$/.test(value) ||
      /^onLanguage:[a-z][a-z0-9-]*$/.test(value)
    ) {
      return value as ActivationEvent;
    }
    throw new PluginManifestError(path, `unrecognized activation event: ${value}`);
  });
}

/** Validate unknown input and return a normalized manifest; any problem is thrown as a PluginManifestError. */
export function validateManifest(input: unknown): PluginManifest {
  if (!isRecord(input)) throw new PluginManifestError("manifest", "must be an object");

  const id = readString(input, "id", "id")!;
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(id))
    throw new PluginManifestError(
      "id",
      "may only use lowercase letters, digits, and hyphens; length 2-64",
    );

  const name = readString(input, "name", "name")!;
  const version = readString(input, "version", "version")!;
  if (!parseVersion(version))
    throw new PluginManifestError("version", "must be an x.y.z semantic version");

  const entry = readString(input, "entry", "entry")!;
  if (entry.startsWith("/") || entry.includes("..") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(entry))
    throw new PluginManifestError(
      "entry",
      "must be a relative path inside the plugin directory; .. and remote URLs are not allowed",
    );

  const description = readString(input, "description", "description", false);
  const author = readString(input, "author", "author", false);
  const license = readString(input, "license", "license", false);

  let engines: PluginManifest["engines"];
  if (input.engines !== undefined) {
    if (!isRecord(input.engines)) throw new PluginManifestError("engines", "must be an object");
    const range = readString(input.engines, "vellink", "engines.vellink", false);
    if (range !== undefined) {
      // Parse once immediately so a bad range fails at install time
      satisfiesVersion("0.0.0", range);
      engines = { vellink: range };
    }
  }

  const activationEvents = validateActivationEvents(input);

  let permissions: PluginPermission[] | undefined;
  if (input.permissions !== undefined) {
    const values = readOptionalStringArray(input, "permissions", "permissions") ?? [];
    permissions = values.map((value, index) => {
      if (!(PLUGIN_PERMISSIONS as readonly string[]).includes(value))
        throw new PluginManifestError(`permissions[${index}]`, `unknown permission: ${value}`);
      return value as PluginPermission;
    });
  }

  const contributes = validateContributes(input.contributes, id);

  let signature: PluginManifest["signature"];
  if (input.signature !== undefined) {
    if (!isRecord(input.signature)) throw new PluginManifestError("signature", "must be an object");
    const signer = readString(input.signature, "signer", "signature.signer")!;
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(signer))
      throw new PluginManifestError("signature.signer", "invalid signer id");
    const value = readString(input.signature, "value", "signature.value")!;
    if (!/^[A-Za-z0-9_-]{43,86}$/.test(value))
      throw new PluginManifestError("signature.value", "must be a base64url Ed25519 signature");
    signature = { signer, value };
  }

  return {
    id,
    name,
    version,
    entry,
    ...(description ? { description } : {}),
    ...(author ? { author } : {}),
    ...(license ? { license } : {}),
    ...(engines ? { engines } : {}),
    ...(activationEvents.length ? { activationEvents } : {}),
    ...(permissions ? { permissions } : {}),
    ...(contributes ? { contributes } : {}),
    ...(signature ? { signature } : {}),
  };
}

function validateContributes(raw: unknown, pluginId: string): ManifestContributes | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) throw new PluginManifestError("contributes", "must be an object");

  const ns = (value: string | undefined, path: string): string => {
    const v = readString({ value }, "value", path)!;
    if (!v.startsWith(`${pluginId}.`) || v.length <= pluginId.length + 1)
      throw new PluginManifestError(path, `must start with ${pluginId}. (plugin namespace)`);
    return v;
  };

  const result: ManifestContributes = {};

  if (raw.commands !== undefined) {
    if (!Array.isArray(raw.commands))
      throw new PluginManifestError("contributes.commands", "must be an array");
    result.commands = raw.commands.map((entry, index) => {
      const path = `contributes.commands[${index}]`;
      if (!isRecord(entry)) throw new PluginManifestError(path, "must be an object");
      const command = ns(entry.command as string | undefined, `${path}.command`);
      const title = readString(entry, "title", `${path}.title`)!;
      const keybinding = readString(entry, "keybinding", `${path}.keybinding`, false);
      return { command, title, ...(keybinding ? { keybinding } : {}) };
    });
  }

  if (raw.menus !== undefined) {
    if (!Array.isArray(raw.menus))
      throw new PluginManifestError("contributes.menus", "must be an array");
    result.menus = raw.menus.map((entry, index) => {
      const path = `contributes.menus[${index}]`;
      if (!isRecord(entry)) throw new PluginManifestError(path, "must be an object");
      const location = entry.location;
      if (location !== "commandPalette" && location !== "editorContext")
        throw new PluginManifestError(
          `${path}.location`,
          "must be commandPalette or editorContext",
        );
      const commands = readOptionalStringArray(entry, "commands", `${path}.commands`) ?? [];
      commands.forEach((command, i) => ns(command, `${path}.commands[${i}]`));
      return { location, commands };
    });
  }

  if (raw.views !== undefined) {
    if (!Array.isArray(raw.views))
      throw new PluginManifestError("contributes.views", "must be an array");
    result.views = raw.views.map((entry, index) => {
      const path = `contributes.views[${index}]`;
      if (!isRecord(entry)) throw new PluginManifestError(path, "must be an object");
      const id = ns(entry.id as string | undefined, `${path}.id`);
      const title = readString(entry, "title", `${path}.title`)!;
      const location = entry.location;
      if (location !== "leftDrawer" && location !== "rightDrawer" && location !== "editor")
        throw new PluginManifestError(
          `${path}.location`,
          "must be leftDrawer / rightDrawer / editor",
        );
      const icon = readString(entry, "icon", `${path}.icon`, false);
      return { id, title, location, ...(icon ? { icon } : {}) };
    });
  }

  if (raw.settings !== undefined) {
    if (!Array.isArray(raw.settings))
      throw new PluginManifestError("contributes.settings", "must be an array");
    result.settings = raw.settings.map((entry, index) => {
      const path = `contributes.settings[${index}]`;
      if (!isRecord(entry)) throw new PluginManifestError(path, "must be an object");
      const key = ns(entry.key as string | undefined, `${path}.key`);
      const title = readString(entry, "title", `${path}.title`)!;
      const type = entry.type;
      if (type !== "boolean" && type !== "string" && type !== "number" && type !== "select")
        throw new PluginManifestError(`${path}.type`, "must be boolean / string / number / select");
      const hint = readString(entry, "hint", `${path}.hint`, false);
      const options: Array<{ value: string; label: string }> = [];
      if (type === "select") {
        if (!Array.isArray(entry.options) || entry.options.length === 0)
          throw new PluginManifestError(`${path}.options`, "select needs at least one option");
        entry.options.forEach((option, optionIndex) => {
          const optionPath = `${path}.options[${optionIndex}]`;
          if (!isRecord(option)) throw new PluginManifestError(optionPath, "must be an object");
          options.push({
            value: readString(option, "value", `${optionPath}.value`)!,
            label: readString(option, "label", `${optionPath}.label`)!,
          });
        });
      }
      let defaultValue: boolean | string | number | undefined;
      if (entry.default !== undefined) {
        const value = entry.default;
        const ok =
          type === "boolean"
            ? typeof value === "boolean"
            : type === "number"
              ? typeof value === "number" && Number.isFinite(value)
              : typeof value === "string";
        if (!ok) throw new PluginManifestError(`${path}.default`, `must match type ${type}`);
        defaultValue = value as boolean | string | number;
        if (type === "select" && !options.some((option) => option.value === defaultValue))
          throw new PluginManifestError(`${path}.default`, "must be one of the options");
      }
      return {
        key,
        title,
        type,
        ...(defaultValue !== undefined ? { default: defaultValue } : {}),
        ...(options.length ? { options } : {}),
        ...(hint ? { hint } : {}),
      };
    });
  }

  if (raw.blockRenderers !== undefined) {
    if (!Array.isArray(raw.blockRenderers))
      throw new PluginManifestError("contributes.blockRenderers", "must be an array");
    result.blockRenderers = raw.blockRenderers.map((entry, index) => {
      const path = `contributes.blockRenderers[${index}]`;
      if (!isRecord(entry)) throw new PluginManifestError(path, "must be an object");
      const type = readString(entry, "type", `${path}.type`)!;
      const label = readString(entry, "label", `${path}.label`, false);
      return { type, ...(label ? { label } : {}) };
    });
  }

  if (raw.syntax !== undefined) {
    if (!Array.isArray(raw.syntax))
      throw new PluginManifestError("contributes.syntax", "must be an array");
    result.syntax = raw.syntax.map((entry, index) => {
      const path = `contributes.syntax[${index}]`;
      if (!isRecord(entry)) throw new PluginManifestError(path, "must be an object");
      const id = ns(entry.id as string | undefined, `${path}.id`);
      const extensions = readOptionalStringArray(entry, "extensions", `${path}.extensions`);
      return { id, ...(extensions ? { extensions } : {}) };
    });
  }

  if (raw.providers !== undefined) {
    if (!Array.isArray(raw.providers))
      throw new PluginManifestError("contributes.providers", "must be an array");
    result.providers = raw.providers.map((entry, index) => {
      const path = `contributes.providers[${index}]`;
      if (!isRecord(entry)) throw new PluginManifestError(path, "must be an object");
      const kind = entry.kind;
      if (kind !== "storage" && kind !== "vfs" && kind !== "ai" && kind !== "vector")
        throw new PluginManifestError(`${path}.kind`, "unknown provider type");
      const id = ns(entry.id as string | undefined, `${path}.id`);
      return { kind, id };
    });
  }

  if (raw.themes !== undefined) {
    if (!Array.isArray(raw.themes))
      throw new PluginManifestError("contributes.themes", "must be an array");
    result.themes = raw.themes.map((entry, index) => {
      const path = `contributes.themes[${index}]`;
      if (!isRecord(entry)) throw new PluginManifestError(path, "must be an object");
      const id = ns(entry.id as string | undefined, `${path}.id`);
      if (entry.vars !== undefined && !isRecord(entry.vars))
        throw new PluginManifestError(`${path}.vars`, "must be an object");
      if (entry.css !== undefined && typeof entry.css !== "string")
        throw new PluginManifestError(`${path}.css`, "must be a string");
      const pack = themePackFromContribution(entry);
      if (!pack || pack.id !== id)
        throw new PluginManifestError(
          path,
          "needs a name and at least one safe theme variable or css declaration",
        );
      return { id, pack };
    });
  }

  return Object.keys(result).length ? result : undefined;
}
