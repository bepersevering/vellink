import { describe, expect, it } from "vitest";
import { flowToMermaid, seqToMermaid } from "./typora-diagram";

describe("Typora flow → Mermaid", () => {
  it("translates node shapes, edges and labelled branches", () => {
    const out = flowToMermaid(
      [
        "st=>start: Start",
        "op=>operation: Do work",
        "cond=>condition: OK?",
        "io=>inputoutput: Report",
        "sub=>subroutine: Helper",
        "e=>end: Done",
        "",
        "st->op->cond",
        "cond(yes)->e",
        "cond(no)->io",
        "io->sub",
      ].join("\n"),
    );
    expect(out).toContain("flowchart TD");
    expect(out).toContain('st(["Start"])');
    expect(out).toContain('op["Do work"]');
    expect(out).toContain('cond{"OK?"}');
    expect(out).toContain('io[/"Report"/]');
    expect(out).toContain('sub[["Helper"]]');
    expect(out).toContain("st --> op");
    expect(out).toContain("cond -->|yes| e");
    expect(out).toContain("cond -->|no| io");
  });

  it("keeps unrecognised lines as Mermaid comments instead of dropping them", () => {
    expect(flowToMermaid("a=>operation: A\nweird line")).toContain("%% weird line");
  });

  it("passes through source that is already Mermaid", () => {
    const src = "graph TD\n  A-->B\n";
    expect(flowToMermaid(src)).toBe(src);
  });

  it("escapes quotes in labels", () => {
    expect(flowToMermaid('a=>operation: say "hi"')).toContain("#quot;hi#quot;");
  });
});

describe("Typora seq → Mermaid", () => {
  it("translates solid and dashed arrows", () => {
    const out = seqToMermaid(["Alice->Bob: Hello", "Bob-->Alice: Great!", "Alice->Bob"].join("\n"));
    expect(out).toContain("sequenceDiagram");
    expect(out).toContain("Alice->>Bob: Hello");
    expect(out).toContain("Bob-->>Alice: Great!");
    expect(out).toContain("Alice->>Bob");
  });

  it("passes Mermaid-native directives through", () => {
    const out = seqToMermaid("participant A\nNote right of A: hi\nA->>B: ok");
    expect(out).toContain("participant A");
    expect(out).toContain("Note right of A: hi");
    expect(out).toContain("A->>B: ok");
  });

  it("passes through source that is already a sequence diagram", () => {
    const src = "sequenceDiagram\n  A->>B: hi\n";
    expect(seqToMermaid(src)).toBe(src);
  });
});
