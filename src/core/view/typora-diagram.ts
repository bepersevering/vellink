/**
 * Transpile Typora-style `flow` / `seq` fences into Mermaid source.
 *
 * Why: the editor already renders Mermaid through the generic block-renderer contribution
 * point. Rather than adding a second diagram engine (and four more export branches), these
 * two fences are translated to Mermaid *before* they reach that same renderer. The original
 * Markdown stays untouched — only the rendered view and the exported image differ.
 *
 * Both functions are pure string transforms so they can be asserted without a DOM.
 */

/** A node declaration: `id=>operation: Label`. */
interface FlowNode {
  id: string;
  shape: "start" | "end" | "operation" | "condition" | "inputoutput" | "subroutine";
  label: string;
}

const FLOW_SHAPES: Record<string, FlowNode["shape"]> = {
  start: "start",
  end: "end",
  operation: "operation",
  condition: "condition",
  inputoutput: "inputoutput",
  subroutine: "subroutine",
};

function flowNodeSource(node: FlowNode): string {
  const label = node.label.replace(/"/g, "#quot;");
  switch (node.shape) {
    case "start":
    case "end":
      return `${node.id}(["${label}"])`;
    case "condition":
      return `${node.id}{"${label}"}`;
    case "inputoutput":
      return `${node.id}[/"${label}"/]`;
    case "subroutine":
      return `${node.id}[["${label}"]]`;
    default:
      return `${node.id}["${label}"]`;
  }
}

/**
 * Translate flowchart.js / Typora `flow` syntax to a Mermaid flowchart.
 *
 * Recognised lines:
 *   id=>type: label        node declaration
 *   a->b                   edge
 *   a(yes)->b / a(no)->b   labelled edge
 *   a->b(text)             labelled edge (alternate form)
 * Blank lines and `//` comments are dropped. Anything unrecognised is kept as a
 * Mermaid comment so the writer can still see it in the source view.
 */
export function flowToMermaid(code: string): string {
  if (/^\s*(flowchart|graph)\s/i.test(code)) return code; // already Mermaid

  const nodes = new Map<string, FlowNode>();
  const edges: string[] = [];
  const notes: string[] = [];

  for (const raw of code.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("//")) continue;

    const decl = /^([A-Za-z_$][\w$]*)\s*=>\s*(\w+)\s*:\s*(.+)$/.exec(line);
    if (decl) {
      const [, id, rawShape, rawLabel] = decl;
      const shape = FLOW_SHAPES[rawShape.toLowerCase()];
      if (shape) {
        nodes.set(id, { id, shape, label: rawLabel.trim() });
        continue;
      }
    }

    // Edges, including chains (`a->b->c`). A label attaches to the segment whose
    // endpoint carries `(label)` — flowchart.js allows it on either side.
    const segments = line.split("->");
    if (
      segments.length > 1 &&
      segments.every((s) => /^\s*[A-Za-z_$][\w$]*(\([^)]*\))?\s*$/.test(s))
    ) {
      for (let i = 0; i < segments.length - 1; i++) {
        const parse = /^\s*([A-Za-z_$][\w$]*)(?:\(([^)]*)\))?\s*$/.exec(segments[i])!;
        const next = /^\s*([A-Za-z_$][\w$]*)(?:\(([^)]*)\))?\s*$/.exec(segments[i + 1])!;
        const label = (parse[2] || next[2] || "").trim();
        edges.push(
          label
            ? `${parse[1]} -->|${label.replace(/"/g, "#quot;")}| ${next[1]}`
            : `${parse[1]} --> ${next[1]}`,
        );
      }
      continue;
    }

    notes.push(`%% ${line}`);
  }

  const declarations = [...nodes.values()].map(flowNodeSource);
  const body = [...declarations, ...edges, ...notes];
  return `flowchart TD\n${body.map((l) => `  ${l}`).join("\n")}\n`;
}

/**
 * Translate Typora / sequence.js `seq` syntax to a Mermaid sequence diagram.
 *
 * `A->B: msg` becomes `A->>B: msg`, `A-->B: msg` becomes `A-->>B: msg`.
 * `participant`, `Note`, `activate` / `deactivate` and other Mermaid-native lines pass
 * through unchanged, so the same function is safe on already-Mermaid input.
 */
export function seqToMermaid(code: string): string {
  if (/^\s*sequenceDiagram/i.test(code)) return code;

  const lines = code.split(/\r?\n/).map((raw) => {
    const line = raw.trim();
    if (!line || line.startsWith("//")) return "";
    if (
      /^(participant|actor|Note\b|activate\b|deactivate\b|autonumber|loop\b|end\b|alt\b|else\b|opt\b|par\b|and\b|rect\b)/i.test(
        line,
      )
    )
      return `  ${line}`;
    // Already Mermaid-native arrows: pass through instead of adding a third `>`.
    if (/(->>|-->>|<<--|<<->)/.test(line)) return `  ${line}`;

    // Dashed arrow must be checked first: `-->` contains `->`.
    const dashed = /^(.+?)\s*-->\s*(.+?)\s*:\s*(.*)$/.exec(line);
    if (dashed) {
      const [, from, to, msg] = dashed;
      return `  ${from.trim()}-->>${to.trim()}: ${msg}`;
    }
    const solid = /^(.+?)\s*->\s*(.+?)\s*:\s*(.*)$/.exec(line);
    if (solid) {
      const [, from, to, msg] = solid;
      return `  ${from.trim()}->>${to.trim()}: ${msg}`;
    }
    // Arrow without a message, e.g. `A->B`
    const bare = /^(.+?)\s*(-->|->)\s*(.+)$/.exec(line);
    if (bare) {
      const arrow = bare[2] === "-->" ? "-->>" : "->>";
      return `  ${bare[1].trim()}${arrow}${bare[3].trim()}`;
    }
    return `  %% ${line}`;
  });

  return `sequenceDiagram\n${lines.filter(Boolean).join("\n")}\n`;
}
