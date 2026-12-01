/**
 * PlantUML rendering in the WYSIWYG view.
 *
 * PlantUML itself needs a Java renderer that cannot be bundled into the webview, so diagrams are
 * fetched from a configurable PlantUML server (default: the public one; self-hosted intranet
 * servers work too). The text is encoded exactly as the PlantUML server expects: UTF-8 → raw
 * deflate → PlantUML's base64 alphabet (digits first). A synchronous `~h` hex fallback keeps
 * diagrams working on runtimes without CompressionStream.
 *
 * Same atom contract as Mermaid: PM never manages the DOM inside the placeholder, so filling it
 * with an `<img>` doesn't count as an external document change. Rendered placeholders are skipped
 * via `data-plantuml-state`, making this idempotent.
 */

/** Default public server; users can point this at a self-hosted PlantUML instance. */
export const DEFAULT_PLANTUML_SERVER = "https://www.plantuml.com/plantuml";

/** PlantUML's base64 variant: digits first, then upper/lower case, `-` and `_`. */
const PLANTUML_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";

const PENDING = "pending";
const LOADING = "loading";
const READY = "ready";
const FAILED = "failed";

let rendering = false;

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
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username ||
      url.password
    ) {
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
export function plantUmlImageUrl(server: string, encoded: string): string {
  return `${normalizePlantUmlServer(server)}/svg/${encoded}`;
}

/** Wait for the image to actually load so a failed fetch can fall back to source text. */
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
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("diagram server unavailable"));
    img.src = src;
  });
}

/** Render all unprocessed PlantUML placeholders in a container. */
export async function renderPlantUML(host: HTMLElement, server: string): Promise<void> {
  if (rendering) return;
  const nodes = Array.from(
    host.querySelectorAll<HTMLElement>(`div[data-plantuml][data-plantuml-state="${PENDING}"]`),
  );
  if (!nodes.length) return;
  rendering = true;
  try {
    const base = normalizePlantUmlServer(server);
    for (const el of nodes) {
      const code = el.getAttribute("data-plantuml") ?? "";
      el.setAttribute("data-plantuml-state", LOADING);
      try {
        // Don't wait on a socket timeout while the machine is offline: show source immediately
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          throw new Error("offline");
        }
        const src = plantUmlImageUrl(base, await encodePlantUml(code));
        await preloadImage(el, src);
        const img = el.ownerDocument.createElement("img");
        img.src = src;
        img.alt = "PlantUML";
        el.replaceChildren(img);
        el.setAttribute("data-plantuml-state", READY);
      } catch {
        // Unreachable server / invalid syntax: keep the readable source, never block writing
        el.textContent = code || "PlantUML";
        el.classList.add("plantuml-error");
        el.setAttribute("data-plantuml-state", FAILED);
      }
    }
  } finally {
    rendering = false;
  }
}
