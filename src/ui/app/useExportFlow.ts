/**
 * Export dialog state, the export pipeline and the print sheet.
 *
 * Extracted by A4 from the old 2150-line App: this hook owns the state it mutates through the
 * shared model, and nothing outside its return object should reach into its effects.
 */

import { useCallback, useEffect } from "react";
import { t } from "../../i18n";
import { buildExport, clampRange, type ExportFormat } from "../../core/export";
import { printCurrentWindow, saveExportFile } from "../../core/export/save";
import type { ExportScope } from "../ExportDialog";
import { errorMessage, type AppModel } from "./model";
import { renderPng } from "../export-image";

export function useExportFlow(
  app: AppModel,
  images: {
    inlineImagesForExport: (source: string) => Promise<string>;
    inlineDiagramsForExport: (source: string) => Promise<string>;
  },
) {
  const { inlineImagesForExport, inlineDiagramsForExport } = images;
  const {
    locale,
    settings,
    setExportOpen,
    exportSelection,
    setExportSelection,
    setExporting,
    printSheet,
    setPrintSheet,
    editorRef,
    workspaceRef,
    filesRef,
    activeIdRef,
    tableWidthStoreRef,
    showToast,
  } = app;

  /* ------------------------------ Export ------------------------------ */

  const openExport = useCallback(() => {
    // Snapshot the selection when opening: the dialog is modal, so it can't change afterwards
    setExportSelection(editorRef.current?.selectionRange() ?? null);
    setExportOpen(true);
  }, []);

  const runExport = useCallback(
    async (format: ExportFormat, scope: ExportScope, options?: { unstyled?: boolean }) => {
      const workspace = workspaceRef.current;
      const id = activeIdRef.current;
      const doc = id ? workspace?.get(id) : undefined;
      if (!doc) {
        showToast(t("export.failed", { message: t("export.noDoc") }));
        return;
      }
      setExporting(true);
      try {
        // Export what's on screen: include unsaved edits instead of waiting for autosave.
        //
        // Narrow the selection before inlining images: inlining replaces relative paths with
        // long data URIs, which shifts all source offsets, so buildExport can't slice by the
        // original range afterwards.
        const requested = scope === "selection" ? clampRange(doc.source, exportSelection) : null;
        const picked = requested ? doc.source.slice(requested.from, requested.to) : null;
        const selected = picked && picked.trim() ? picked : null;
        const imageReadySource =
          format === "markdown"
            ? (selected ?? doc.source)
            : await inlineImagesForExport(selected ?? doc.source);
        // Only HTML-family formats benefit: PDF reuses this HTML body, EPUB too.
        // DOCX/ODT/LaTeX keep code semantics, and Markdown keeps the original fences.
        const exportSource =
          format === "html" || format === "pdf" || format === "epub" || format === "image"
            ? await inlineDiagramsForExport(imageReadySource)
            : imageReadySource;
        const payload = await buildExport({
          format,
          title: doc.title,
          source: exportSource,
          partial: Boolean(selected),
          selectionSuffix: t("export.fileSuffix.selection"),
          lang: locale,
          customCss: settings.customCss,
          fontFamily: settings.fontFamily,
          imageBase: settings.imageBase,
          numberMath: settings.mathNumbering,
          mathOptions: {
            displaylines: settings.mathDisplaylines,
            physics: settings.mathPhysics,
            physicsDiv: settings.mathPhysicsDiv,
          },
          // Selection slices change table order; widths only make sense for the whole document.
          tableWidths: selected ? undefined : tableWidthStoreRef.current?.get(doc.id),
          tocTitle: t("export.contents"),
          page: settings.exportPage,
          unstyled: options?.unstyled,
          imageFormat: settings.imageExportFormat,
          imageRenderer:
            format === "image"
              ? (html) =>
                  renderPng(html, {
                    width: settings.imageExportWidth,
                    scale: settings.imageExportScale,
                    dark: settings.exportPage.darkPrint,
                    format: settings.imageExportFormat,
                    quality: settings.imageExportQuality,
                  })
              : undefined,
        });

        if (format === "pdf") {
          // Close the dialog before mounting the print snapshot: the dialog shouldn't appear on paper
          setExportOpen(false);
          setPrintSheet({
            html: String(payload.contents),
            // The print dialog's default filename comes from document.title
            title: payload.fileName.replace(/\.pdf$/i, ""),
          });
          return;
        }

        const result = await saveExportFile(payload, {
          defaultDir: filesRef.current?.root ?? null,
        });
        if (!result.saved) return;
        setExportOpen(false);
        showToast(t("export.done", { name: payload.fileName }));
      } catch (error) {
        showToast(t("export.failed", { message: errorMessage(error) }));
      } finally {
        setExporting(false);
      }
    },
    [exportSelection, locale, showToast, inlineImagesForExport],
  );

  /**
   * PDF: mount the body into the print sheet, then open the system print dialog two frames later.
   *
   * The two frames are intentional: the first lets React commit the DOM, the second lets
   * stylesheets and font substitution settle. Skipping one may hand the print dialog a blank,
   * unlaid-out page.
   */
  useEffect(() => {
    const sheet = printSheet;
    if (!sheet) return;
    let cancelled = false;
    const previousTitle = document.title;
    if (sheet.title) document.title = sheet.title;

    const clear = () => {
      if (cancelled) return;
      document.title = previousTitle;
      setPrintSheet(null);
    };
    window.addEventListener("afterprint", clear);

    const frame = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        void printCurrentWindow().catch((error) => {
          if (!cancelled) {
            showToast(t("export.failed", { message: errorMessage(error) }));
          }
        });
      });
    });
    // Some platforms never dispatch afterprint: clean up as a fallback so the sheet doesn't linger
    const timer = window.setTimeout(clear, 120_000);

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", clear);
      document.title = previousTitle;
    };
  }, [printSheet, showToast]);

  return { openExport, runExport };
}
