/**
 * Image host interface layer (C8).
 *
 * No concrete third-party service is wired in: this module defines the
 * provider contract and the *pure* parts of two common HTTP upload shapes —
 * S3-compatible presigned PUT and custom binary POST. The network call is
 * injected as `fetch`, so everything except transport is unit-testable in
 * Node with no network.
 *
 * Credentials never live in Settings: the caller resolves them from a
 * CredentialStore (see core/vfs/credentials) and passes them at upload time.
 * That keeps secrets out of browser storage-backed settings snapshots.
 */

export type ImageHostKind = "s3" | "post" | "local";

/** Default endpoint for the local HTTP JSON upload service (a common picture-bed convention). */
export const LOCAL_UPLOAD_ENDPOINT = "http://127.0.0.1:36677/upload";

export interface ImageHostSettings {
  /** Master switch. Off = images keep going to the local asset folder. */
  enabled: boolean;
  /** Global rule: upload automatically on paste/drop, or only on an explicit upload action. */
  autoUpload: boolean;
  kind: ImageHostKind;
  /** Service root, e.g. `https://img.example.com` or an S3 endpoint. */
  endpoint: string;
  /** S3 bucket, or an optional path prefix for custom POST. */
  bucket: string;
  /**
   * Template for the public URL written into Markdown. Placeholders:
   * `{host}`, `{bucket}`, `{name}`. Empty = endpoint + bucket + name.
   */
  urlTemplate: string;
  /** Extra headers for custom POST (JSON object text, parsed at upload time). */
  headersJson: string;
}

export const DEFAULT_IMAGE_HOST: ImageHostSettings = {
  enabled: false,
  autoUpload: true,
  kind: "post",
  endpoint: "",
  bucket: "",
  urlTemplate: "",
  headersJson: "",
};

/** Normalize untrusted stored values into a usable config. */
export function normalizeImageHost(raw: unknown): ImageHostSettings {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const str = (key: keyof ImageHostSettings, max: number) =>
    typeof input[key] === "string" ? (input[key] as string).slice(0, max) : "";
  return {
    enabled: input.enabled === true,
    autoUpload: input.autoUpload !== false,
    kind: input.kind === "s3" ? "s3" : input.kind === "local" ? "local" : "post",
    endpoint: str("endpoint", 500).trim(),
    bucket: str("bucket", 200).trim(),
    urlTemplate: str("urlTemplate", 500),
    headersJson: str("headersJson", 2000),
  };
}

export interface UploadRequest {
  method: "PUT" | "POST";
  url: string;
  headers: Record<string, string>;
  body: Uint8Array;
}

/** A response shape narrow enough to mock but compatible with the fetch API. */
export interface UploadResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export interface ImageHostProvider {
  readonly kind: ImageHostKind;
  /** Build the request without performing it — pure, so it can be tested. */
  buildRequest(name: string, bytes: Uint8Array, config: ImageHostSettings): UploadRequest;
  /**
   * Optional async signing step (S3 SigV4). The host adapter supplies the real
   * Web Crypto implementation; secrets arrive through `credential`.
   */
  signRequest?(
    request: UploadRequest,
    credential: { username: string; secret: string },
  ): Promise<UploadRequest>;
  /** Turn a successful response into the public URL. */
  resolveUrl(
    response: UploadResponse,
    request: UploadRequest,
    config: ImageHostSettings,
  ): Promise<string>;
}

/** Replace `{host}` / `{bucket}` / `{name}` in a URL template. */
export function fillUrlTemplate(
  template: string,
  parts: { host: string; bucket: string; name: string },
): string {
  return template
    .replaceAll("{host}", parts.host)
    .replaceAll("{bucket}", parts.bucket)
    .replaceAll("{name}", parts.name);
}

/** Default public URL when no template is configured. */
export function deriveUrl(config: ImageHostSettings, name: string): string {
  const host = config.endpoint.replace(/\/+$/, "");
  const bucket = config.bucket.replace(/^\/+|\/+$/g, "");
  const path = bucket ? `${bucket}/${name}` : name;
  return `${host}/${path}`;
}

function joinPath(config: ImageHostSettings, name: string): string {
  const base = config.endpoint.replace(/\/+$/, "");
  const bucket = config.bucket.replace(/^\/+|\/+$/g, "");
  const safeName = name.replace(/^\/+/, "");
  return bucket ? `${base}/${bucket}/${safeName}` : `${base}/${safeName}`;
}

