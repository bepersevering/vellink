/**
 * Image actions shared between the app's image hook and the editor's context menu.
 *
 * A tiny injection seam (same idea as locale persistence): the hook owns the real
 * implementation and registers it once, while the context-menu handlers stay free
 * of app wiring. Keeping the type here avoids a cycle with `useImages`.
 */

import type { ImageSourceRef } from "../core/image-targets";

export interface ImageOps {
  copyImageLocal(ref: ImageSourceRef): Promise<boolean>;
  uploadImageHere(ref: ImageSourceRef): Promise<boolean>;
}

let current: ImageOps | null = null;

export function setImageOps(ops: ImageOps | null): void {
  current = ops;
}

export function getImageOps(): ImageOps | null {
  return current;
}
