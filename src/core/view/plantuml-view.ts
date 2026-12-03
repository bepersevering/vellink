/**
 * PlantUML encoding + rendering primitive (built-in block renderer).
 *
 * PlantUML itself needs a Java renderer that cannot be bundled into the webview, so diagrams are
 * fetched from a configurable server (default: the public one; self-hosted intranet servers work
 * too). Text is encoded as PlantUML expects: UTF-8 → raw deflate → PlantUML's base64 alphabet
 * (digits first). A synchronous `~h` hex fallback covers runtimes without CompressionStream.
 *
 * This module contains no DOM state machine: the generic extension-block layer owns the
 * pending/loading/ready/failed lifecycle and the source fallback.
 */

import { dataUriOf } from "../asset";

/** Default public server; users can point this at a self-hosted PlantUML instance. */
export const DEFAULT_PLANTUML_SERVER = "https://www.plantuml.com/plantuml";

/** PlantUML's base64 variant: digits first, then upper/lower case, `-` and `_`. */
const PLANTUML_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";

/**
 * Validate a user-configured server URL.
 *
 * Only http/https are accepted (no `javascript:` / `file:` / credentials in URL), search and
 * hash are dropped, trailing slashes normalized. Anything unusable falls back to the public
 * server rather than firing a request at an arbitrary scheme.
 */
export function normalizePlantUmlServer(raw: string | null | undefined): string {
  const fallback = DEFAULT_PLANTUML_SERVER;
  const value = (raw ?? "").trim();
  if (!value || value.length > 500) return fallback;
  try {
    const url = new URL(value);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) {
      return fallback;
    }
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/+$/, "");
  } catch {
    return fallback;
  }
}

/** Synchronous fallback: PlantUML's `~h` hexadecimal encoding (no compression). */
export function encodePlantUmlHex(source: string): string {
  const bytes = new TextEncoder().encode(source);
  let hex = "~h";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/** Encode raw bytes with PlantUML's base64 alphabet (always four chars per three bytes). */
function plantUmlBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i] ?? 0;
    const b2 = bytes[i + 1] ?? 0;
    const b3 = bytes[i + 2] ?? 0;
    out += PLANTUML_ALPHABET[b1 >> 2];
    out += PLANTUML_ALPHABET[((b1 & 0x3) << 4) | (b2 >> 4)];
    out += PLANTUML_ALPHABET[((b2 & 0xf) << 2) | (b3 >> 6)];
    out += PLANTUML_ALPHABET[b3 & 0x3f];
  }
  return out;
}

/**
 * UTF-8 → raw deflate → PlantUML base64.
 *
 * `CompressionStream("deflate")` emits a zlib wrapper (2-byte header + 4-byte Adler-32
 * checksum); PlantUML wants the raw DEFLATE stream in between, so both are stripped. Verified
 * against `zlib.deflateRawSync`: the sliced bytes are byte-identical.
 */
export async function encodePlantUml(source: string): Promise<string> {
  const bytes = new TextEncoder().encode(source);
  if (typeof CompressionStream === "undefined" || typeof Response === "undefined") {
    return encodePlantUmlHex(source);
  }
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
    const wrapped = new Uint8Array(await new Response(stream).arrayBuffer());
    if (wrapped.length < 6) return encodePlantUmlHex(source);
    return plantUmlBase64(wrapped.subarray(2, wrapped.length - 4));
  } catch {
    return encodePlantUmlHex(source);
  }
}

/** Build the diagram URL; the encoded payload only contains URL-safe characters. */
export function plantUmlImageUrl(
  server: string,
  encoded: string,
  format: "svg" | "png" = "svg",
): string {
  return `${normalizePlantUmlServer(server)}/${format}/${encoded}`;
}

/** Fetch a rendered diagram as a PNG data URI (PNG is more portable than SVG in exports). */
export async function plantUmlExportDataUri(server: string, code: string): Promise<string> {
  const encoded = await encodePlantUml(code);
  const response = await fetch(plantUmlImageUrl(server, encoded, "png"));
  if (!response.ok) throw new Error(`PlantUML server returned ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) throw new Error("empty diagram response");
  return dataUriOf(bytes, "image/png");
}

/**
 * Wait for the image to actually load so a failed fetch can be caught by the generic layer.
 *
 * The deadline lives here, at the primitive that knows it is waiting on the network, with a
 * generous budget: the public server routinely takes 1–2 s from mainland China and slow links
 * need more. A short generic deadline used to mark slow-but-healthy diagrams as failed. This
 * timeout is only the last resort for a hung connection that fires neither onload nor onerror.
 */
export const PLANTUML_IMAGE_TIMEOUT_MS = 15_000;

function preloadImage(host: HTMLElement, src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // globalThis.Image is the browser constructor; the document fallback also covers
    // embedded/test DOMs that expose Image only on their window.
    const ImageCtor = globalThis.Image ?? host.ownerDocument.defaultView?.Image;
    if (!ImageCtor) {
      reject(new Error("no Image constructor"));
      return;
    }
    const img = new ImageCtor();
    let settled = false;
    const done = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(
      () => done(new Error("diagram server timeout")),
      PLANTUML_IMAGE_TIMEOUT_MS,
    );
    img.onload = () => done();
    img.onerror = () => done(new Error("diagram server unavailable"));
    img.src = src;
  });
}

/** Fill one extension placeholder with the diagram image; throws on offline / load failure. */
export async function renderPlantUmlInto(
  host: HTMLElement,
  code: string,
  server: string,
): Promise<void> {
  // Don't wait on a socket timeout while the machine is offline
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new Error("offline");
  }
  const src = plantUmlImageUrl(server, await encodePlantUml(code));
  await preloadImage(host, src);
  const img = host.ownerDocument.createElement("img");
  img.src = src;
  img.alt = "PlantUML";
  host.replaceChildren(img);
}
