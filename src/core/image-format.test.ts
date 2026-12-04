import { describe, expect, it } from "vitest";
import {
  DEFAULT_IMAGE_QUALITY,
  imageExtension,
  imageMime,
  normalizeImageFormat,
  normalizeImageQuality,
} from "./image-format";

describe("image export format", () => {
  it("normalises format aliases and bad values", () => {
    expect(normalizeImageFormat("jpeg")).toBe("jpeg");
    expect(normalizeImageFormat("jpg")).toBe("jpeg");
    expect(normalizeImageFormat("png")).toBe("png");
    expect(normalizeImageFormat("gif")).toBe("png");
    expect(normalizeImageFormat(null)).toBe("png");
  });

  it("maps formats to MIME types and extensions", () => {
    expect(imageMime("png")).toBe("image/png");
    expect(imageMime("jpeg")).toBe("image/jpeg");
    expect(imageExtension("png")).toBe("png");
    expect(imageExtension("jpeg")).toBe("jpg");
  });

  it("clamps quality to 0.5..1", () => {
    expect(normalizeImageQuality(0.2)).toBe(0.5);
    expect(normalizeImageQuality(2)).toBe(1);
    expect(normalizeImageQuality(0.8)).toBe(0.8);
    expect(normalizeImageQuality("0.8")).toBe(DEFAULT_IMAGE_QUALITY);
  });
});
