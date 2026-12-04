/**
 * Page setup for PDF / printing. Pure data + normalisation: no DOM, no CSS engine.
 *
 * Browser printing cannot do everything a desktop PDF engine can. Page numbers in
 * particular come from the system print dialog's own header/footer checkbox; the
 * header/footer text here is a document-level strip rendered once at the top/bottom
 * of the print sheet. The UI says so explicitly instead of promising repeating pages.
 */

export type PaperSize = "a4" | "letter" | "legal" | "a5";

export interface ExportPageOptions {
  paper: PaperSize;
  /** Page margin in millimetres, 0–40. */
  marginMm: number;
  /** Keep the dark palette on paper (needs "Background graphics" enabled in the print dialog). */
  darkPrint: boolean;
  header: string;
  footer: string;
  /** Inline the user's custom CSS into the print sheet. */
  includeCss: boolean;
}

export const DEFAULT_EXPORT_PAGE: ExportPageOptions = {
  paper: "a4",
  marginMm: 18,
  darkPrint: false,
  header: "",
  footer: "",
  includeCss: false,
};

const PAPER_SIZES: ReadonlySet<string> = new Set(["a4", "letter", "legal", "a5"]);

export function normalizeExportPage(raw: unknown): ExportPageOptions {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const text = (key: "header" | "footer") =>
    typeof input[key] === "string" ? (input[key] as string).slice(0, 160) : "";
  const margin = typeof input.marginMm === "number" ? input.marginMm : DEFAULT_EXPORT_PAGE.marginMm;
  return {
    paper:
      typeof input.paper === "string" && PAPER_SIZES.has(input.paper)
        ? (input.paper as PaperSize)
        : DEFAULT_EXPORT_PAGE.paper,
    marginMm: Number.isFinite(margin)
      ? Math.max(0, Math.min(40, margin))
      : DEFAULT_EXPORT_PAGE.marginMm,
    darkPrint: input.darkPrint === true,
    header: text("header"),
    footer: text("footer"),
    includeCss: input.includeCss === true,
  };
}

/** CSS `@page size` keyword; A5 is landscape-safe because the browser handles orientation. */
export function paperSizeCss(paper: PaperSize): string {
  return paper === "a4" ? "A4" : paper === "letter" ? "Letter" : paper === "legal" ? "Legal" : "A5";
}

/** Replace the two placeholders a static print sheet can actually resolve. */
export function formatPrintText(text: string, title: string, date = new Date()): string {
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
  return text.replaceAll("{title}", title || "").replaceAll("{date}", day);
}
