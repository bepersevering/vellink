import { describe, expect, it } from "vitest";
import { headingPathAt } from "./useBreadcrumbs";

describe("heading breadcrumbs", () => {
  const headings = [
    { label: "Chapter", level: 1, pos: 0 },
    { label: "Section", level: 2, pos: 20 },
    { label: "Detail", level: 3, pos: 40 },
    { label: "Next", level: 2, pos: 60 },
  ];

  it("builds the active path up to the caret", () => {
    expect(headingPathAt(headings, 45).map((c) => c.label)).toEqual([
      "Chapter",
      "Section",
      "Detail",
    ]);
  });

  it("pops deeper levels when a sibling heading starts", () => {
    expect(headingPathAt(headings, 65).map((c) => c.label)).toEqual(["Chapter", "Next"]);
  });

  it("returns nothing before the first heading", () => {
    expect(headingPathAt(headings, -1)).toEqual([]);
  });
});