/** Extract the object name from a built request URL. */
export function objectNameOf(request: UploadRequest): string {
  const clean = request.url.split("?")[0];
  return clean.split("/").pop() ?? "";
}

/** Parse extra headers; invalid JSON is ignored rather than breaking upload. */
export function parseExtraHeaders(json: string): Record<string, string> {
  if (!json.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && key.trim()) out[key.trim()] = value;
    }
    return out;
  } catch {
    return {};
  }
}

/** Custom POST provider: binary body, extra headers from settings. */
export const postProvider: ImageHostProvider = {
  kind: "post",
  buildRequest(name, bytes, config) {
    return {
      method: "POST",
      url: joinPath(config, name),
      headers: {
        "Content-Type": "application/octet-stream",
        ...parseExtraHeaders(config.headersJson),
      },
      body: bytes,
    };
  },
  async resolveUrl(response, request, config) {
    if (!response.ok) throw new Error(`Image host returned ${response.status}`);
    const text = (await response.text()).trim();
    if (!text) return deriveUrl(config, objectNameOf(request));
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object") {
        const obj = parsed as Record<string, unknown>;
        const candidate = obj.url ?? obj.location ?? obj.publicUrl;
        if (typeof candidate === "string" && candidate) return candidate;
      }
    } catch {
      // Plain-text body: treat it as the URL itself below
    }
    return text;
  },
};

/**
 * Signer contract for S3-compatible services. The host adapter implements
 * SigV4 with Web Crypto; secrets are passed in, never stored by the provider.
 */
export type Signer = (
  request: UploadRequest,
  credential: { username: string; secret: string },
) => Promise<UploadRequest>;

export function createS3Provider(signer: Signer): ImageHostProvider {
  return {
    kind: "s3",
    buildRequest(name, bytes, config) {
      return {
        method: "PUT",
        url: joinPath(config, name),
        headers: { "Content-Type": "application/octet-stream" },
        body: bytes,
      };
    },
    signRequest: signer,
    async resolveUrl(response, request, config) {
      if (!response.ok) throw new Error(`Image host returned ${response.status}`);
      const name = objectNameOf(request);
      return config.urlTemplate
        ? fillUrlTemplate(config.urlTemplate, {
            host: config.endpoint,
            bucket: config.bucket,
            name,
          })
        : deriveUrl(config, name);
    },
  };
}

/** Execute an upload with an injected fetch and optional credential. */
export async function uploadImage(
  provider: ImageHostProvider,
  config: ImageHostSettings,
  name: string,
  bytes: Uint8Array,
  fetchImpl: typeof fetch,
  credential?: { username: string; secret: string },
): Promise<string> {
  let request = provider.buildRequest(name, bytes, config);
  if (provider.signRequest) {
    if (!credential) throw new Error("Image host requires credentials");
    request = await provider.signRequest(request, credential);
  }
  const response = await fetchImpl(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body as BodyInit,
  });
  return provider.resolveUrl(response, request, config);
}

/**
 * Local HTTP JSON picture-bed service: receive an absolute file path list, return URLs.
 * The file must already exist on disk, so this provider is desktop-only; the caller
 * writes the bytes to a temporary asset before invoking it.
 */
export async function uploadViaLocalService(
  filePath: string,
  endpoint: string,
  fetchImpl: typeof fetch,
): Promise<string> {
  const url = endpoint.trim() || LOCAL_UPLOAD_ENDPOINT;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ list: [filePath] }),
  });
  if (!response.ok) throw new Error(`Image host returned ${response.status}`);
  const text = (await response.text()).trim();
  if (!text) throw new Error("Image host returned an empty response");
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object") throw new Error("Invalid image host response");
  const obj = parsed as Record<string, unknown>;
  if (obj.success === false) {
    throw new Error(typeof obj.message === "string" ? obj.message : "Image upload failed");
  }
  const result = Array.isArray(obj.result) ? obj.result : null;
  const candidate = (result?.[0] ?? obj.url ?? obj.location ?? obj.publicUrl) as unknown;
  if (typeof candidate !== "string" || !/^https?:\/\//i.test(candidate)) {
    throw new Error("Image host did not return a URL");
  }
  return candidate;
}
