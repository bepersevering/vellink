/**
 * Plugin package signatures.
 *
 * Installation loads executable ESM into the app origin, so a plugin archive is untrusted code.
 * The existing reader caps sizes and validates paths; this module adds provenance: a publisher
 * signs a canonical digest of the manifest and files with Ed25519, and the host verifies it
 * against an explicitly configured set of trusted public keys before any code is imported.
 *
 * No key material is embedded in the product. A package without a signature is accepted only
 * when the caller opts into `allowUnsigned` (development / self-built plugins); the default is
 * strict. Verification failures never fall through to "import anyway".
 */

export interface PluginSignature {
  /** Identifier of the key in the host's trust list. */
  signer: string;
  /** Base64url-encoded Ed25519 signature over the canonical payload digest. */
  value: string;
}

export interface SignablePackage {
  manifest: Record<string, unknown> & { signature?: PluginSignature };
  files: ReadonlyArray<{ path: string; code: string }>;
}

export type KeyMaterial = string | CryptoKey;

const encoder = new TextEncoder();

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** Canonical bytes: stable key order, signature excluded, files sorted by path. */
export function signaturePayload(pkg: SignablePackage): Uint8Array {
  const { signature: _ignored, ...manifest } = pkg.manifest;
  const files = [...pkg.files].sort((a, b) => a.path.localeCompare(b.path));
  const body = JSON.stringify({ manifest, files: files.map((f) => [f.path, f.code]) });
  return encoder.encode(body);
}

/** SHA-256 of the canonical payload, as base64url. */
export async function packageDigest(pkg: SignablePackage): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new Uint8Array(signaturePayload(pkg)) as BufferSource,
  );
  return base64Url(new Uint8Array(digest));
}

async function importKey(material: KeyMaterial, usages: KeyUsage[]): Promise<CryptoKey> {
  if (typeof material !== "string") return material;
  return crypto.subtle.importKey(
    "raw",
    new Uint8Array(fromBase64Url(material)) as BufferSource,
    { name: "Ed25519" },
    false,
    usages,
  );
}

export interface SignOptions {
  signer: string;
  privateKey: KeyMaterial;
  cryptoImpl?: Pick<Crypto, "subtle">;
}

/** Add a signature to a package manifest; useful for publishers and tests. */
export async function signPluginPackage<T extends SignablePackage>(
  pkg: T,
  options: SignOptions,
): Promise<T> {
  const subtle = options.cryptoImpl?.subtle ?? crypto.subtle;
  const key = await importKey(options.privateKey, ["sign"]);
  const digest = await packageDigest(pkg);
  const signature = await subtle.sign(
    { name: "Ed25519" },
    key,
    new Uint8Array(encoder.encode(digest)) as BufferSource,
  );
  return {
    ...pkg,
    manifest: {
      ...pkg.manifest,
      signature: { signer: options.signer, value: base64Url(new Uint8Array(signature)) },
    },
  };
}

export interface VerifyOptions {
  /** signer id → public key (base64url or imported CryptoKey). */
  trustedKeys: Readonly<Record<string, KeyMaterial>>;
  /** Allow self-built unsigned packages; never applies to a broken signature. */
  allowUnsigned?: boolean;
  cryptoImpl?: Pick<Crypto, "subtle">;
}

/** Verify a package; throws with a stable message on failure. */
export async function verifyPluginSignature(
  pkg: SignablePackage,
  options: VerifyOptions,
): Promise<void> {
  const signature = pkg.manifest.signature;
  if (!signature) {
    if (options.allowUnsigned) return;
    throw new Error("plugin package is unsigned");
  }
  const material = options.trustedKeys[signature.signer];
  if (!material) throw new Error(`untrusted plugin signer: ${signature.signer}`);
  const subtle = options.cryptoImpl?.subtle ?? crypto.subtle;
  const key = await importKey(material, ["verify"]);
  const digest = await packageDigest(pkg);
  let valid = false;
  try {
    valid = await subtle.verify(
      { name: "Ed25519" },
      key,
      new Uint8Array(fromBase64Url(signature.value)) as BufferSource,
      new Uint8Array(encoder.encode(digest)) as BufferSource,
    );
  } catch {
    valid = false;
  }
  if (!valid) throw new Error("plugin signature does not match package contents");
}
