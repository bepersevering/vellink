import { describe, expect, it } from "vitest";
import { normalizeSvg } from "./mermaid-view";

describe("Mermaid SVG normalization", () => {
  const raw =
    '<svg id="m1" width="100%" xmlns="http://www.w3.org/2000/svg" class="flowchart" ' +
    'style="max-width: 168px;" viewBox="4 4 168 152"><style>.m1{fill:#000}</style></svg>';

  it("keeps Mermaid diagrams at container width instead of the 17px icon size", () => {
    const svg = normalizeSvg(raw);
    expect(svg).toContain('width="100%"');
    expect(svg).toContain('height="auto"');
    // Mermaid's inline max-width is the reason a stylesheet override never took effect.
    expect(svg).not.toContain("max-width: 168px");
    expect(svg).toContain("aspect-ratio:");
    // The app's global svg rule sets width:17px; the inline style must win.
    expect(svg).toContain("display:block");
  });

  it("uses viewBox width/height, not height/width, for the aspect ratio", () => {
    // viewBox 4 4 168 152 → 168/152 ≈ 1.1053 (wide diagram, not a tall one).
    expect(normalizeSvg(raw)).toContain("aspect-ratio:1.1053");
  });

  it("handles comma-separated and negative viewBox values without NaN", () => {
    const svg = normalizeSvg('<svg viewBox="-4,-4, 200, 100"><style>.x{fill:red}</style></svg>');
    expect(svg).toContain("aspect-ratio:2.0000");
    expect(svg).not.toContain("NaN");
  });

  it("falls back to a square ratio when no viewBox is present", () => {
    expect(normalizeSvg("<svg></svg>")).toContain("aspect-ratio:1.0000");
  });

  it("preserves the SVG body and inner styles", () => {
    const svg = normalizeSvg(raw);
    expect(svg).toContain("<style>.m1{fill:#000}</style>");
    expect(svg).toContain('class="flowchart"');
  });
});
