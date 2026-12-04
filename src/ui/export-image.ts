/**
 * PNG export: rasterise the same standalone HTML the file export writes.
 *
 * The rendering happens in a hidden same-origin iframe so the exported document's
 * own stylesheet applies, and `html-to-image` copies computed styles into the SVG
 * used for canvas rasterisation. Nothing is uploaded and the iframe is removed
 * even when rasterisation fails.
 */

import { toJpeg, toPng } from "html-to-image";
import { imageMime, type ImageExportFormat } from "../core/image-format";

export interface ImageExportOptions {
  /** CSS width of the exported page, in pixels. */
  width: number;
  /** Device pixel ratio multiplier (2 = retina). */
  scale: number;
  dark: boolean;
  /** PNG or JPEG; JPEG also reads `quality`. */
  format?: ImageExportFormat;
  /** JPEG quality in 0.5..1; ignored by PNG. */
  quality?: number;
}

function bytesFromDataUrl(dataUrl: string, mime: string): Uint8Array {
  const comma = dataUrl.indexOf(",");
  if (comma < 0 || !dataUrl.startsWith(`data:${mime};base64,`)) {
    throw new Error(`Image renderer returned an invalid ${mime}`);
  }
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function renderPng(html: string, options: ImageExportOptions): Promise<Uint8Array> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText =
    "position:fixed;left:-20000px;top:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
  document.body.appendChild(frame);

  try {
    const doc = frame.contentDocument;
    if (!doc) throw new Error("Unable to create the export frame");
    doc.open();
    doc.write(html);
    doc.close();
    if (doc.readyState !== "complete") {
      await new Promise<void>((resolve) => {
        doc.addEventListener(
          "readystatechange",
          () => {
            if (doc.readyState === "complete") resolve();
          },
          { once: false },
        );
      });
    }
    await Promise.all(Array.from(doc.images).map((image) => image.decode().catch(() => undefined)));
    await doc.fonts?.ready;

    const body = doc.body;
    body.style.maxWidth = "none";
    body.style.width = `${options.width}px`;
    body.style.margin = "0";
    body.style.padding = "40px 32px 64px";
    const width = Math.max(320, Math.min(options.width, body.scrollWidth));
    const height = Math.max(1, body.scrollHeight);

    const format = options.format ?? "png";
    const mime = imageMime(format);
    const rasterOptions = {
      pixelRatio: options.scale,
      backgroundColor: options.dark ? "#15171a" : "#ffffff",
      width,
      height,
      cacheBust: true,
      ...(format === "jpeg" ? { quality: options.quality ?? 0.92 } : {}),
    };
    const dataUrl =
      format === "jpeg" ? await toJpeg(body, rasterOptions) : await toPng(body, rasterOptions);
    return bytesFromDataUrl(dataUrl, mime);
  } finally {
    frame.remove();
  }
}
