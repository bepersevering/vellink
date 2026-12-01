import { describe, expect, it } from "vitest";
import { parseMarkdown } from "./parser/markdown";
import { buildPMView } from "./view/mapping";
import {
  ZOOM_STEPS,
  clampOffset,
  collectImages,
  findImageIndex,
  stepIndex,
  zoomLabel,
  zoomStep,
} from "./lightbox";

function docFor(source: string) {
  return buildPMView(parseMarkdown({ source }).ir).doc;
}

describe("collectImages", () => {
  it("lists every image in document order with its alt text", () => {
    const doc = docFor("![one](a.png)\n\ntext\n\n![two](b.png)");
    expect(collectImages(doc)).toEqual([
      { src: "a.png", alt: "one" },
      { src: "b.png", alt: "two" },
    ]);
  });

  it("walks into lists and quotes", () => {
    const doc = docFor("> ![quoted](q.png)\n\n- ![listed](l.png)");
    expect(collectImages(doc).map((image) => image.src)).toEqual(["q.png", "l.png"]);
  });

  it("keeps duplicates, since the same file can appear twice", () => {
    const doc = docFor("![a](same.png)\n\n![b](same.png)");
    expect(collectImages(doc)).toHaveLength(2);
  });

  it("returns an empty list for a document without images", () => {
    expect(collectImages(docFor("# nothing here"))).toEqual([]);
  });
});

describe("findImageIndex", () => {
  const images = [
    { src: "a.png", alt: "" },
    { src: "b.png", alt: "" },
  ];

  it("finds the first match and reports misses as -1", () => {
    expect(findImageIndex(images, "b.png")).toBe(1);
    expect(findImageIndex(images, "missing.png")).toBe(-1);
  });
});

describe("stepIndex", () => {
  it("wraps around in both directions", () => {
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(1, 1, 3)).toBe(1 + 1);
  });

  it("stays at zero for an empty gallery", () => {
    expect(stepIndex(0, 1, 0)).toBe(0);
  });
});

describe("zoom", () => {
  it("steps up and down the ladder without drifting", () => {
    expect(zoomStep(1, 1)).toBe(1.25);
    expect(zoomStep(1, -1)).toBe(0.75);
    // A wheel gesture can land between stops; the next press must still advance
    expect(zoomStep(1.1, 1)).toBe(1.25);
    expect(zoomStep(1.1, -1)).toBe(1);
  });

  it("clamps at both ends of the ladder", () => {
    expect(zoomStep(ZOOM_STEPS[ZOOM_STEPS.length - 1], 1)).toBe(ZOOM_STEPS[ZOOM_STEPS.length - 1]);
    expect(zoomStep(ZOOM_STEPS[0], -1)).toBe(ZOOM_STEPS[0]);
  });

  it("labels the scale as a whole percentage", () => {
    expect(zoomLabel(1)).toBe("100%");
    expect(zoomLabel(0.25)).toBe("25%");
    expect(zoomLabel(1.25)).toBe("125%");
  });
});

describe("clampOffset", () => {
  const base = { width: 400, height: 300 };
  const viewport = { width: 800, height: 600 };

  it("locks panning while the image fits", () => {
    expect(clampOffset({ x: 120, y: -90 }, base, 1, viewport)).toEqual({ x: 0, y: 0 });
  });

  it("allows panning only across the overflow once scaled up", () => {
    // 400*2 - 800 = 0 → still locked horizontally, 300*2 - 600 = 0 vertically
    expect(clampOffset({ x: 50, y: 50 }, base, 2, viewport)).toEqual({ x: 0, y: 0 });
    // 400*3 - 800 = 400 → ±200
    expect(clampOffset({ x: 900, y: -900 }, base, 3, viewport)).toEqual({ x: 200, y: -150 });
  });
});
