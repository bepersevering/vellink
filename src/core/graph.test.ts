/** G17 contracts: canonicalisation, bounded BFS, radial layout and unresolved handling. */
import { describe, expect, it } from "vitest";
import { buildLinkIndex, type LinkDoc } from "./links";
import {
  buildGraph,
  canonicaliser,
  graphEdges,
  localNeighbourhood,
  radialLayout,
  type GraphDoc,
} from "./graph";

const docs: LinkDoc[] = [
  { id: "a", title: "Alpha", source: "[[Beta]] [[Gamma]] [[Missing]]" },
  { id: "b", title: "Beta", source: "[[Alpha]] [[Delta]]" },
  { id: "c", title: "Gamma", source: "[[Alpha]]" },
  { id: "d", title: "Delta", source: "[[Beta]]" },
];
const graphDocs: GraphDoc[] = docs.map(({ id, title }) => ({ id, title }));
const index = buildLinkIndex(docs);

describe("local relationship graph", () => {
  it("canonicalises link targets from titles to ids", () => {
    const canonical = canonicaliser(graphDocs);
    expect(canonical("beta")).toBe("b");
    expect(canonical("ALPHA")).toBe("a");
    expect(canonical("b")).toBe("b");
    expect(canonical("missing")).toBe("unresolved:missing");
  });

  it("deduplicates reciprocal links into one edge with both directions", () => {
    const edges = graphEdges(index, canonicaliser(graphDocs));
    const pair = [...edges.values()].find(
      (edge) => [edge.from, edge.to].includes("a") && [edge.from, edge.to].includes("b"),
    );
    expect(pair?.directions.sort()).toEqual(["in", "out"]);
  });

  it("bounds BFS by depth and node count", () => {
    const edges = graphEdges(index, canonicaliser(graphDocs));
    const one = localNeighbourhood(edges, "a", { depth: 1 });
    expect(one.depths.get("a")).toBe(0);
    expect(one.depths.get("b")).toBe(1);
    expect(one.depths.has("d")).toBe(false); // Delta is two hops away
    const two = localNeighbourhood(edges, "a", { depth: 2 });
    expect(two.depths.get("d")).toBe(2);
    const capped = localNeighbourhood(edges, "a", { depth: 3, maxNodes: 2 });
    expect(capped.truncated).toBe(true);
    expect(capped.ids.length).toBeLessThanOrEqual(2);
  });

  it("lays out rings deterministically with focus at the origin", () => {
    const positions = radialLayout(
      new Map([
        ["a", 0],
        ["b", 1],
        ["c", 1],
        ["d", 2],
      ]),
      "a",
    );
    expect(positions.get("a")).toEqual({ x: 0, y: 0 });
    expect(positions.get("b")?.x).toBeCloseTo(0);
    expect(Math.hypot(positions.get("b")!.x, positions.get("b")!.y)).toBeCloseTo(1);
    expect(Math.hypot(positions.get("d")!.x, positions.get("d")!.y)).toBeCloseTo(2);
  });

  it("builds a view with real titles, unresolved leaves and an optional filter", () => {
    const view = buildGraph(index, "a", graphDocs, { depth: 1 });
    expect(view.nodes.find((node) => node.id === "b")?.title).toBe("Beta");
    expect(view.nodes.find((node) => node.id === "unresolved:missing")?.unresolved).toBe(true);
    expect(view.edges.some((edge) => edge.to === "unresolved:missing")).toBe(true);
    const filtered = buildGraph(index, "a", graphDocs, { depth: 1, hideUnresolved: true });
    expect(filtered.nodes.some((node) => node.unresolved)).toBe(false);
    expect(filtered.edges.some((edge) => edge.to.startsWith("unresolved:"))).toBe(false);
  });
});
