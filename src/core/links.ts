/**
 * Wiki-link index — powers backlinks and the outgoing-link list.
 *
 * Pure functions over document snapshots: no dependency on Workspace, React or
 * the parser, so the same rules can be unit-tested in Node and reused by any UI.
 *
 * A wiki link is `[[target]]` in Markdown source. Targets are matched to
 * documents by title, case-insensitively (a heading-derived title), with a
 * fallback to the document id for file-backed workspaces. Unresolved targets
 * are kept: a link to a document that does not exist yet is still useful
 * information ("create this note"), and the panel shows it as pending.
 *
 * G5 anchors (`[[Note#Heading]]`, `[[Note#^id]]`) and embeds (`![[Note]]`) keep
 * the raw text in `target` for display/jump, while `docTarget` / `anchor` /
 * `embed` carry the parsed parts used for resolution and block-level backlinks.
 */

import { parseRefTarget } from "./block-refs";

export interface LinkDoc {
  id: string;
  title: string;
  source: string;
}

export interface LinkOccurrence {
  /** Document the link was found in. */
  fromId: string;
  fromTitle: string;
  /** Raw target text inside `[[ ]]`, trimmed (includes `#anchor` when present). */
  target: string;
  /** Offset of the target text in the source (after the `[[`), for jump-to. */
  offset: number;
  /** Document part before `#`; this is what resolves to another note. */
  docTarget: string;
  /** Heading label or block id after `#`, without the leading `#` / `^`. */
  anchor: string | null;
  /** True for `![[...]]` embeds. */
  embed: boolean;
}

export interface LinkIndex {
  /** For each document id: links written in that document. */
  outgoing: Map<string, LinkOccurrence[]>;
  /** For each title (lowercased): documents that link to it. */
  incoming: Map<string, LinkOccurrence[]>;
  /** Distinct targets with no matching document title, in first-seen order. */
  unresolved: string[];
}

/** Extract `[[...]]` / `![[...]]` targets from Markdown source with exact offsets. */
export function findWikiLinks(
  source: string,
): Array<{ target: string; offset: number; embed: boolean }> {
  const out: Array<{ target: string; offset: number; embed: boolean }> = [];
  for (let i = 0; i < source.length - 1; i += 1) {
    if (source[i] !== "[" || source[i + 1] !== "[") continue;
    // Ignore escaped [[ and already-opened pairs
    if (i > 0 && source[i - 1] === "\\") continue;
    const close = source.indexOf("]]", i + 2);
    if (close < 0) break;
    const target = source.slice(i + 2, close).trim();
    if (target) {
      const embed = i > 0 && source[i - 1] === "!" && (i < 2 || source[i - 2] !== "\\");
      out.push({ target, offset: i + 2, embed });
    }
    i = close + 1;
  }
  return out;
}

/**
 * Build the index from a set of document snapshots.
 * Matching is by title (case-insensitive); a target equal to a document id
 * also resolves, which covers file-backed workspaces whose titles differ.
 */
export function buildLinkIndex(docs: readonly LinkDoc[]): LinkIndex {
  const outgoing = new Map<string, LinkOccurrence[]>();
  const incoming = new Map<string, LinkOccurrence[]>();
  const byTitle = new Map<string, LinkDoc>();
  const byId = new Map<string, LinkDoc>();

  for (const doc of docs) {
    byTitle.set(doc.title.toLowerCase(), doc);
    byId.set(doc.id, doc);
  }

  const unresolved: string[] = [];
  const seenUnresolved = new Set<string>();

  for (const doc of docs) {
    const links = findWikiLinks(doc.source);
    if (!links.length) continue;
    const occurrences: LinkOccurrence[] = [];
    for (const link of links) {
      const parsed = parseRefTarget(link.target, link.embed);
      const docTarget = parsed?.doc ?? link.target;
      const occurrence: LinkOccurrence = {
        fromId: doc.id,
        fromTitle: doc.title,
        target: link.target,
        offset: link.offset,
        docTarget,
        anchor: parsed?.anchor ?? null,
        embed: link.embed,
      };
      occurrences.push(occurrence);

      const targetDoc = byTitle.get(docTarget.toLowerCase()) ?? byId.get(docTarget);
      if (targetDoc) {
        const key = targetDoc.id;
        const list = incoming.get(key) ?? [];
        // A document linking to itself is not a useful backlink entry
        if (targetDoc.id !== doc.id) list.push(occurrence);
        incoming.set(key, list);
      } else if (!seenUnresolved.has(docTarget.toLowerCase())) {
        seenUnresolved.add(docTarget.toLowerCase());
        unresolved.push(docTarget);
      }
    }
    outgoing.set(doc.id, occurrences);
  }

  return { outgoing, incoming, unresolved };
}

/** Backlinks for a document, de-duplicated by source document. */
export function backlinksFor(index: LinkIndex, docId: string): LinkOccurrence[] {
  const seen = new Set<string>();
  const out: LinkOccurrence[] = [];
  for (const item of index.incoming.get(docId) ?? []) {
    if (seen.has(item.fromId)) continue;
    seen.add(item.fromId);
    out.push(item);
  }
  return out;
}

/** Outgoing links for a document (empty array when none). */
export function outgoingFor(index: LinkIndex, docId: string): LinkOccurrence[] {
  return index.outgoing.get(docId) ?? [];
}

/**
 * Only these URL shapes may be opened from a context-menu click. Blocking
 * `javascript:` / `data:` keeps a pasted link from turning a right-click into code execution.
 */
export function externalUrl(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (/^(https?:|mailto:)/i.test(value)) return value;
  if (
    value.startsWith("#") ||
    value.startsWith("./") ||
    value.startsWith("../") ||
    value.startsWith("/")
  )
    return value;
  return null;
}
