import { describe, expect, it } from "vitest";
import { fitWidth, imageSize, pxToCm, pxToEmu } from "./image-size";

/** Minimal PNG header: signature + IHDR length/type + width/height. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  // IHDR chunk length (13) at 8, type at 12
  bytes.set([0, 0, 0, 13], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const writeU32 = (offset: number, value: number) => {
    bytes[offset] = (value >>> 24) & 0xff;
    bytes[offset + 1] = (value >>> 16) & 0xff;
    bytes[offset + 2] = (value >>> 8) & 0xff;
    bytes[offset + 3] = value & 0xff;
  };
  writeU32(16, width);
  writeU32(20, height);
  return bytes;
}

function gif(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(13);
  "GIF89a".split("").forEach((ch, i) => (bytes[i] = ch.charCodeAt(0)));
  bytes[6] = width & 0xff;
  bytes[7] = (width >> 8) & 0xff;
  bytes[8] = height & 0xff;
  bytes[9] = (height >> 8) & 0xff;
  return bytes;
}

function jpeg(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(20);
  bytes.set([0xff, 0xd8], 0);
  // SOF0 marker with a 17-byte payload: length(2) precision(1) height(2) width(2)
  bytes.set([0xff, 0xc0], 2);
  bytes[4] = 0;
  bytes[5] = 17;
  bytes[6] = 8;
  bytes[7] = (height >> 8) & 0xff;
  bytes[8] = height & 0xff;
  bytes[9] = (width >> 8) & 0xff;
  bytes[10] = width & 0xff;
  return bytes;
}

function webp(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(40);
  "RIFF".split("").forEach((ch, i) => (bytes[i] = ch.charCodeAt(0)));
  "WEBP".split("").forEach((ch, i) => (bytes[8 + i] = ch.charCodeAt(0)));
  "VP8X".split("").forEach((ch, i) => (bytes[12 + i] = ch.charCodeAt(0)));
  const writeU24 = (offset: number, value: number) => {
    bytes[offset] = (value - 1) & 0xff;
    bytes[offset + 1] = ((value - 1) >> 8) & 0xff;
    bytes[offset + 2] = ((value - 1) >> 16) & 0xff;
  };
  writeU24(24, width);
  writeU24(27, height);
  return bytes;
}

describe("imageSize", () => {
  it("reads PNG width/height from IHDR", () => {
    expect(imageSize(png(1200, 800))).toEqual({ width: 1200, height: 800 });
  });

  it("reads GIF dimensions (little-endian)", () => {
    expect(imageSize(gif(320, 240))).toEqual({ width: 320, height: 240 });
  });

  it("skips JPEG segments until the frame header", () => {
    expect(imageSize(jpeg(640, 480))).toEqual({ width: 640, height: 480 });
  });

  it("reads extended WebP canvas size", () => {
    expect(imageSize(webp(900, 600))).toEqual({ width: 900, height: 600 });
  });

  it("returns null for unknown or truncated data", () => {
    expect(imageSize(new Uint8Array(0))).toBeNull();
    expect(imageSize(new TextEncoder().encode("not an image at all"))).toBeNull();
    expect(imageSize(new Uint8Array([0x89, 0x50]))).toBeNull();
  });
});

describe("unit conversion", () => {
  it("converts pixels to EMU at 96 DPI", () => {
    expect(pxToEmu(96)).toBe(914400);
    expect(pxToEmu(0)).toBe(0);
  });

  it("converts pixels to centimetres", () => {
    expect(pxToCm(96)).toBe(2.54);
    expect(pxToCm(378)).toBe(10);
  });

  it("fits a size into a width without distorting it", () => {
    expect(fitWidth({ width: 1200, height: 600 }, 600)).toEqual({ width: 600, height: 300 });
    // Already narrow enough: untouched
    expect(fitWidth({ width: 400, height: 200 }, 600)).toEqual({ width: 400, height: 200 });
  });
});
