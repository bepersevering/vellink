/**
 * Read-only embed cards in the WYSIWYG view (G5).
 *
 * The schema emits a `wikiLink` **mark** for `![[note]]` — a `span[data-wikilink][data-embed]`
 * wrapping the target text. That text node belongs to PM and drives cursor mapping, so it must
 * never be mutated (unlike math/frontmatter, which are atom nodes whose innerHTML is safe to
 * rewrite). The card is therefore built as a separate DOM element and handed to PM as a widget
 * decoration; PM owns the widget DOM, so it never triggers a DOM-change round-trip.
 *
 * DOM construction is dependency-injected via `ownerDocument`, which makes the pure helpers
 * testable under linkedom (Node's unit-test environment) without a global `document`.
 */

import { expandEmbed, parseRefTarget, type EmbedResult, type RefDoc } from "../block-refs";
import { htmlText } from "../text/escape";

export interface EmbedLabels {
  /** e.g. `嵌入 · {value}` — card heading. */
  title: (value: string) => string;
  /** Shown for a missing target. */
  missing: string;
  /** Shown when the embed chain comes back to the current document. */
  cycle: string;
  /** Shown when the target has no content. */
  empty: string;
  /** Appended to a truncated snapshot. */
  truncated: string;
}

/** Build the fingerprint that decides whether a widget needs re-creating. */
export function embedFingerprint(target: string, docs: readonly RefDoc[], fromId: string): string {
  const library = docs.map((doc) => `${doc.id}:${doc.source.length}`).join("|");
  return `${target}\u0000${fromId}\u0000${library}`;
}

/** Render one embed result into card HTML. Pure string building; markup is escaped. */
export function embedCardHtml(result: EmbedResult, labels: EmbedLabels): string {
  const heading =
    result.status === "missing"
      ? labels.missing
      : result.status === "cycle"
        ? labels.cycle
        : result.status === "empty"
          ? labels.empty
          : labels.title(result.title);
  const noteClass = result.status === "ok" ? "" : " embed-note";
  const body = result.status === "ok" ? result.source : "";
  const suffix = result.truncated ? `\n… ${labels.truncated}` : "";
  return (
    `<span class="embed-card-head">${htmlText(heading)}</span>` +
    `<span class="embed-card-body${noteClass}">${htmlText(body + suffix)}</span>`
  );
}

/**
 * Resolve a `[[target]]` against the injected library, degrading missing/cyclic/empty targets
 * into a readable card instead of an error. Pure over its arguments.
 */
export function resolveEmbedCard(
  target: string,
  docs: readonly RefDoc[],
  fromId: string,
): EmbedResult {
  const parsed = parseRefTarget(target, true);
  return parsed
    ? expandEmbed(parsed, docs, fromId)
    : ({
        status: "missing",
        docId: null,
        title: target,
        source: "",
        truncated: false,
      } as EmbedResult);
}

/** Build the read-only widget DOM for one embed. Never touches the PM-owned chip. */
export function createEmbedCardDom(
  result: EmbedResult,
  labels: EmbedLabels,
  ownerDocument: Document,
): HTMLElement {
  const card = ownerDocument.createElement("span");
  card.className = `embed-card embed-state-${result.status}`;
  card.setAttribute("contenteditable", "false");
  card.dataset.embedState = result.status;
  card.innerHTML = embedCardHtml(result, labels);
  return card;
}
