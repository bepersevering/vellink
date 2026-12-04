/**
 * Locate an image in Markdown source and obtain its bytes.
 *
 * The editor's ProseMirror position is mapped back to source by the view bridge;
 * everything here then works on the source text only. Remote downloads, asset
 * reads and file reads are injected so the pure parts stay testable in Node.
 */

import {
  MAX_IMAGE_BYTES,
  assetNameOf,
  imageExtension,
  isImageType,
  mimeFromAssetPath,
} from "./asset";
import { parseImageSize } from "./asset";

export interface ImageSourceRef {
  from: number;
  to: number;
  alt: string;
  /** Raw target including `=WxH` / `#align` / title suffix. */
  target: string;
  path: string;
  suffix: string;
}

const IMAGE_REF =
  /!\[([^\]]*)\]\(([^)\s]+)((?:\s+=\d{1,5}x\d{1,5})?(?:\s+#(?:left|center|right))?(?:\s+"[^"]*")?)\)/g;

/** Find the image reference containing `caret` (or the first one when caret is -1). */
export function findImageAt(source: string, caret: number): ImageSourceRef | null {
  IMAGE_REF.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IMAGE_REF.exec(source)) !== null) {
    if (caret >= 0 && (caret < match.index || caret > match.index + match[0].length)) continue;
    return {
      from: match.index,
      to: match.index + match[0].length,
      alt: match[1],
      target: match[2] + match[3],
      path: match[2],
      suffix: match[3],
    };
  }
  return null;
}

/** Find an image by its rendered `src`, keeping the first matching reference. */
export function findImageByPath(source: string, path: string): ImageSourceRef | null {
  IMAGE_REF.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IMAGE_REF.exec(source)) !== null) {
    if (parseImageSize(match[2]).url === path) {
      return {
        from: match.index,
        to: match.index + match[0].length,
        alt: match[1],
        target: match[2] + match[3],
        path: match[2],
        suffix: match[3],
      };
    }
  }
  return null;
}

/** Markdown for one image with a new target, keeping suffix and alt text. */
export function imageSnippet(ref: ImageSourceRef, target: string): string {
  return `![${ref.alt}](${target}${ref.suffix})`;
}

/** Replace only the target of one image, keeping alt text, size, alignment and title. */
export function replaceImageTarget(source: string, ref: ImageSourceRef, target: string): string {
  return source.slice(0, ref.from) + imageSnippet(ref, target) + source.slice(ref.to);
}

/** Decode a `data:image/...;base64,...` URI. Returns null for anything else. */
export function decodeDataUri(uri: string): { bytes: Uint8Array; mime: string } | null {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(uri.trim());
  if (!match || !isImageType(match[1])) return null;
  try {
    const binary = atob(match[2].replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return { bytes, mime: match[1].toLowerCase() };
  } catch {
    return null;
  }
}

export interface ImageBytesDeps {
  fetchImpl?: typeof fetch;
  /** Read a file from the configured asset folder by filename. */
  readAsset?(name: string): Promise<Uint8Array | null>;
  /** Read an absolute local path (desktop only). */
  readFile?(path: string): Promise<Uint8Array | null>;
}

export interface ImageBytes {
  bytes: Uint8Array;
  mime: string;
  name: string;
  /** True when the image already lives in the workspace asset folder. */
  local: boolean;
}

function mimeFromPath(path: string): string | null {
  return mimeFromAssetPath(path) ?? imageExtensionOf(path);
}

function imageExtensionOf(path: string): string | null {
  const ext = path.split("?")[0].split(".").pop()?.toLowerCase() ?? "";
  const mime = `image/${ext === "jpg" ? "jpeg" : ext}`;
  return imageExtension(mime) ? mime : null;
}

function fileNameOf(path: string): string {
  const clean = path.split(/[?#]/)[0];
  return clean.split("/").filter(Boolean).pop() ?? "image";
}

/**
 * Resolve an image reference to byte content. Returns null when the source is
 * unsupported, the download fails, or the content is not a whitelisted bitmap.
 */
export async function imageBytesFromRef(
  ref: ImageSourceRef,
  deps: ImageBytesDeps = {},
  assetFolder = ".vellink-assets",
): Promise<ImageBytes | null> {
  const { path } = ref;
  const parsed = parseImageSize(path).url;
  const data = decodeDataUri(parsed);
  if (data) {
    if (data.bytes.length > MAX_IMAGE_BYTES) return null;
    return {
      bytes: data.bytes,
      mime: data.mime,
      name: fileNameOf(ref.alt || `image.${data.mime.split("/")[1]}`),
      local: false,
    };
  }

  const assetName = assetNameOf(parsed, assetFolder);
  if (assetName && deps.readAsset) {
    const bytes = await deps.readAsset(assetName);
    if (!bytes || bytes.length > MAX_IMAGE_BYTES) return null;
    const mime = mimeFromPath(parsed);
    if (!mime) return null;
    return { bytes, mime, name: assetName, local: true };
  }

  if (/^https?:\/\//i.test(parsed) && deps.fetchImpl) {
    try {
      const response = await deps.fetchImpl(parsed);
      if (!response.ok) return null;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return null;
      const header = response.headers.get("content-type")?.split(";")[0].trim() ?? "";
      const mime = isImageType(header) ? header.toLowerCase() : mimeFromPath(parsed);
      if (!mime) return null;
      return { bytes, mime, name: fileNameOf(parsed), local: false };
    } catch {
      return null;
    }
  }

  if (parsed.startsWith("/") && deps.readFile) {
    const bytes = await deps.readFile(parsed);
    if (!bytes || bytes.length > MAX_IMAGE_BYTES) return null;
    const mime = mimeFromPath(parsed);
    if (!mime) return null;
    return { bytes, mime, name: fileNameOf(parsed), local: false };
  }

  return null;
}
