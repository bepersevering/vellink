import { describe, expect, it } from "vitest";
import {
  DEFAULT_EXPORT_PAGE,
  formatPrintText,
  normalizeExportPage,
  paperSizeCss,
} from "./page-options";
import { docCss } from "./html";

describe("normalizeExportPage", () => {
  it("falls back to safe defaults for garbage", () => {
    expect(normalizeExportPage(null)).toEqual(DEFAULT_EXPORT_PAGE);
    expect(normalizeExportPage({ paper: "huge", marginMm: 999, header: 42 })).toEqual({
      ...DEFAULT_EXPORT_PAGE,
      marginMm: 40,
    });
  });

  it("clamps margins and accepts known papers", () => {
    const page = normalizeExportPage({
      paper: "letter",
      marginMm: -5,
      darkPrint: true,
      header: "{title}",
      includeCss: true,
    });
    expect(page).toMatchObject({
      paper: "letter",
      marginMm: 0,
      darkPrint: true,
      header: "{title}",
      includeCss: true,
    });
    expect(paperSizeCss("a5")).toBe("A5");
  });
});

describe("formatPrintText", () => {
  it("replaces only placeholders a static sheet can resolve", () => {
    const date = new Date(2026, 11, 4);
    expect(formatPrintText("{title} · {date} · {page}", "笔记", date)).toBe(
      "笔记 · 2026-12-04 · {page}",
    );
  });
});

describe("docCss page setup", () => {
  it("emits @page size and margin", () => {
    const css = docCss("body", {
      page: { ...DEFAULT_EXPORT_PAGE, paper: "legal", marginMm: 25 },
    });
    expect(css).toContain("@page { size: Legal; margin: 25mm; }");
  });

  it("keeps the light print palette by default and supports dark print", () => {
    expect(docCss("body")).toContain("color: #000;");
    const dark = docCss("body", { printDark: true, page: DEFAULT_EXPORT_PAGE });
    expect(dark).toContain("print-color-adjust: exact");
    expect(dark).toContain("color: #dcdcd8");
    expect(dark).toContain("print-page-head");
  });

  it("appends sanitized custom CSS", () => {
    const css = docCss("body", { extraCss: "body { color: red; } @import url(evil);" });
    expect(css).toContain("body { color: red; }");
    expect(css).not.toContain("@import");
  });
});

describe("repeating print strips", () => {
  it("uses fixed positioning so Chrome repeats them on every page", () => {
    const css = docCss(".print-sheet", { printStrips: true, page: DEFAULT_EXPORT_PAGE });
    expect(css).toContain(".print-sheet .print-page-head {");
    expect(css).toContain("position: fixed");
    expect(css).toContain("padding-top: 14mm");
  });

  it("keeps plain headers in flow for standalone HTML", () => {
    const css = docCss("body");
    expect(css).not.toContain("position: fixed");
  });
});

describe("forced dark palette", () => {
  it("emits dark colours unconditionally for raster export", () => {
    const css = docCss("body", { forceDark: true });
    expect(css).toContain("color: #dcdcd8");
    expect(css).not.toContain("prefers-color-scheme: dark");
  });
});

describe("forced dark palette", () => {
  it("emits dark colours unconditionally for raster export", () => {
    const css = docCss("body", { forceDark: true });
    expect(css).toContain("color: #dcdcd8");
    expect(css).not.toContain("prefers-color-scheme: dark");
  });
});
