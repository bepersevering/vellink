/** G17 local relationship graph — SVG renderer, no layout logic (that lives in core/graph). */

import { useMemo } from "react";
import { t } from "../i18n";
import type { LinkIndex } from "../core/links";
import { buildGraph } from "../core/graph";
import type { GraphDoc } from "../core/graph";

interface Props {
  index: LinkIndex;
  focusId: string;
  docs: readonly GraphDoc[];
  depth: 1 | 2;
  hideUnresolved: boolean;
  onOpen: (id: string) => void;
}

const SIZE = 260;
const SCALE = 84;

export function GraphView({ index, focusId, docs, depth, hideUnresolved, onOpen }: Props) {
  const graph = useMemo(
    () => buildGraph(index, focusId, docs, { depth, hideUnresolved, maxNodes: 40 }),
    [index, focusId, docs, depth, hideUnresolved],
  );
  if (graph.nodes.length <= 1) return <div className="panel-empty">{t("graph.localEmpty")}</div>;

  return (
    <div className="graph-local">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={t("graph.localTitle")}>
        {graph.edges.map((edge) => {
          const from = graph.nodes.find((n) => n.id === edge.from);
          const to = graph.nodes.find((n) => n.id === edge.to);
          if (!from || !to) return null;
          return (
            <line
              key={`${edge.from}-${edge.to}`}
              x1={SIZE / 2 + from.x * SCALE}
              y1={SIZE / 2 + from.y * SCALE}
              x2={SIZE / 2 + to.x * SCALE}
              y2={SIZE / 2 + to.y * SCALE}
              className={`graph-edge ${edge.directions.length === 2 ? "both" : ""}`}
            />
          );
        })}
        {graph.nodes.map((node) => (
          <g
            key={node.id}
            className={`graph-node d${node.depth} ${node.focus ? "focus" : ""} ${node.unresolved ? "unresolved" : ""}`}
            onClick={() => !node.unresolved && onOpen(node.id)}
            role={node.unresolved ? undefined : "button"}
            tabIndex={node.unresolved ? undefined : 0}
            onKeyDown={(event) => {
              if (!node.unresolved && (event.key === "Enter" || event.key === " ")) onOpen(node.id);
            }}
          >
            <circle
              cx={SIZE / 2 + node.x * SCALE}
              cy={SIZE / 2 + node.y * SCALE}
              r={node.focus ? 9 : 6}
            />
            <text
              x={SIZE / 2 + node.x * SCALE}
              y={SIZE / 2 + node.y * SCALE + 16}
              textAnchor="middle"
            >
              {node.title.length > 14 ? `${node.title.slice(0, 13)}…` : node.title}
            </text>
            <title>{`${node.title}${node.unresolved ? ` · ${t("graph.unresolved")}` : ""}`}</title>
          </g>
        ))}
      </svg>
      {graph.truncated && <div className="set-hint">{t("graph.truncated")}</div>}
    </div>
  );
}
