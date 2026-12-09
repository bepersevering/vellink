import { beforeAll, describe, expect, it } from "vitest";
import { packageDigest, signPluginPackage, verifyPluginSignature } from "./signature";

let privateKey: CryptoKey;
let publicKey: CryptoKey;
let publicRaw: string;

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  privateKey = pair.privateKey;
  publicKey = pair.publicKey;
  const raw = await crypto.subtle.exportKey("raw", publicKey);
  let binary = "";
  for (const byte of new Uint8Array(raw)) binary += String.fromCharCode(byte);
  publicRaw = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
});

const pkg = () => ({
  manifest: { id: "demo-plugin", name: "Demo", version: "1.0.0", entry: "index.js" },
  files: [{ path: "index.js", code: "export default {};" }],
});

describe("plugin signatures", () => {
  it("verifies a correctly signed package", async () => {
    const signed = await signPluginPackage(pkg(), { signer: "official", privateKey });
    await expect(
      verifyPluginSignature(signed, { trustedKeys: { official: publicKey } }),
    ).resolves.toBeUndefined();
  });

  it("accepts imported raw public keys", async () => {
    const signed = await signPluginPackage(pkg(), { signer: "community", privateKey });
    await expect(
      verifyPluginSignature(signed, { trustedKeys: { community: publicRaw } }),
    ).resolves.toBeUndefined();
  });

  it("rejects a package signed by an unknown key", async () => {
    const signed = await signPluginPackage(pkg(), { signer: "stranger", privateKey });
    await expect(
      verifyPluginSignature(signed, { trustedKeys: { official: publicKey } }),
    ).rejects.toThrow(/untrusted/);
  });

  it("rejects a tampered file", async () => {
    const signed = await signPluginPackage(pkg(), { signer: "official", privateKey });
    const tampered = {
      ...signed,
      files: [{ path: "index.js", code: "export default { evil: true };" }],
    };
    await expect(
      verifyPluginSignature(tampered, { trustedKeys: { official: publicKey } }),
    ).rejects.toThrow(/does not match/);
  });

  it("rejects a tampered manifest", async () => {
    const signed = await signPluginPackage(pkg(), { signer: "official", privateKey });
    const tampered = {
      ...signed,
      manifest: { ...signed.manifest, name: "Different" },
    };
    await expect(
      verifyPluginSignature(tampered, { trustedKeys: { official: publicKey } }),
    ).rejects.toThrow(/does not match/);
  });

  it("rejects unsigned packages in strict mode but allows them when opted in", async () => {
    await expect(verifyPluginSignature(pkg(), { trustedKeys: {} })).rejects.toThrow(/unsigned/);
    await expect(
      verifyPluginSignature(pkg(), { trustedKeys: {}, allowUnsigned: true }),
    ).resolves.toBeUndefined();
  });

  it("uses a stable digest regardless of file order", async () => {
    const a = {
      manifest: pkg().manifest,
      files: [
        { path: "a.js", code: "A" },
        { path: "b.js", code: "B" },
      ],
    };
    const b = { manifest: pkg().manifest, files: [...a.files].reverse() };
    expect(await packageDigest(a)).toBe(await packageDigest(b));
  });

  it("ignores an existing signature when computing the digest", async () => {
    const base = pkg();
    const withSignature = {
      ...base,
      manifest: { ...base.manifest, signature: { signer: "x", value: "y" } },
    };
    expect(await packageDigest(base)).toBe(await packageDigest(withSignature));
  });
});
