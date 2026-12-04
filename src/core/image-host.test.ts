import { describe, expect, it } from "vitest";
import {
  createS3Provider,
  DEFAULT_IMAGE_HOST,
  uploadViaLocalService,
  deriveUrl,
  fillUrlTemplate,
  normalizeImageHost,
  objectNameOf,
  parseExtraHeaders,
  postProvider,
  uploadImage,
  type ImageHostSettings,
  type UploadRequest,
} from "./image-host";

const config: ImageHostSettings = {
  ...DEFAULT_IMAGE_HOST,
  enabled: true,
  endpoint: "https://img.example.com/",
  bucket: "/pics/",
};

describe("normalizeImageHost", () => {
  it("turns garbage into a safe disabled config", () => {
    expect(normalizeImageHost(null)).toEqual(DEFAULT_IMAGE_HOST);
    expect(normalizeImageHost({ kind: "weird", enabled: "yes", endpoint: 42 })).toEqual(
      DEFAULT_IMAGE_HOST,
    );
  });

  it("keeps valid values and only accepts known provider kinds", () => {
    const out = normalizeImageHost({
      kind: "s3",
      enabled: true,
      endpoint: " https://s3.example.com ",
      bucket: "b",
      urlTemplate: "{host}/{name}",
    });
    expect(out.kind).toBe("s3");
    expect(out.enabled).toBe(true);
    expect(out.endpoint).toBe("https://s3.example.com");
    expect(out.bucket).toBe("b");
  });
});

describe("URL helpers", () => {
  it("fills all template placeholders", () => {
    expect(
      fillUrlTemplate("{host}/{bucket}/{name}", {
        host: "https://h",
        bucket: "b",
        name: "x.png",
      }),
    ).toBe("https://h/b/x.png");
  });

  it("derives a URL by trimming slashes", () => {
    expect(deriveUrl(config, "shot.png")).toBe("https://img.example.com/pics/shot.png");
    expect(deriveUrl({ ...config, bucket: "" }, "shot.png")).toBe(
      "https://img.example.com/shot.png",
    );
  });

  it("extracts object names without query strings", () => {
    const req: UploadRequest = {
      method: "PUT",
      url: "https://h/b/x.png?sig=1",
      headers: {},
      body: new Uint8Array(),
    };
    expect(objectNameOf(req)).toBe("x.png");
  });
});

describe("parseExtraHeaders", () => {
  it("parses string headers and ignores the rest", () => {
    expect(parseExtraHeaders('{"X-Api-Key":"secret","N":1}')).toEqual({ "X-Api-Key": "secret" });
  });

  it("returns empty for invalid JSON or non-objects", () => {
    expect(parseExtraHeaders("not json")).toEqual({});
    expect(parseExtraHeaders("[1,2]")).toEqual({});
    expect(parseExtraHeaders("")).toEqual({});
  });
});

describe("postProvider", () => {
  const bytes = new Uint8Array([1, 2, 3]);

  it("builds a POST request with extra headers", () => {
    const withHeaders = { ...config, headersJson: '{"X-Key":"abc"}' };
    const req = postProvider.buildRequest("a.png", bytes, withHeaders);
    expect(req.method).toBe("POST");
    expect(req.url).toBe("https://img.example.com/pics/a.png");
    expect(req.headers["X-Key"]).toBe("abc");
    expect(req.body).toBe(bytes);
  });

  it("prefers a URL from a JSON response", async () => {
    const res = { ok: true, status: 200, text: async () => '{"url":"https://cdn/x.png"}' };
    const req = postProvider.buildRequest("a.png", bytes, config);
    await expect(postProvider.resolveUrl(res, req, config)).resolves.toBe("https://cdn/x.png");
  });

  it("falls back to derived URL on empty text", async () => {
    const res = { ok: true, status: 200, text: async () => "" };
    const req = postProvider.buildRequest("a.png", bytes, config);
    await expect(postProvider.resolveUrl(res, req, config)).resolves.toBe(
      "https://img.example.com/pics/a.png",
    );
  });

  it("throws on non-OK responses", async () => {
    const res = { ok: false, status: 500, text: async () => "error" };
    const req = postProvider.buildRequest("a.png", bytes, config);
    await expect(postProvider.resolveUrl(res, req, config)).rejects.toThrow("500");
  });
});

