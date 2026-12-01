/**
 * Image lightbox model (G9) — the arithmetic behind the overlay, kept DOM-free so it
 * can be asserted directly.
 *
 * The overlay itself only renders: "which images does this document have", "where do
 * left/right take me", "what does one zoom step land on" are all decided here.
 */
import type { Node as PMNode } from "prosemirror-model";

export interface GalleryImage {
  src: string;
  alt: string;
}

/**
 * Every image in document order.
 *
 * Walks the PM tree rather than the IR: the lightbox opens from the WYSIWYG view, so the
 * order must match what the user just clicked, including images nested in lists/quotes.
 * Duplicate `src` values are kept — the same asset can legitimately appear twice and the
 * counter should reflect what is on screen.
 */
export function collectImages(doc: PMNode): GalleryImage[] {
  const out: GalleryImage[] = [];
  doc.descendants((node) => {
    if (node.type.name !== "image") return;
    const src = String(node.attrs.src ?? "");
    if (!src) return;
    out.push({ src, alt: String(node.attrs.alt ?? "") });
  });
  return out;
}

/** Index of the first image with this src, or -1. */
export function findImageIndex(images: readonly GalleryImage[], src: string): number {
  return images.findIndex((image) => image.src === src);
}

/** Wrap-around stepping, so → on the last image returns to the first. */
export function stepIndex(index: number, delta: number, total: number): number {
  if (total <= 0) return 0;
  return (((index + delta) % total) + total) % total;
}

/** Zoom stops. Dense near 1:1, sparse beyond — same ladder a preview tool uses. */
export const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;

/**
 * One zoom step. Values between stops (from a wheel gesture) snap to the neighbouring
 * stop instead of drifting, so repeated presses always advance.
 */
export function zoomStep(current: number, direction: 1 | -1): number {
  if (direction > 0) {
    return ZOOM_STEPS.find((step) => step > current + 0.001) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  }
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i -= 1) {
    if (ZOOM_STEPS[i] < current - 0.001) return ZOOM_STEPS[i];
  }
  return ZOOM_STEPS[0];
}

/** Percentage label used by the toolbar. */
export function zoomLabel(scale: number): string {
  return `${Math.round(scale * 100)}%`;
}

export interface Size {
  width: number;
  height: number;
}

export interface Offset {
  x: number;
  y: number;
}

/**
 * Clamp panning so the image can never be dragged off the screen.
 *
 * `base` is the on-screen size of the image at scale 1 (already fitted into the
 * viewport); the slack on each axis is half the overflow. When the scaled image is
 * smaller than the viewport on an axis, that axis is locked to 0.
 */
export function clampOffset(offset: Offset, base: Size, scale: number, viewport: Size): Offset {
  const limitX = Math.max(0, (base.width * scale - viewport.width) / 2);
  const limitY = Math.max(0, (base.height * scale - viewport.height) / 2);
  // Normalise -0 so callers can compare offsets structurally
  const clamp = (value: number, limit: number) => {
    const next = Math.min(limit, Math.max(-limit, value));
    return next === 0 ? 0 : next;
  };
  return { x: clamp(offset.x, limitX), y: clamp(offset.y, limitY) };
}
