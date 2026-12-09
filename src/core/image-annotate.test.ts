import { describe, expect, it } from "vitest";
import { annotateBounds, arrowHead, nextColor, type AnnotateStroke } from "./image-annotate";

describe("image annotation geometry", () => {
  const image = { width: 200, height: 100 };

  it("arrow head branches sit behind the tip", () => {
    const [a, b] = arrowHead({ x: 0, y: 0 }, { x: 100, y: 0 });
    expect(a.x).toBeLessThan(100);
    expect(b.x).toBeLessThan(100);
    expect(a.y).not.toBe(b.y);
  });

  it("bounds clamp strokes to the image", () => {
    const strokes: AnnotateStroke[] = [
      {
        kind: "pen",
        color: "red",
        width: 3,
        points: [
          { x: -10, y: 20 },
          { x: 30, y: 60 },
        ],
      },
      { kind: "arrow", color: "red", width: 2, from: { x: 50, y: 50 }, to: { x: 400, y: 70 } },
    ];
    expect(annotateBounds(strokes, image)).toEqual({ x: 0, y: 20, width: 200, height: 50 });
  });

  it("text extends the box by the rendered width", () => {
    const strokes: AnnotateStroke[] = [
      { kind: "text", color: "red", size: 20, at: { x: 10, y: 10 }, text: "hi" },
    ];
    const box = annotateBounds(strokes, image);
    expect(box?.x).toBe(10);
    expect(box?.width).toBe(24);
  });

  it("no strokes means no bounds", () => {
    expect(annotateBounds([], image)).toBeNull();
  });

  it("colour palette wraps", () => {
    const colors = ["red", "green"];
    expect(nextColor(colors, "green")).toBe("red");
    expect(nextColor(colors, "blue")).toBe("red");
  });
});
