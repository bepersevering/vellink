import { describe, expect, it } from "vitest";
import {
  decodeDataUri,
  findImageAt,
  findImageByPath,
  imageBytesFromRef,
  replaceImageTarget,
} from "./image-targets";
import { dataUriOf } from "./asset";

describe("findImageAt", () => {
  const source = "前\n![截图](https://x.test/a.png =300x200 #center) 后\n![二](./b.jpg)";

  it("finds the image under the caret and preserves size/align suffix", () => {
    const ref = findImageAt(source, 20);
    expect(ref?.alt).toBe("截图");
    expect(ref?.path).toBe("https://x.test/a.png");
    expect(ref?.suffix).toBe(" =300x200 #center");
    expect(source.slice(ref!.from, ref!.to)).toBe("![截图](https://x.test/a.png =300x200 #center)");
  });

  it("returns null outside any image", () => {
    expect(findImageAt("plain text", 2)).toBeNull();
  });

  it("rewrites only the target", () => {
    const ref = findImageAt(source, 20)!;
    const next = replaceImageTarget(source, ref, ".vellink-assets/a-123.png");
    expect(next).toContain("![截图](.vellink-assets/a-123.png =300x200 #center)");
    expect(next).toContain("![二](./b.jpg)");
  });
});

describe("decodeDataUri", () => {
  it("round-trips PNG bytes", () => {
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const decoded = decodeDataUri(dataUriOf(bytes, "image/png"));
    expect(decoded?.mime).toBe("image/png");
    expect(Array.from(decoded?.bytes ?? [])).toEqual(Array.from(bytes));
  });

  it("rejects SVG and malformed URIs", () => {
    expect(decodeDataUri("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    expect(decodeDataUri("https://x.test/a.png")).toBeNull();
  });
});

describe("imageBytesFromRef", () => {
  it("reads an asset with the configured folder", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const ref = findImageAt("![a](assets/shot.png)", 6)!;
    const result = await imageBytesFromRef(
      ref,
      {
        readAsset: async (name) => (name === "shot.png" ? bytes : null),
      },
      "assets",
    );
    expect(result).toMatchObject({ local: true, mime: "image/png", name: "shot.png" });
  });

  it("downloads a remote image and trusts a whitelisted content type", async () => {
    const ref = findImageAt("![a](https://x.test/pic)", 6)!;
    const result = await imageBytesFromRef(ref, {
      fetchImpl: (async () => ({
        ok: true,
        headers: { get: () => "image/webp" },
        arrayBuffer: async () => new Uint8Array([9, 8, 7]).buffer,
      })) as unknown as typeof fetch,
    });
    expect(result).toMatchObject({ mime: "image/webp", name: "pic", local: false });
  });

  it("refuses a non-image response and a failed download", async () => {
    const ref = findImageAt("![a](https://x.test/page)", 6)!;
    const fetchImpl = (async () => ({
      ok: true,
      headers: { get: () => "text/html" },
      arrayBuffer: async () => new Uint8Array([1]).buffer,
    })) as unknown as typeof fetch;
    expect(await imageBytesFromRef(ref, { fetchImpl })).toBeNull();
    expect(
      await imageBytesFromRef(ref, {
        fetchImpl: (async () => ({ ok: false })) as unknown as typeof fetch,
      }),
    ).toBeNull();
  });

  it("reads an absolute local path on desktop", async () => {
    const ref = findImageAt("![a](/tmp/shot.jpg)", 6)!;
    const result = await imageBytesFromRef(ref, {
      readFile: async (path) => (path === "/tmp/shot.jpg" ? new Uint8Array([1]) : null),
    });
    expect(result?.mime).toBe("image/jpeg");
    expect(result?.name).toBe("shot.jpg");
  });
});

describe("findImageByPath", () => {
  it("finds the reference matching the rendered src", () => {
    const source = "![一](a.png) 中间 ![二](https://x.test/b.png =10x20)";
    expect(findImageByPath(source, "https://x.test/b.png")?.alt).toBe("二");
    expect(findImageByPath(source, "a.png")?.alt).toBe("一");
    expect(findImageByPath(source, "missing.png")).toBeNull();
  });
});
