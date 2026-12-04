/**
 * Image export format + quality, shared by settings, the export core and the raster renderer.
 *
 * PNG is lossless (quality has no effect); JPEG trades file size for fidelity. Values are
 * normalised here so a hand-corrupted settings blob can never produce an invalid MIME type or
 * a canvas quality outside 0..1.
 */

export type ImageExportFormat = "png" | "jpeg";

export const DEFAULT_IMAGE_EXPORT_FORMAT: ImageExportFormat = "png";
export const DEFAULT_IMAGE_QUALITY = 0.92;

export function normalizeImageFormat(value: unknown): ImageExportFormat {
  return value === "jpeg" || value === "jpg" ? "jpeg" : DEFAULT_IMAGE_EXPORT_FORMAT;
}

export function imageMime(format: ImageExportFormat): string {
  return format === "jpeg" ? "image/jpeg" : "image/png";
}

export function imageExtension(format: ImageExportFormat): string {
  return format === "jpeg" ? "jpg" : "png";
}

/** Quality in 0.5..1; PNG exports ignore it but keep a valid value in settings. */
export function normalizeImageQuality(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_IMAGE_QUALITY;
  return Math.min(1, Math.max(0.5, value));
}
