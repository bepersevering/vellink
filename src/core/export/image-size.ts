/**
 * Read pixel dimensions straight from image bytes.
 *
 * Both DOCX and ODT need a width/height for the drawing frame, and neither format can
 * "fit by aspect ratio" on its own: whatever size we write is what the reader lays out.
 * Without this, every image came out at a fixed 10.6 × 7 cm, i.e. squashed.
 *
 * Only the headers are inspected — no decoding, no dependencies. Formats we cannot measure
 * (currently lossless WebP) return null so callers fall back to a sane default.
 */

export interface ImageSize {
  width: number;
  height: number;
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(bytes[offset + i] ?? 0);
  return out;
}

function u16be(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function u32be(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) * 0x1000000) +
    (((bytes[offset + 1] ?? 0) << 16) | ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0))
  );
}

function u16le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function u24le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);
}

function pngSize(bytes: Uint8Array): ImageSize | null {
  // 89 50 4E 47 0D 0A 1A 0A, then the IHDR chunk carries width/height at 16/20
  if (bytes.length < 24) return null;
  if (u32be(bytes, 0) !== 0x89504e47) return null;
  const width = u32be(bytes, 16);
  const height = u32be(bytes, 20);
  return width && height ? { width, height } : null;
}

function gifSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 10) return null;
  const signature = ascii(bytes, 0, 6);
  if (signature !== "GIF87a" && signature !== "GIF89a") return null;
  const width = u16le(bytes, 6);
  const height = u16le(bytes, 8);
  return width && height ? { width, height } : null;
}

function jpegSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = bytes[i + 1];
    // Standalone markers carry no length field
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const length = u16be(bytes, i + 2);
    if (length < 2) return null;
    // SOF0–SOF15 hold the frame size; C4 (DHT), C8 (JPG) and CC (DAC) are not frame headers
    const isFrameHeader =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrameHeader) {
      const height = u16be(bytes, i + 5);
      const width = u16be(bytes, i + 7);
      return width && height ? { width, height } : null;
    }
    i += 2 + length;
  }
  return null;
}

function webpSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 30) return null;
  if (ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") return null;
  const chunk = ascii(bytes, 12, 4);
  if (chunk === "VP8X") {
    // Extended format: canvas size is stored minus one, as 24-bit little-endian values
    return { width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 };
  }
  if (chunk === "VP8 ") {
    // Lossy: 14-bit dimensions after the 3-byte start code at offset 23
    const width = u16le(bytes, 26) & 0x3fff;
    const height = u16le(bytes, 28) & 0x3fff;
    return width && height ? { width, height } : null;
  }
  return null;
}

/** Pixel size of a PNG / JPEG / GIF / WebP buffer, or null when unknown. */
export function imageSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 10) return null;
  return pngSize(bytes) ?? gifSize(bytes) ?? jpegSize(bytes) ?? webpSize(bytes);
}

/** CSS pixels → EMU (English Metric Units, 914400 per inch at 96 DPI). */
export function pxToEmu(px: number): number {
  return Math.round(px * 9525);
}

/** CSS pixels → centimetres, for ODF lengths. */
export function pxToCm(px: number): number {
  return Math.round((px / 96) * 2.54 * 100) / 100;
}

/** Scale a size down so its width fits `maxWidth`, preserving the aspect ratio. */
export function fitWidth(size: ImageSize, maxWidth: number): ImageSize {
  if (size.width <= maxWidth || size.width <= 0) return size;
  const ratio = maxWidth / size.width;
  return { width: maxWidth, height: Math.max(1, Math.round(size.height * ratio)) };
}
