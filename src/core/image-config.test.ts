import { describe, expect, it } from "vitest";
import {
  parseImageDocConfig,
  resolveImageFolder,
  resolveImageSettings,
  shouldAutoUpload,
} from "./image-config";
import { DEFAULT_IMAGE_HOST } from "./image-host";

describe("parseImageDocConfig", () => {
  it("returns an empty policy without frontmatter", () => {
    expect(parseImageDocConfig("# 正文\n\n![a](b.png)")).toEqual({});
  });

  it("reads a nested imageHost map and imageFolder", () => {
    const source = `---
title: 示例
imageFolder: assets
imageHost:
  kind: local
  endpoint: http://127.0.0.1:36677/upload
  autoUpload: false
---
正文`;
    expect(parseImageDocConfig(source)).toEqual({
      host: {
        kind: "local",
        endpoint: "http://127.0.0.1:36677/upload",
        autoUpload: false,
      },
      folder: "assets",
    });
  });

  it("reads dotted keys and the short imageUpload switch", () => {
    const source = `---
imageUpload: false
imageHost.enabled: true
imageHost.bucket: "my pics"
---`;
    expect(parseImageDocConfig(source)).toEqual({
      host: { enabled: true, bucket: "my pics" },
    });
  });

  it("ignores unknown keys and wrong types", () => {
    const source = `---
imageHost:
  kind: ftp
  enabled: yes
  endpoint: 42
  autoUpload: false
  unknown: value
---`;
    expect(parseImageDocConfig(source)).toEqual({ host: { autoUpload: false } });
  });
});

describe("resolveImageSettings", () => {
  it("lets the document override the global host without mutating either", () => {
    const global = { ...DEFAULT_IMAGE_HOST, enabled: true, endpoint: "https://global" };
    const doc = parseImageDocConfig("---\nimageHost:\n  enabled: false\n---");
    const merged = resolveImageSettings(global, doc);
    expect(merged.enabled).toBe(false);
    expect(merged.endpoint).toBe("https://global");
    expect(global.enabled).toBe(true);
  });

  it("rejects a folder that could escape the workspace", () => {
    const doc = parseImageDocConfig("---\nimageFolder: ../secrets\n---");
    expect(resolveImageFolder(".vellink-assets", doc)).toBe(".vellink-assets");
  });

  it("auto upload needs host, endpoint and the global rule", () => {
    expect(shouldAutoUpload({ ...DEFAULT_IMAGE_HOST, enabled: true, endpoint: "https://x" })).toBe(
      true,
    );
    expect(shouldAutoUpload({ ...DEFAULT_IMAGE_HOST, enabled: true, endpoint: "" })).toBe(false);
    expect(
      shouldAutoUpload({
        ...DEFAULT_IMAGE_HOST,
        enabled: true,
        endpoint: "https://x",
        autoUpload: false,
      }),
    ).toBe(false);
  });
});