describe("uploadImage", () => {
  const bytes = new Uint8Array([1]);

  it("performs the request with an injected fetch", async () => {
    let seen: { url?: string; init?: RequestInit } = {};
    const fakeFetch = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return { ok: true, status: 200, text: async () => "https://cdn/final.png" } as Response;
    }) as typeof fetch;
    const url = await uploadImage(postProvider, config, "shot.png", bytes, fakeFetch);
    expect(url).toBe("https://cdn/final.png");
    expect(seen.url).toBe("https://img.example.com/pics/shot.png");
    expect(seen.init?.method).toBe("POST");
  });

  it("actually calls the signer for S3 providers", async () => {
    let signed = false;
    const provider = createS3Provider(async (req) => {
      signed = true;
      return { ...req, headers: { ...req.headers, Authorization: "signed" } };
    });
    let auth = "";
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      auth = (init?.headers as Record<string, string>)?.Authorization ?? "";
      return { ok: true, status: 200, text: async () => "" } as Response;
    }) as typeof fetch;
    const url = await uploadImage(provider, config, "shot.png", bytes, fakeFetch, {
      username: "AKIA...",
      secret: "secret",
    });
    expect(signed).toBe(true);
    expect(auth).toBe("signed");
    expect(url).toBe("https://img.example.com/pics/shot.png");
  });

  it("refuses S3 upload without credentials", async () => {
    const provider = createS3Provider(async (req) => req);
    const fakeFetch = (async () => ({
      ok: true,
      status: 200,
      text: async () => "",
    })) as unknown as typeof fetch;
    await expect(uploadImage(provider, config, "a.png", bytes, fakeFetch)).rejects.toThrow(
      "credentials",
    );
  });
});

describe("normalizeImageHost (local rule)", () => {
  it("accepts the local provider and the autoUpload switch", () => {
    const out = normalizeImageHost({ kind: "local", enabled: true, autoUpload: false });
    expect(out.kind).toBe("local");
    expect(out.autoUpload).toBe(false);
  });

  it("defaults autoUpload to true", () => {
    expect(normalizeImageHost({ enabled: true }).autoUpload).toBe(true);
  });
});

describe("uploadViaLocalService", () => {
  function fakeFetch(body: string, ok = true): typeof fetch {
    return (async (url: string, init?: RequestInit) => ({
      ok,
      status: ok ? 200 : 500,
      text: async () => body,
      url,
      init,
    })) as unknown as typeof fetch;
  }

  it("posts a path list and returns the first URL", async () => {
    let seen: RequestInit | undefined;
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      seen = init;
      return {
        ok: true,
        text: async () => '{"success":true,"result":["https://cdn.test/a.png"]}',
      };
    }) as unknown as typeof fetch;
    const url = await uploadViaLocalService("/tmp/a.png", "", fetchImpl);
    expect(url).toBe("https://cdn.test/a.png");
    expect(JSON.parse(String(seen?.body))).toEqual({ list: ["/tmp/a.png"] });
  });

  it("rejects failure responses and unsafe URLs", async () => {
    await expect(
      uploadViaLocalService("/tmp/a.png", "http://x", fakeFetch('{"success":false}')),
    ).rejects.toThrow();
    await expect(
      uploadViaLocalService("/tmp/a.png", "http://x", fakeFetch('{"result":["javascript:x"]}')),
    ).rejects.toThrow();
    await expect(
      uploadViaLocalService("/tmp/a.png", "http://x", fakeFetch("oops", false)),
    ).rejects.toThrow();
  });
});
