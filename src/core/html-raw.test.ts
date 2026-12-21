import { describe, expect, it } from "vitest";
import { classifyHtml, renderRawHtml } from "./html-raw";

describe("raw HTML classification", () => {
  it("recognises comments", () => {
    expect(classifyHtml("<!-- note -->")).toEqual({
      kind: "comment",
      raw: "<!-- note -->",
      value: "note",
    });
  });

  it("recognises colour spans with a safe colour", () => {
    const hit = classifyHtml('<span style="color:#ff0000">红</span>');
    expect(hit?.kind).toBe("color");
    expect(hit?.color).toBe("#ff0000");
    expect(hit?.value).toBe("红");
  });

  it("rejects colour spans with injected styles", () => {
    expect(classifyHtml('<span style="color:red;position:fixed">x</span>')).toBeNull();
  });

  it("recognises video and iframe with safe sources", () => {
    expect(classifyHtml('<video src="a.mp4" controls></video>')?.kind).toBe("video");
    expect(classifyHtml('<iframe src="https://example.com"></iframe>')?.kind).toBe("iframe");
  });

  it("rejects dangerous protocols", () => {
    expect(classifyHtml('<iframe src="javascript:alert(1)"></iframe>')).toBeNull();
    expect(classifyHtml('<video src="file:///etc/passwd"></video>')).toBeNull();
  });

  it("leaves unknown tags alone", () => {
    expect(classifyHtml("<script>alert(1)</script>")).toBeNull();
    expect(classifyHtml("<div>plain</div>")).toBeNull();
  });
});

describe("raw HTML export", () => {
  it("keeps comments invisible and colours intact", () => {
    expect(renderRawHtml(classifyHtml("<!-- a -->")!)).toBe("<!--a-->");
    expect(renderRawHtml(classifyHtml('<span style="color:red">x</span>')!)).toBe(
      '<span style="color:red">x</span>',
    );
  });

  it("sandbox iframes and escape attribute values", () => {
    const html = renderRawHtml(classifyHtml('<iframe src="https://x.com/?a=1&b=2"></iframe>')!);
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).toContain("a=1&amp;b=2");
  });

  it("never combines allow-scripts with allow-same-origin", () => {
    const html = renderRawHtml(classifyHtml('<iframe src="https://x.com"></iframe>')!);
    const sandbox = /sandbox="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(sandbox.split(/\s+/)).not.toContain("allow-same-origin");
  });

  it("renders video without arbitrary attributes", () => {
    const html = renderRawHtml(classifyHtml('<video src="a.mp4" onload="bad()"></video>')!);
    expect(html).toBe('<video src="a.mp4" controls></video>');
    expect(html).not.toContain("onload");
  });
});
