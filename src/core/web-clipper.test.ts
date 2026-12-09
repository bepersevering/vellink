import { describe, expect, it } from "vitest";
import { absoluteUrl, clipHtml, clipTitle, extractArticle, stripChrome } from "./web-clipper";

describe("web clipper", () => {
  it("strips chrome tags and their content", () => {
    const out = stripChrome("<p>keep</p><nav>drop</nav><script>bad()</script><p>also keep</p>");
    expect(out).toContain("keep");
    expect(out).not.toContain("drop");
    expect(out).not.toContain("bad()");
  });

  it("prefers article over the full page", () => {
    const html =
      "<header>site</header><article><h1>Real</h1><p>Body</p></article><footer>end</footer>";
    const found = extractArticle(html);
    expect(found.extracted).toBe(true);
    expect(found.html).toContain("Body");
    expect(found.html).not.toContain("site");
  });

  it("honours a caller-selected container", () => {
    const html = '<article>wrong</article><div id="content"><p>right</p></div>';
    expect(extractArticle(html, "content").html).toContain("right");
  });

  it("resolves relative urls against the page", () => {
    const base = "https://example.com/blog/post";
    expect(absoluteUrl("/img/a.png", base)).toBe("https://example.com/img/a.png");
    expect(absoluteUrl("https://other.com/x", base)).toBe("https://other.com/x");
    expect(absoluteUrl("#anchor", base)).toBe("#anchor");
  });

  it("extracts a title from title or h1", () => {
    expect(clipTitle("<title>Page title</title><h1>Heading</h1>")).toBe("Page title");
    expect(clipTitle("<h1>Heading</h1>")).toBe("Heading");
  });

  it("clips an article into Markdown with absolute links", () => {
    const html = `<html><head><title>Post</title></head><body>
      <nav>menu</nav><article><h1>Post</h1><p>Text with <a href="/more">a link</a>.</p></article>
      </body></html>`;
    const result = clipHtml(html, { url: "https://example.com/blog/post", htmlOnly: true });
    expect(result.title).toBe("Post");
    expect(result.extracted).toBe(true);
    expect(result.markdown).toContain("Text with");
    expect(result.cleanedHtml).toContain("https://example.com/more");
    expect(result.cleanedHtml).not.toContain("menu");
  });
});
