/**
 * Paste/drop images, image actions from the context menu, and the inlining used by HTML-family
 * exports. Every write goes through the effective policy: global settings overridden by the
 * current document's frontmatter (imageHost / imageFolder).
 */

import { useCallback, useEffect } from "react";
import { t } from "../../i18n";
import { isDesktop, desktopAssets } from "../../core/desktop/bridge";
import { fitWithin, needsResize } from "../../core/image-resize";
import {
  postProvider,
  uploadImage,
  uploadViaLocalService,
  type ImageHostSettings,
} from "../../core/image-host";
import {
  parseImageDocConfig,
  resolveImageFolder,
  resolveImageSettings,
  shouldAutoUpload,
} from "../../core/image-config";
import {
  MAX_IMAGE_BYTES,
  assetName,
  dataUriOf,
  imageMarkdown,
  isAssetPath,
  isImageType,
  mimeFromAssetPath,
  inlineLocalImages,
} from "../../core/asset";
import {
  imageBytesFromRef,
  imageSnippet,
  type ImageBytes,
  type ImageSourceRef,
} from "../../core/image-targets";
import { inlineDiagramBlocks } from "../../core/export/diagram-images";
import { resolveDiagramDataUri } from "../../core/view/block-renderers";
import { errorMessage, type AppModel } from "./model";
import { setImageOps, type ImageOps } from "../image-ops";

// A bare `fetch` loses its Window receiver when passed as a callback; bind it once.
const fetchImpl: typeof fetch = (input, init) => fetch(input, init);

function joinWorkspacePath(root: string, relative: string): string {
  return `${root.replace(/\/+$/, "")}/${relative.replace(/^\/+/, "")}`;
}

