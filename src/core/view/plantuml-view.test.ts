import { inflateRawSync } from "node:zlib";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLANTUML_SERVER,
  encodePlantUml,
  encodePlantUmlHex,
  normalizePlantUmlServer,
  plantUmlImageUrl,
  renderPlantUmlInto,
} from "./plantuml-view";

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";

/** Reverse of PlantUML's base64 variant, so the test independently verifies the encoding. */
function decodeToRawDeflate(encoded: string): Buffer {
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i += 4) {
    const c1 = ALPHABET.indexOf(encoded[i]);
    const c2 = ALPHABET.indexOf(encoded[i + 1]);
    const c3 = ALPHABET.indexOf(encoded[i + 2]);
    const c4 = ALPHABET.indexOf(encoded[i + 3]);
    expect([c1, c2, c3, c4].every((v) => v >= 0)).toBe(true);
    bytes.push((c1 << 2) | (c2 >> 4), ((c2 & 0xf) << 4) | (c3 >> 2), ((c3 & 0x3) << 6) | c4);
  }
  return Buffer.from(bytes);
}

describe("PlantUML encoding", () => {
  it("UTF-8 → raw deflate → PlantUML base64 round-trips the source", async () => {
    const source =
      "@startuml\nAlice -> Bob: Authentication Request\nBob --> Alice: Authentication Response\n@enduml\n";
    const encoded = await encodePlantUml(source);
    expect(encoded).toMatch(/^[0-9A-Za-z_-]+$/);
    expect(inflateRawSync(decodeToRawDeflate(encoded)).toString("utf8")).toBe(source);
  });

  it("keeps CJK text intact through the encoding", async () => {
    const source = "@startuml\n用户 -> 系统 : 登录请求\n@enduml";
    const encoded = await encodePlantUml(source);
    expect(inflateRawSync(decodeToRawDeflate(encoded)).toString("utf8")).toBe(source);
  });

  it("hex fallback follows PlantUML's documented ~h format", () => {
    const source = "@startuml\nAlice->Bob : I am using hex\n@enduml";
    expect(encodePlantUmlHex(source)).toBe(
      "~h407374617274756d6c0a416c6963652d3e426f62203a204920616d207573696e67206865780a40656e64756d6c",
    );
  });
});

describe("PlantUML image rendering primitive", () => {
  /** linkedom's Image doesn't fire load events, so stub the global one to control success/failure. */
  function setupHost(fail: boolean): HTMLElement {
    const { document } = parseHTML('<div id="host"></div>');
    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => (fail ? this.onerror?.() : this.onload?.()));
      }
    }
    (globalThis as unknown as { Image: unknown }).Image = FakeImage;
    return document.getElementById("host") as unknown as HTMLElement;
  }

  it("fills a placeholder with the diagram image", async () => {
    const host = setupHost(false);
    await renderPlantUmlInto(host, "@startuml\nA -> B\n@enduml", DEFAULT_PLANTUML_SERVER);
    expect(host.querySelector("img")?.getAttribute("src")).toContain("/svg/");
  });

  it("throws when the diagram server fails, so the generic layer can show source", async () => {
    const host = setupHost(true);
    await expect(
      renderPlantUmlInto(host, "@startuml\nA -> B\n@enduml", DEFAULT_PLANTUML_SERVER),
    ).rejects.toThrow();
  });
});

describe("PlantUML server settings", () => {
  it("falls back to the public server for empty, malformed or unsafe URLs", () => {
    expect(normalizePlantUmlServer("")).toBe(DEFAULT_PLANTUML_SERVER);
    expect(normalizePlantUmlServer("not a url")).toBe(DEFAULT_PLANTUML_SERVER);
    expect(normalizePlantUmlServer("javascript:alert(1)")).toBe(DEFAULT_PLANTUML_SERVER);
    expect(normalizePlantUmlServer("https://user:pass@example.com/plantuml")).toBe(
      DEFAULT_PLANTUML_SERVER,
    );
  });

  it("accepts self-hosted servers and normalizes trailing slash / query / hash", () => {
    expect(normalizePlantUmlServer("  http://192.168.1.9:8080/plantuml/?x=1#y  ")).toBe(
      "http://192.168.1.9:8080/plantuml",
    );
    expect(plantUmlImageUrl("", "ABC123")).toBe(`${DEFAULT_PLANTUML_SERVER}/svg/ABC123`);
    expect(plantUmlImageUrl("https://example.com/plantuml/", "ABC123")).toBe(
      "https://example.com/plantuml/svg/ABC123",
    );
  });
});

describe("PlantUML image load deadline", () => {
  it("exports a generous timeout so slow networks are not cut off", async () => {
    const { PLANTUML_IMAGE_TIMEOUT_MS } = await import("./plantuml-view");
    expect(PLANTUML_IMAGE_TIMEOUT_MS).toBeGreaterThanOrEqual(10_000);
    expect(PLANTUML_IMAGE_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
  });
});
