/**
 * Geometry for the image annotator. Pure data so the drawing rules can be tested
 * without a canvas; the React layer only turns these values into strokes.
 */

export type AnnotateTool = "pen" | "arrow" | "text";

export interface Point {
  x: number;
  y: number;
}

export interface PenStroke {
  kind: "pen";
  color: string;
  width: number;
  points: readonly Point[];
}

export interface ArrowStroke {
  kind: "arrow";
  color: string;
  width: number;
  from: Point;
  to: Point;
}

export interface TextStroke {
  kind: "text";
  color: string;
  size: number;
  at: Point;
  text: string;
}

export type AnnotateStroke = PenStroke | ArrowStroke | TextStroke;

/** Arrow head: two segments rotated ±(pi/7) from the shaft. */
export function arrowHead(from: Point, to: Point, length = 14): [Point, Point] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const angle = Math.atan2(dy, dx);
  const spread = Math.PI / 7;
  const back = (direction: number): Point => ({
    x: to.x - length * Math.cos(angle + direction),
    y: to.y - length * Math.sin(angle + direction),
  });
  return [back(spread), back(-spread)];
}

/** Bounding box of every stroke, clamped to the image. Returns null when there is nothing. */
export function annotateBounds(
  strokes: readonly AnnotateStroke[],
  image: { width: number; height: number },
): { x: number; y: number; width: number; height: number } | null {
  const xs: number[] = [];
  const ys: number[] = [];
  const push = (p: Point) => {
    xs.push(p.x);
    ys.push(p.y);
  };
  for (const stroke of strokes) {
    if (stroke.kind === "pen") stroke.points.forEach(push);
    else if (stroke.kind === "arrow") {
      push(stroke.from);
      push(stroke.to);
    } else {
      const width = stroke.text.length * stroke.size * 0.6;
      push(stroke.at);
      push({ x: stroke.at.x + width, y: stroke.at.y + stroke.size });
    }
  }
  if (xs.length === 0) return null;
  const x0 = Math.max(0, Math.floor(Math.min(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const x1 = Math.min(image.width, Math.ceil(Math.max(...xs)));
  const y1 = Math.min(image.height, Math.ceil(Math.max(...ys)));
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Next colour in the palette, wrapping around. */
export function nextColor(colors: readonly string[], current: string): string {
  const at = colors.indexOf(current);
  return colors[(at + 1) % colors.length] ?? colors[0] ?? "#e5484d";
}