export function useImages(app: AppModel): {
  handleImages(files: File[]): Promise<void>;
  inlineImagesForExport(source: string): Promise<string>;
  inlineDiagramsForExport(source: string): Promise<string>;
  imageOps: ImageOps;
} {
  const { settingsRef, editorRef, filesRef, showToast } = app;

  /** Effective image policy for the document currently open in the editor. */
  const policy = useCallback(() => {
    const id = app.activeIdRef.current;
    const source = id ? (app.workspaceRef.current?.get(id)?.source ?? "") : "";
    const doc = parseImageDocConfig(source);
    return {
      source,
      host: resolveImageSettings(settingsRef.current.imageHost, doc),
      folder: resolveImageFolder(settingsRef.current.imageFolder, doc),
    };
  }, [app.activeIdRef, app.workspaceRef, settingsRef]);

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

  async function readAsset(name: string, folder: string): Promise<Uint8Array | null> {
    const root = filesRef.current?.root;
    if (!isDesktop() || !root) return null;
    try {
      return Uint8Array.from(await desktopAssets.read(root, name, folder));
    } catch {
      return null;
    }
  }

  async function readLocalFile(path: string): Promise<Uint8Array | null> {
    if (!isDesktop()) return null;
    try {
      return Uint8Array.from(await desktopAssets.readImage(path));
    } catch {
      return null;
    }
  }

  async function bytesFor(ref: ImageSourceRef, folder: string): Promise<ImageBytes | null> {
    return imageBytesFromRef(
      ref,
      {
        fetchImpl,
        readAsset: (name) => readAsset(name, folder),
        readFile: readLocalFile,
      },
      folder,
    );
  }

  /** Upload with the configured provider. `existingPath` avoids re-writing an asset we already have. */
  async function tryUpload(
    bytes: Uint8Array,
    name: string,
    host: ImageHostSettings,
    folder: string,
    existingPath?: string,
  ): Promise<string | null> {
    if (!host.enabled || !host.endpoint) return null;
    if (host.kind === "post") {
      try {
        return await uploadImage(postProvider, host, name, bytes, fetchImpl);
      } catch {
        return null;
      }
    }
    if (host.kind === "local") {
      const root = filesRef.current?.root;
      if (!isDesktop() || !root) return null;
      let absolute = existingPath ?? "";
      let temporary = false;
      try {
        if (!absolute) {
          const relative = await desktopAssets.write(root, name, bytes, folder);
          absolute = joinWorkspacePath(root, relative);
          temporary = true;
        }
        return await uploadViaLocalService(absolute, host.endpoint, fetchImpl);
      } catch {
        return null;
      } finally {
        if (temporary) {
          void desktopAssets
            .trash(root, name, `${root}/.vellink-trash/assets`, folder)
            .catch(() => undefined);
        }
      }
    }
    return null; // S3 needs a SigV4 signer supplied by the host environment
  }

  /** Write bytes into the workspace asset folder; browser sessions keep a data URI instead. */
  async function saveLocal(
    bytes: ImageBytes,
    name: string,
    folder: string,
  ): Promise<string | null> {
    const root = filesRef.current?.root;
    if (!isDesktop() || !root) return dataUriOf(bytes.bytes, bytes.mime);
    if (bytes.bytes.length > MAX_IMAGE_BYTES) return null;
    try {
      return await desktopAssets.write(root, name, bytes.bytes, folder);
    } catch {
      return null;
    }
  }

  const replaceImage = useCallback(
    (ref: ImageSourceRef, target: string): boolean =>
      editorRef.current?.replaceRange(ref.from, ref.to, imageSnippet(ref, target)) ?? false,
    [editorRef],
  );

  const imageOps = useCallback(
    (): ImageOps => ({
      async copyImageLocal(ref) {
        const { folder } = policy();
        const bytes = await bytesFor(ref, folder);
        if (!bytes) {
          showToast(t("toast.imageUnavailable"));
          return false;
        }
        if (bytes.local && isAssetPath(ref.path, folder)) {
          showToast(t("toast.imageAlreadyLocal"));
          return false;
        }
        const name = assetName(bytes.name, bytes.mime, bytes.bytes);
        if (!name) {
          showToast(t("toast.imageNameInvalid"));
          return false;
        }
        const target = await saveLocal(bytes, name, folder);
        if (!target || !replaceImage(ref, target)) {
          showToast(t("toast.imageReplaceFailed"));
          return false;
        }
        showToast(t("toast.imageCopiedLocal"));
        return true;
      },

      async uploadImageHere(ref) {
        const { host, folder } = policy();
        if (!host.enabled || !host.endpoint) {
          showToast(t("toast.imageHostNotConfigured"));
          return false;
        }
        if (host.kind === "s3") {
          showToast(t("toast.imageHostUnsupported"));
          return false;
        }
        if (host.kind === "local" && !isDesktop()) {
          showToast(t("toast.imageHostDesktopOnly"));
          return false;
        }
        const bytes = await bytesFor(ref, folder);
        if (!bytes) {
          showToast(t("toast.imageFailed"));
          return false;
        }
        const name = assetName(bytes.name, bytes.mime, bytes.bytes);
        if (!name) {
          showToast(t("toast.imageFailed"));
          return false;
        }
        const root = filesRef.current?.root;
        const existing = bytes.local && root ? joinWorkspacePath(root, ref.path) : undefined;
        const url = await tryUpload(bytes.bytes, name, host, folder, existing);
        if (!url || !replaceImage(ref, url)) {
          showToast(t("toast.imageUploadFailed"));
          return false;
        }
        showToast(t("toast.imageUploaded"));
        return true;
      },
    }),
    [filesRef, policy, replaceImage, showToast],
  )();

  // The context menu lives inside the editor; register the real implementation here.
  useEffect(() => {
    setImageOps(imageOps);
    return () => setImageOps(null);
  }, [imageOps]);

  /* ------------------------------ Image assets ------------------------------ */

  /** Pasted/dropped images: host first when configured, otherwise local assets / data URIs. */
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
          const { host, folder } = policy();
          let target: string | null = null;
          if (shouldAutoUpload(host)) {
            target = await tryUpload(bytes, name, host, folder);
          }
          if (!target) {
            const root = filesRef.current?.root;
            target =
              isDesktop() && root
                ? await desktopAssets.write(root, name, bytes, folder)
                : dataUriOf(bytes, file.type);
          }
          editorRef.current?.insertMarkdown(imageMarkdown(file.name, target), { block: true });
          showToast(
            target.startsWith("http") ? t("toast.imageUploaded") : t("toast.imageInserted"),
          );
        } catch (error) {
          showToast(t("toast.imageFailed", { message: errorMessage(error) }));
        }
      }
    },
    [editorRef, filesRef, policy, settingsRef, showToast],
  );

  /** Inline local images before HTML/PDF export; Markdown keeps relative paths. */
  const inlineImagesForExport = useCallback(
    async (source: string) => {
      const root = filesRef.current?.root;
      // Images pasted in the browser are already data URIs; there's no local path to resolve
      if (!isDesktop() || !root) return source;
      const folder = policy().folder;
      return inlineLocalImages(
        source,
        async (path) => {
          if (!isAssetPath(path, folder)) return null;
          const name = path.slice(folder.length + 1);
          if (!name || name.includes("/")) return null;
          const bytes = await readAsset(name, folder);
          if (!bytes) return null;
          const mime = mimeFromAssetPath(path);
          return mime ? dataUriOf(bytes, mime) : null;
        },
        folder,
      );
    },
    [filesRef, policy],
  );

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

  return { handleImages, inlineImagesForExport, inlineDiagramsForExport, imageOps };
}
