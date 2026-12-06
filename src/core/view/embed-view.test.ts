import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import type { EmbedResult, RefDoc } from "../block-refs";
import {
  createEmbedCardDom,
  embedCardHtml,
  embedFingerprint,
  resolveEmbedCard,
  type EmbedLabels,
} from "./embed-view";

const labels: EmbedLabels = {
  title: (value) => `嵌入 · ${value}`,
  missing: "笔记不存在",
  cycle: "循环嵌入",
  empty: "空笔记",
  truncated: "已截断",
};

function doc(id: string, title: string, source: string): RefDoc {
  return { id, title, source };
}

function ownerDocument(): Document {
  const { document } = parseHTML("<div></div>");
  return document as unknown as Document;
}

describe("embedFingerprint", () => {
  it("changes with target, source length and the embedding document", () => {
    const docs = [doc("b", "B", "hello")];
    expect(embedFingerprint("B", docs, "a")).not.toBe(embedFingerprint("C", docs, "a"));
    expect(embedFingerprint("B", docs, "a")).not.toBe(embedFingerprint("B", docs, "z"));
    expect(embedFingerprint("B", docs, "a")).not.toBe(
      embedFingerprint("B", [doc("b", "B", "hello world")], "a"),
    );
  });
});

describe("embedCardHtml", () => {
  const ok: EmbedResult = {
    status: "ok",
    docId: "b",
    title: "B",
    source: "line 1\nline 2",
    truncated: false,
  };

  it("renders a multi-line body and escapes HTML", () => {
    const card = embedCardHtml({ ...ok, source: "<b>x</b>\nnext" }, labels);
    expect(card).toContain("嵌入 · B");
    expect(card).toContain("&lt;b&gt;x&lt;/b&gt;\nnext");
  });

  it("marks truncation and degraded states without a body", () => {
    expect(embedCardHtml({ ...ok, truncated: true }, labels)).toContain("已截断");
    for (const status of ["missing", "cycle", "empty"] as const) {
      const card = embedCardHtml({ ...ok, status, source: "" }, labels);
      expect(card).toContain("embed-note");
      expect(card).toContain(
        status === "missing" ? labels.missing : status === "cycle" ? labels.cycle : labels.empty,
      );
    }
  });
});

describe("resolveEmbedCard", () => {
  it("resolves a target to a read-only snapshot", () => {
    const docs = [doc("b", "B", "## Head\n\nBody text.\n")];
    const result = resolveEmbedCard("B", docs, "a");
    expect(result.status).toBe("ok");
    expect(result.source).toContain("Body text.");
  });

  it("degrades unknown targets and self cycles", () => {
    expect(resolveEmbedCard("Ghost", [], "a").status).toBe("missing");
    expect(resolveEmbedCard("A", [doc("a", "A", "![[A]]")], "a").status).toBe("cycle");
  });
});

describe("createEmbedCardDom", () => {
  it("builds a non-editable card with a state marker and escaped body", () => {
    const result: EmbedResult = {
      status: "ok",
      docId: "b",
      title: "B",
      source: "<script>x</script>\nnext",
      truncated: false,
    };
    const card = createEmbedCardDom(result, labels, ownerDocument());
    expect(card.className).toContain("embed-card");
    expect(card.className).toContain("embed-state-ok");
    expect(card.getAttribute("contenteditable")).toBe("false");
    expect(card.dataset.embedState).toBe("ok");
    expect(card.textContent).toContain("嵌入 · B");
    expect(card.textContent).toContain("<script>x</script>");
    expect(card.querySelector("script")).toBeNull();
  });

  it("degrades missing / cycle / empty targets into readable notes", () => {
    const base: EmbedResult = {
      status: "missing",
      docId: null,
      title: "Ghost",
      source: "",
      truncated: false,
    };
    for (const status of ["missing", "cycle", "empty"] as const) {
      const card = createEmbedCardDom({ ...base, status }, labels, ownerDocument());
      expect(card.dataset.embedState).toBe(status);
      expect(card.querySelector(".embed-card-body")!.classList.contains("embed-note")).toBe(true);
    }
  });
});
