import { describe, expect, it } from "vitest";
import { createZip, type ZipEntry } from "../export/zip";
import { inspectPluginPackage, PACKAGE_LIMITS, PluginPackageError, readZip } from "./package";

const manifest = {
  id: "sample-addon",
  name: "Sample Addon",
  version: "1.0.0",
  entry: "index.js",
  permissions: ["storage", "documents:read"],
  contributes: {
    settings: [
      {
        key: "sample-addon.density",
        title: "Density",
        type: "select",
        default: "cozy",
        options: [
          { value: "cozy", label: "Cozy" },
          { value: "dense", label: "Dense" },
        ],
      },
    ],
  },
};

const pluginSource = `export default { commands: { ping: () => true } };`;

async function bundle(entries: ZipEntry[]): Promise<Uint8Array> {
  return createZip(entries);
}

async function normalBundle(overrides: Partial<typeof manifest> = {}): Promise<Uint8Array> {
  return bundle([
    {
      name: "manifest.json",
      data: new TextEncoder().encode(JSON.stringify({ ...manifest, ...overrides })),
    },
    { name: "index.js", data: new TextEncoder().encode(pluginSource) },
  ]);
}

describe("plugin package reader", () => {
  it("reads a stored ZIP and validates the manifest", async () => {
    const pkg = await inspectPluginPackage(await normalBundle());
    expect(pkg.manifest.id).toBe("sample-addon");
    expect(pkg.entry).toBe(pluginSource);
    expect(pkg.files.map((f) => f.path)).toEqual(["manifest.json", "index.js"]);
  });

  it("rejects missing manifest, missing entry and non-ESM entry", async () => {
    await expect(
      inspectPluginPackage(
        await bundle([{ name: "index.js", data: new TextEncoder().encode("x") }]),
      ),
    ).rejects.toThrow(/manifest.json/);
    await expect(
      inspectPluginPackage(
        await bundle([
          { name: "manifest.json", data: new TextEncoder().encode(JSON.stringify(manifest)) },
        ]),
      ),
    ).rejects.toThrow(/entry file/);
    await expect(inspectPluginPackage(await normalBundle({ entry: "index.txt" }))).rejects.toThrow(
      /ESM/,
    );
  });

  it("requires the storage permission when settings are declared", async () => {
    await expect(
      inspectPluginPackage(await normalBundle({ permissions: ["documents:read"] })),
    ).rejects.toThrow(/storage permission/);
  });

  it("rejects traversal, absolute and backslash paths", async () => {
    for (const name of ["../evil.js", "/abs.js", "a\\b.js", "./ok/../evil.js"]) {
      await expect(
        readZip(await bundle([{ name, data: new TextEncoder().encode("x") }])),
      ).rejects.toThrow(PluginPackageError);
    }
  });

  it("rejects non-ZIP input and too many entries", async () => {
    await expect(inspectPluginPackage(new Uint8Array([1, 2, 3]))).rejects.toThrow(/not a ZIP/);
    const many: ZipEntry[] = [
      { name: "manifest.json", data: new TextEncoder().encode(JSON.stringify(manifest)) },
    ];
    for (let i = 0; i <= PACKAGE_LIMITS.maxEntries; i += 1)
      many.push({ name: `f${i}.js`, data: new TextEncoder().encode("x") });
    await expect(inspectPluginPackage(await bundle(many))).rejects.toThrow(/too many entries/);
  });
});
