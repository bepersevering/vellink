import { describe, expect, it } from "vitest";
import { sanitizePluginAttributes, sanitizePluginClasses, sanitizePluginHtml } from "./sanitize";

describe("plugin HTML sanitisation", () => {
  it("keeps ordinary formatting markup", () => {
    const out = sanitizePluginHtml("<p>Hello <strong>world</strong> and <code>x</code></p>");
    expect(out).toBe("<p>Hello <strong>world</strong> and <code>x</code></p>");
  });

  it("drops scripts and their content", () => {
    const out = sanitizePluginHtml("<div>ok</div><script>alert(1)</script>");
    expect(out).not.toContain("script");
    expect(out).not.toContain("alert");
    expect(out).toContain("ok");
  });

  it("drops event handlers and style attributes", () => {
    const out = sanitizePluginHtml('<div onclick="steal()" style="background:url(x)">hi</div>');
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("style");
    expect(out).not.toContain("steal");
  });

  it("drops javascript and data URLs other than images", () => {
    expect(sanitizePluginHtml('<span title="x">t</span>')).toContain("title");
    const attrs = sanitizePluginAttributes({
      href: "javascript:alert(1)",
      src: "data:text/html,<script>alert(1)</script>",
      title: "safe",
    });
    expect(attrs).toEqual({ title: "safe" });
  });

  it("keeps safe URLs", () => {
    const attrs = sanitizePluginAttributes({
      href: "https://example.com/a?b=1",
      src: "data:image/png;base64,AAAA",
    });
    expect(attrs.href).toBe("https://example.com/a?b=1");
    expect(attrs.src).toBe("data:image/png;base64,AAAA");
  });

  it("strips SVG data URIs from both href and src in rendered HTML", () => {
    const out = sanitizePluginHtml(
      '<div href="data:image/svg+xml;base64,AAAA" src="DATA:IMAGE/SVG+XML;base64,AAAA">x</div>',
    );
    expect(out).toBe("<div>x</div>");
  });

  it("never allows data URIs in href, even for raster images", () => {
    expect(sanitizePluginAttributes({ href: "data:image/png;base64,AAAA" })).toEqual({});
    expect(sanitizePluginAttributes({ href: "  \u0000data:image/svg+xml;base64,AAAA" })).toEqual(
      {},
    );
  });

  it("keeps navigational href schemes and relative links", () => {
    expect(sanitizePluginAttributes({ href: "mailto:hi@example.com" }).href).toBe(
      "mailto:hi@example.com",
    );
    expect(sanitizePluginAttributes({ href: "#section" }).href).toBe("#section");
    expect(sanitizePluginAttributes({ href: "./local.md" }).href).toBe("./local.md");
    expect(sanitizePluginAttributes({ href: "/docs/a.md" }).href).toBe("/docs/a.md");
  });

  it("keeps raster src but always rejects SVG data URIs", () => {
    expect(sanitizePluginAttributes({ src: "data:image/png;base64,AAAA" }).src).toBe(
      "data:image/png;base64,AAAA",
    );
    expect(sanitizePluginAttributes({ src: "data:image/svg+xml;base64,AAAA" }).src).toBeUndefined();
    expect(sanitizePluginAttributes({ src: "https://example.com/a.png" }).src).toBe(
      "https://example.com/a.png",
    );
  });

  it("escapes text that looks like markup", () => {
    const out = sanitizePluginHtml("<p>&lt;img src=x onerror=alert(1)&gt;</p>");
    // Pre-escaped entities are escaped again, so they can never become a real tag.
    expect(out).toContain("&amp;lt;img");
    expect(out).not.toContain("<img");
  });

  it("closes unclosed tags", () => {
    const out = sanitizePluginHtml("<p><strong>bold");
    expect(out).toBe("<p><strong>bold</strong></p>");
  });

  it("does not allow anchors as an exfiltration vector", () => {
    const out = sanitizePluginHtml('<a href="https://evil.example/steal">click</a>');
    expect(out).not.toContain("<a");
  });

  it("filters class tokens", () => {
    expect(sanitizePluginClasses(["vellink-card", "bad class", "x<y", "ok-2"])).toEqual([
      "vellink-card",
      "ok-2",
    ]);
  });

  it("handles empty and malformed input", () => {
    expect(sanitizePluginHtml("")).toBe("");
    expect(sanitizePluginHtml("<")).toBe("&lt;");
    expect(sanitizePluginHtml("plain text")).toBe("plain text");
  });
});
