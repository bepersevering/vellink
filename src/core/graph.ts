/**
 * Local relationship graph (G17).
 *
 * A whole-library graph of thousands of notes is unreadable. This module builds a *local* graph
 * around one note: BFS over wiki links up to a bounded depth, then a deterministic radial layout.
 * It is pure — no DOM, no React — so traversal and layout are unit-testable and the UI only maps
 * coordinates to SVG nodes.
 *
 * Key detail: wiki-link targets are written as titles, while the link index is keyed by document
 * id. Every target is canonicalised through a title→id alias map first; unresolved targets get a
 * stable `unresolved:<title>` id so they can still be drawn as leaves.
 */

import type { LinkIndex } from "./links";

export interface GraphNode {
  id: string;
  title: string;
  depth: number;
  x: number;
  y: number;
  /** True for the note the graph is centred on. */
  focus: boolean;
  /** True when the title has no backing document (unresolved wiki link). */
  unresolved: boolean;
}

export interface GraphEdge {
  from: string;
  to: string;
  directions: Array<"out" | "in">;
}

export interface GraphView {
  nodes: GraphNode[];
  edges: GraphEdge[];
  truncated: boolean;
}

export interface GraphDoc {
  id: string;
  title: string;
}

export interface GraphOptions {
  /** BFS depth from the focus note; 1 = direct neighbours, 2 = neighbours of neighbours. */
  depth?: number;
  /** Maximum nodes before traversal stops and `truncated` is set. */
  maxNodes?: number;
  /** Exclude links with no matching document. */
  hideUnresolved?: boolean;
}

const DEFAULTS = { depth: 2, maxNodes: 60, hideUnresolved: false } as const;

const unresolvedId = (title: string) => `unresolved:${title.toLowerCase()}`;

/** Title/id → canonical node id. Titles are case-insensitive, matching `buildLinkIndex`. */
export function canonicaliser(docs: readonly GraphDoc[]): (target: string) => string {
  const byTitle = new Map(docs.map((doc) => [doc.title.toLowerCase(), doc.id]));
  const byId = new Set(docs.map((doc) => doc.id));
  return (target) => {
    const text = target.trim();
    if (byId.has(text)) return text;
    return byTitle.get(text.toLowerCase()) ?? unresolvedId(text);
  };
}

function key(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

/** Build an id-keyed adjacency map with deduplicated edges and direction sets. */
export function graphEdges(
  index: LinkIndex,
  canonical: (target: string) => string,
): Map<string, GraphEdge> {
  const edges = new Map<string, GraphEdge>();
  const add = (from: string, to: string, direction: "out" | "in") => {
    if (!from || !to || from === to) return;
    const k = key(from, to);
    const edge = edges.get(k) ?? { from, to, directions: [] };
    if (!edge.directions.includes(direction)) edge.directions.push(direction);
    edges.set(k, edge);
  };
  for (const [fromId, occurrences] of index.outgoing) {
    for (const occurrence of occurrences) {
      // Anchored links carry `[[Note#Heading]]` in `target`; the graph only needs the note.
      add(fromId, canonical(occurrence.docTarget ?? occurrence.target), "out");
    }
  }
  for (const [toId, occurrences] of index.incoming) {
    // The incoming map is already keyed by the resolved target document id; only the source
    // occurrences still carry raw link text that needs canonicalisation.
    for (const occurrence of occurrences) add(canonical(occurrence.fromId), toId, "in");
  }
  return edges;
}

/** BFS from a focus id, returning node ids by depth. */
export function localNeighbourhood(
  edges: ReadonlyMap<string, GraphEdge>,
  focusId: string,
  options: GraphOptions = {},
): { ids: string[]; depths: Map<string, number>; truncated: boolean } {
  const { depth = DEFAULTS.depth, maxNodes = DEFAULTS.maxNodes } = options;
  const neighbours = new Map<string, Set<string>>();
  for (const edge of edges.values()) {
    for (const [from, to] of [
      [edge.from, edge.to],
      [edge.to, edge.from],
    ]) {
      const set = neighbours.get(from) ?? new Set<string>();
      set.add(to);
      neighbours.set(from, set);
    }
  }
  const depths = new Map<string, number>([[focusId, 0]]);
  const queue: string[] = [focusId];
  let truncated = false;
  while (queue.length) {
    const current = queue.shift()!;
    const currentDepth = depths.get(current) ?? 0;
    if (currentDepth >= depth) continue;
    for (const next of neighbours.get(current) ?? []) {
      if (depths.has(next)) continue;
      if (depths.size >= maxNodes) {
        truncated = true;
        break;
      }
      depths.set(next, currentDepth + 1);
      queue.push(next);
    }
  }
  return { ids: [...depths.keys()], depths, truncated };
}

/**
 * Radial layout: depth 1 on a ring of radius 1, depth 2 on a ring of radius 2. Angles start at
 * the top and are distributed evenly per ring, so the same graph always renders identically.
 */
export function radialLayout(
  depths: Map<string, number>,
  centreId: string,
): Map<string, { x: number; y: number }> {
  const byDepth = new Map<number, string[]>();
  for (const [id, d] of depths) {
    if (id === centreId) continue;
    const list = byDepth.get(d) ?? [];
    list.push(id);
    byDepth.set(d, list);
  }
  const positions = new Map<string, { x: number; y: number }>([[centreId, { x: 0, y: 0 }]]);
  for (const [d, ids] of [...byDepth.entries()].sort((a, b) => a[0] - b[0])) {
    const radius = d;
    ids.forEach((id, index) => {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / Math.max(1, ids.length);
      positions.set(id, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
    });
  }
  return positions;
}

/** Compose neighbourhood + layout into one view model for the SVG renderer. */
export function buildGraph(
  index: LinkIndex,
  focusId: string,
  docs: readonly GraphDoc[],
  options: GraphOptions = {},
): GraphView {
  const canonical = canonicaliser(docs);
  const allEdges = graphEdges(index, canonical);
  const { ids, depths, truncated } = localNeighbourhood(allEdges, focusId, options);
  const positions = radialLayout(depths, focusId);
  const titleById = new Map(docs.map((doc) => [doc.id, doc.title]));
  const hide = Boolean(options.hideUnresolved);
  const nodes: GraphNode[] = ids
    .filter((id) => !hide || !id.startsWith("unresolved:"))
    .map((id) => ({
      id,
      title: id.startsWith("unresolved:")
        ? id.slice("unresolved:".length)
        : (titleById.get(id) ?? id),
      depth: depths.get(id) ?? 0,
      x: positions.get(id)?.x ?? 0,
      y: positions.get(id)?.y ?? 0,
      focus: id === focusId,
      unresolved: id.startsWith("unresolved:"),
    }));
  const visible = new Set(nodes.map((node) => node.id));
  const edges = [...allEdges.values()]
    .filter((edge) => visible.has(edge.from) && visible.has(edge.to))
    .map((edge) => ({ from: edge.from, to: edge.to, directions: edge.directions }));
  return { nodes, edges, truncated };
}
