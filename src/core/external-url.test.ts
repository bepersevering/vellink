import { describe, expect, it } from "vitest";
import { externalUrl } from "./links";

describe("externalUrl", () => {
  it("allows http(s), mailto and in-app relative targets", () => {
    for (const value of [
      "https://example.com/a",
      "http://example.com",
      "mailto:a@b.com",
      "#heading",
      "./notes/a.md",
      "../a.md",
      "/abs/path",
    ]) {
      expect(externalUrl(value)).toBe(value);
    }
  });

  it("blocks executable and unknown schemes", () => {
    for (const value of [
      "javascript:alert(1)",
      "data:text/html,<script>",
      "vbscript:msgbox",
      "file:///etc/passwd",
      "",
      "   ",
    ]) {
      expect(externalUrl(value)).toBeNull();
    }
    expect(externalUrl(null)).toBeNull();
  });
});
