/**
 * Per-document image policy from YAML frontmatter, merged over the global settings.
 *
 * Only a deliberately small YAML subset is read: a flat `imageHost:` map (or
 * dotted `imageHost.*` keys) plus `imageFolder`. This is a policy, not a general
 * YAML parser — unknown keys are ignored, and the user's frontmatter is never
 * rewritten here.
 *
 *   ---
 *   imageHost:
 *     enabled: true
 *     kind: local
 *     endpoint: http://127.0.0.1:36677/upload
 *     autoUpload: false
 *   imageFolder: assets
 *   ---
 */

import { normalizeAssetFolder } from "./asset";
import { findFrontmatter } from "./ext-syntax";
import { normalizeImageHost, type ImageHostSettings } from "./image-host";

export interface ImageDocConfig {
  host?: Partial<ImageHostSettings>;
  folder?: string;
}

const HOST_KEYS = new Set([
  "enabled",
  "autoUpload",
  "kind",
  "endpoint",
  "bucket",
  "urlTemplate",
  "headersJson",
]);

function scalar(text: string): string {
  const value = text.trim();
  if (
    value.length >= 2 &&
    ((value[0] === '"' && value.at(-1) === '"') || (value[0] === "'" && value.at(-1) === "'"))
  ) {
    return value.slice(1, -1);
  }
  return value.split(/\s+#/)[0].trim();
}

/** Read image policy keys from frontmatter. Safe to call on any source. */
export function parseImageDocConfig(source: string): ImageDocConfig {
  const block = findFrontmatter(source);
  if (!block) return {};

  const host: Partial<ImageHostSettings> = {};
  let folder: string | undefined;
  let inHost = false;

  for (const rawLine of block.yaml.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const indented = /^\s+/.test(line);
    const keyLine = /^([A-Za-z0-9_.-]+)\s*:(?:\s+(.*))?$/.exec(line.trim());
    if (!keyLine) continue;
    const key = keyLine[1];
    const value = keyLine[2] ?? "";

    if (!indented) {
      inHost = key === "imageHost";
      if (inHost) continue;
      if (key === "imageFolder") {
        folder = scalar(value);
        continue;
      }
      if (key === "imageUpload") {
        const bool = scalar(value);
        if (bool === "true" || bool === "false") host.enabled = bool === "true";
        continue;
      }
      const dotted = /^imageHost\.([A-Za-z0-9_]+)$/.exec(key);
      if (dotted && HOST_KEYS.has(dotted[1])) {
        setHostKey(host, dotted[1], scalar(value));
      }
      continue;
    }

    if (inHost && HOST_KEYS.has(key)) setHostKey(host, key, scalar(value));
  }

  return {
    ...(Object.keys(host).length ? { host } : {}),
    ...(folder ? { folder } : {}),
  };
}

function setHostKey(host: Partial<ImageHostSettings>, key: string, value: string): void {
  if (key === "enabled" || key === "autoUpload") {
    if (value === "true" || value === "false") {
      host[key] = value === "true";
    }
    return;
  }
  if (key === "kind") {
    if (value === "s3" || value === "post" || value === "local") host.kind = value;
    return;
  }
  if (key === "endpoint" || key === "bucket" || key === "urlTemplate" || key === "headersJson") {
    // A bare number is not a usable text setting; ignore it instead of storing "42".
    if (!/^\d+$/.test(value)) host[key] = value;
  }
}

/** Merge policy: the document wins over global settings, invalid values fall back to defaults. */
export function resolveImageSettings(
  global: ImageHostSettings,
  doc: ImageDocConfig,
): ImageHostSettings {
  return normalizeImageHost({ ...global, ...(doc.host ?? {}) });
}

export function resolveImageFolder(globalFolder: string, doc: ImageDocConfig): string {
  return normalizeAssetFolder(doc.folder ?? globalFolder);
}

/** Auto upload happens only when the host is on and the global rule allows it. */
export function shouldAutoUpload(settings: ImageHostSettings): boolean {
  return settings.enabled && settings.autoUpload && Boolean(settings.endpoint.trim());
}
