/**
 * Paste/drop images and the inlining used by HTML-family exports.
 *
 * Extracted by A4 from the old 2150-line App: this hook owns the state it mutates through the
 * shared model, and nothing outside its return object should reach into its effects.
 */

import { useCallback } from "react";
import { t } from "../../i18n";
import { isDesktop, desktopAssets } from "../../core/desktop/bridge";
import { fitWithin, needsResize } from "../../core/image-resize";
import { postProvider, uploadImage } from "../../core/image-host";
import {
  ASSET_DIR,
  MAX_IMAGE_BYTES,
  assetName,
  dataUriOf,
  imageMarkdown,
  isAssetPath,
  isImageType,
  mimeFromAssetPath,
  inlineLocalImages,
} from "../../core/asset";
import { inlineDiagramBlocks } from "../../core/export/diagram-images";
import { resolveDiagramDataUri } from "../../core/view/block-renderers";
import { errorMessage, type AppModel } from "./model";

export function useImages(app: AppModel) {
  const { settingsRef, editorRef, filesRef, showToast } = app;

  /** Scale large images down proportionally with canvas; leave GIFs untouched (would lose animation); fall back to original bytes on failure. */
  async function shrinkImage(file: File, maxEdge: number): Promise<Uint8Array> {
    const original = new Uint8Array(await file.arrayBuffer());
    if (!maxEdge || file.type === "image/gif") return original;
    try {
      const bitmap = await createImageBitmap(file);
      const size = fitWithin({ width: bitmap.width, height: bitmap.height }, maxEdge);
      if (!needsResize({ width: bitmap.width, height: bitmap.height }, maxEdge)) {
        bitmap.close();
        return original;
      }
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        bitmap.close();
        return original;
      }
      ctx.drawImage(bitmap, 0, 0, size.width, size.height);
      bitmap.close();
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, file.type, 0.92),
      );
      return blob ? new Uint8Array(await blob.arrayBuffer()) : original;
    } catch {
      return original;
    }
  }

  /* ------------------------------ Image assets ------------------------------ */

  /** Pasted/dropped images: write to the workspace folder on desktop, fall back to data URIs in the browser. */
  const handleImages = useCallback(
    async (files: File[]) => {
      for (const file of files) {
        if (!isImageType(file.type)) continue;
        if (file.size > MAX_IMAGE_BYTES) {
          showToast(t("toast.imageTooLarge"));
          continue;
        }
        try {
          const bytes = await shrinkImage(file, settingsRef.current.maxImageEdge);
          const name = assetName(file.name, file.type, bytes);
          if (!name) {
            showToast(t("toast.imageFailed"));
            continue;
          }
          const root = filesRef.current?.root;
          let target: string | null = null;
          const host = settingsRef.current.imageHost;
          // Optional image host: upload first, fall back to local on any failure so a
          // misconfigured host never interrupts writing. Only POST is wired here; S3
          // needs a SigV4 adapter supplied by the host environment.
          if (host.enabled && host.endpoint && host.kind === "post") {
            try {
              target = await uploadImage(postProvider, host, name, bytes, fetch);
            } catch {
              target = null;
            }
          }
          if (!target) {
            target =
              isDesktop() && root
                ? await desktopAssets.write(root, name, bytes)
                : dataUriOf(bytes, file.type);
          }
          editorRef.current?.insertMarkdown(imageMarkdown(file.name, target), { block: true });
          showToast(
            host.enabled && host.endpoint && target.startsWith("http")
              ? t("toast.imageUploaded")
              : t("toast.imageInserted"),
          );
        } catch (error) {
          showToast(t("toast.imageFailed", { message: errorMessage(error) }));
        }
      }
    },
    [showToast],
  );

  /** Inline local images before HTML/PDF export; Markdown keeps relative paths. */
  const inlineImagesForExport = useCallback(async (source: string) => {
    const root = filesRef.current?.root;
    // Images pasted in the browser are already data URIs; there's no local path to resolve
    if (!isDesktop() || !root) return source;
    return inlineLocalImages(source, async (path) => {
      if (!isAssetPath(path)) return null;
      const name = path.slice(ASSET_DIR.length + 1);
      if (!name || name.includes("/")) return null;
      const mime = mimeFromAssetPath(path);
      if (!mime) return null;
      try {
        const bytes = await desktopAssets.read(root, name);
        return dataUriOf(Uint8Array.from(bytes), mime);
      } catch {
        // Image deleted externally: keep the original path rather than losing the document body
        return null;
      }
    });
  }, []);

  /**
   * Turn diagram fences into inlined image data URIs for HTML / PDF / EPUB export.
   * Renderer failures (offline server, bad syntax) keep the original source block.
   */
  const inlineDiagramsForExport = useCallback(
    async (source: string) =>
      inlineDiagramBlocks(source, (lang, code) =>
        resolveDiagramDataUri(lang, code, app.runtimeConfig),
      ),
    [app.runtimeConfig],
  );

  return { handleImages, inlineImagesForExport, inlineDiagramsForExport };
}
