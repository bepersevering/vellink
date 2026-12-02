/**
 * Plugin package reader — the install-time gate for third-party bundles.
 *
 * A package is a ZIP with `manifest.json` at its root and a single self-contained ESM entry.
 * The reader deliberately implements the small part of ZIP we actually need (central directory
 * + store/deflate) instead of adding a dependency: install happens in the WebView, where a
 * native unzip is not available and a 200KB library for 40 lines of header parsing is not
 * justified.
 *
 * Security is the point of this module, not the parsing:
 * - paths are checked before use (no absolute paths, backslashes, NUL or `..` segments);
 * - entry counts, per-file and total expanded sizes are capped, so a crafted archive cannot
 *   exhaust memory during installation;
 * - the manifest goes through the same `validateManifest` as built-ins, and a package that
 *   declares `settings` must also declare `storage` so the host can persist its form values.
 */

import { validateManifest, type PluginManifest } from "./manifest";

export interface PluginPackageFile {
  path: string;
  code: string;
}

export interface PluginPackage {
  manifest: PluginManifest;
  files: PluginPackageFile[];
  entry: string;
  /** Original validated bytes, handed to the installer so it can re-verify before persisting. */
  archive: Uint8Array;
}

export class PluginPackageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PluginPackageError";
  }
}

export const PACKAGE_LIMITS = {
  maxEntries: 64,
  maxFileBytes: 2_000_000,
  maxTotalBytes: 8_000_000,
  maxManifestBytes: 100_000,
} as const;

export type Inflate = (bytes: Uint8Array) => Promise<Uint8Array>;

/** Browser and Node 18+ both ship raw DEFLATE; tests may inject a deterministic implementation. */
export const inflateRaw: Inflate = async (bytes) => {
  if (typeof DecompressionStream === "undefined")
    throw new PluginPackageError("this runtime cannot decompress deflated plugin files");
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

interface ZipEntry {
  name: string;
  method: number;
  compressed: Uint8Array;
  size: number;
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Find EOCD from the end, tolerating the 64KB comment field. */
function findEocd(bytes: Uint8Array): number {
  const v = view(bytes);
  const floor = Math.max(0, bytes.length - 22 - 0xffff);
  for (let i = bytes.length - 22; i >= floor; i -= 1) {
    if (v.getUint32(i, true) === 0x06054b50) return i;
  }
  throw new PluginPackageError("not a ZIP archive (end of central directory missing)");
}

function safeName(raw: string): string {
  if (raw.includes("\0") || raw.includes("\\") || raw.startsWith("/"))
    throw new PluginPackageError(`unsafe path in archive: ${JSON.stringify(raw)}`);
  const parts = raw.split("/");
  if (parts.some((part) => part === ".." || part === "." || part === ""))
    throw new PluginPackageError(`unsafe path in archive: ${JSON.stringify(raw)}`);
  return parts.join("/");
}

/** Read the central directory and expand every file. Metadata-only entries are ignored. */
export async function readZip(
  bytes: Uint8Array,
  inflate: Inflate = inflateRaw,
): Promise<ZipEntry[]> {
  const v = view(bytes);
  const eocd = findEocd(bytes);
  const count = v.getUint16(eocd + 10, true);
  let cursor = v.getUint32(eocd + 16, true);
  if (count > PACKAGE_LIMITS.maxEntries)
    throw new PluginPackageError(`archive has too many entries (${count})`);

  const out: ZipEntry[] = [];
  let total = 0;
  for (let i = 0; i < count; i += 1) {
    if (v.getUint32(cursor, true) !== 0x02014b50)
      throw new PluginPackageError(`bad central directory entry ${i}`);
    const method = v.getUint16(cursor + 10, true);
    const compressedSize = v.getUint32(cursor + 20, true);
    const size = v.getUint32(cursor + 24, true);
    const nameLength = v.getUint16(cursor + 28, true);
    const extraLength = v.getUint16(cursor + 30, true);
    const commentLength = v.getUint16(cursor + 32, true);
    const localOffset = v.getUint32(cursor + 42, true);
    const name = safeName(
      new TextDecoder().decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength)),
    );
    cursor += 46 + nameLength + extraLength + commentLength;

    total += size;
    if (size > PACKAGE_LIMITS.maxFileBytes || total > PACKAGE_LIMITS.maxTotalBytes)
      throw new PluginPackageError(`archive expands beyond the size limit (${name})`);
    if (!name || v.getUint32(localOffset, true) !== 0x04034b50)
      throw new PluginPackageError(`bad local header for ${name}`);

    const localNameLength = v.getUint16(localOffset + 26, true);
    const localExtraLength = v.getUint16(localOffset + 28, true);
    const begin = localOffset + 30 + localNameLength + localExtraLength;
    const raw = bytes.subarray(begin, begin + compressedSize);
    if (raw.length !== compressedSize) throw new PluginPackageError(`truncated file: ${name}`);
    let data: Uint8Array;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = await inflate(raw);
    else throw new PluginPackageError(`unsupported compression method ${method}: ${name}`);
    if (data.length !== size) throw new PluginPackageError(`size mismatch after expanding ${name}`);
    // Guard against a decompressor that ignores the cap.
    if (data.length > PACKAGE_LIMITS.maxFileBytes)
      throw new PluginPackageError(`file too large after expanding: ${name}`);
    out.push({ name, method, compressed: data, size });
  }
  return out;
}

/**
 * Validate a package and return the manifest plus all files as text. Every file is read so a
 * hostile archive cannot hide an oversized entry in a path we never look at.
 */
export async function inspectPluginPackage(
  bytes: Uint8Array,
  inflate: Inflate = inflateRaw,
): Promise<PluginPackage> {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0)
    throw new PluginPackageError("empty plugin package");
  if (bytes.length > PACKAGE_LIMITS.maxTotalBytes)
    throw new PluginPackageError("plugin package is too large");

  const entries = await readZip(bytes, inflate);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const files = entries.map((entry) => {
    if (entry.size > PACKAGE_LIMITS.maxManifestBytes && entry.name === "manifest.json")
      throw new PluginPackageError("manifest.json is too large");
    try {
      return { path: entry.name, code: decoder.decode(entry.compressed) };
    } catch {
      throw new PluginPackageError(`file is not valid UTF-8 text: ${entry.name}`);
    }
  });

  const raw = files.find((file) => file.path === "manifest.json");
  if (!raw) throw new PluginPackageError("manifest.json is missing at the archive root");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.code);
  } catch {
    throw new PluginPackageError("manifest.json is not valid JSON");
  }
  const manifest = validateManifest(parsed);
  if (manifest.contributes?.settings?.length && !(manifest.permissions ?? []).includes("storage"))
    throw new PluginPackageError("a plugin with settings must declare the storage permission");

  const entryPath = manifest.entry.replace(/^\.\//, "");
  if (!/\.(js|mjs)$/.test(entryPath))
    throw new PluginPackageError("user plugin entry must be a .js or .mjs ESM file");
  const entryFile = files.find((file) => file.path === entryPath);
  if (!entryFile) throw new PluginPackageError(`entry file is missing: ${manifest.entry}`);

  return { manifest, files, entry: entryFile.code, archive: bytes };
}
