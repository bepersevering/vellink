/**
 * Dual-view sync bridge — the only seam between the Editor UI and the core layer.
 *
 * Responsibilities:
 * 1. Hold the current "source ↔ PM document" mapping view (PMView); both directions share the
 *    same anchors.
 * 2. After a WYSIWYG edit: serializePM → new source → re-parse IR → rebuild mapping.
 * 3. After a source edit: parseMarkdown → new IR → buildPMView → new PM document and mapping.
 * 4. Cursor: PM pos ↔ source offset both go through the current mapping, so switching views
 *    never loses the position.
 *
 * Incremental parsing is wired here, not inside the parser: the parser has always accepted
 * `fragments` + `changes`, but nothing ever supplied them, so every keystroke re-parsed the whole
 * document. `diffSource` recovers the edit from the two source strings (the projection is a whole
 * string, so that is all we have), and Lezer plus `reuseUnchangedBlocks` then skip everything the
 * edit did not touch — a 69 KB document went from ~74 ms to single digits per keystroke.
 *
 * Deliberately out of scope:
 * - No undo stack (unifying PM's own history with DocumentStore is left for later).
 * - No IME composition handling (to be verified in a real browser).
 * - Incremental serialization now exists (see `SerializeCache` in serialize.ts); incremental
 *   serialization of *nested* blocks (a 10k-line code block) remains future work.
 */

import type { TreeFragment } from "@lezer/common";
import type { Node as PMNode } from "prosemirror-model";
import type { EditorState } from "prosemirror-state";
import type { DocumentIR } from "../ir/types";
import { parseMarkdown } from "../parser/markdown";
import { diagnostics } from "../diagnostics";
import { defaultRuntimeConfig, type RuntimeConfig } from "../runtime-config";
import { buildPMView, pmToSource, sourceToPM, type PMView } from "./mapping";
import { SerializeCache } from "./serialize";
import { diffSource } from "./text-diff";

/** Cursor snapshot after a sync. */
export interface CursorSnapshot {
  /** ProseMirror document position */
  pm: number;
  /** UTF-16 offset in the Markdown source */
  source: number;
}

/** Sync result, used by the React layer to update state. */
export interface SyncSnapshot {
  source: string;
  ir: DocumentIR;
  cursor: CursorSnapshot;
}

/** Result of a source → PM sync. */
export interface FromSourceResult {
  /** New doc for replacing the whole PM document */
  doc: PMNode;
  snapshot: SyncSnapshot;
}

export class ViewBridge {
  private readonly config: RuntimeConfig;
  private sourceText: string;
  private documentIR: DocumentIR;
  /** Authoritative mapping between the current PM doc and the current sourceText. */
  private mapping: PMView;
  /** Lezer tree fragments for the current source; empty means "parse in full next time". */
  private fragments: readonly TreeFragment[] = [];
  /** Block-level serialization cache (A1); per-bridge state, never shared across documents. */
  private serializer = new SerializeCache();

  constructor(initialSource: string, config: RuntimeConfig = defaultRuntimeConfig) {
    this.config = config;
    this.sourceText = initialSource;
    const parsed = parseMarkdown({ source: initialSource });
    this.documentIR = parsed.ir;
    this.fragments = parsed.fragments;
    this.mapping = buildPMView(this.documentIR, this.config);
  }

  /** Initial PM document (used only once when mounting the EditorView). */
  get doc(): PMNode {
    return this.mapping.doc;
  }

  get source(): string {
    return this.sourceText;
  }

  get ir(): DocumentIR {
    return this.documentIR;
  }

  /**
   * Called after a document change (or just a cursor move) on the WYSIWYG side.
   * When docChanged is true, re-serialize; a selection-only change just updates the cursor
   * mapping and leaves the source untouched.
   */
  fromPM(state: EditorState, docChanged: boolean): SyncSnapshot {
    const pm = state.selection.from;
    if (docChanged) {
      // Block-cached serialization (A1): only blocks whose PM object is new are rebuilt;
      // unchanged siblings are re-used byte-for-byte. The metric goes into the diagnostics
      // buffer next to `parse` — the two halves of the keystroke path, measured separately.
      const started = performance.now();
      const { markdown, anchors } = this.serializer.serialize(state.doc);
      diagnostics.observe("serialize", performance.now() - started);
      const parsed = this.reparse(markdown);
      this.sourceText = markdown;
      this.documentIR = parsed.ir;
      this.fragments = parsed.fragments;
      this.mapping = { doc: state.doc, anchors };
    }
    return {
      source: this.sourceText,
      ir: this.documentIR,
      cursor: { pm, source: this.pmToSource(pm) },
    };
  }

  /**
   * Called after input on the source side.
   * Re-parses and builds a PM document; returns the doc for a full replacement and a cursor
   * snapshot. `caret` is the source textarea's selectionStart.
   */
  fromSource(nextSource: string, caret: number): FromSourceResult {
    const parsed = this.reparse(nextSource);
    this.sourceText = nextSource;
    this.documentIR = parsed.ir;
    this.fragments = parsed.fragments;
    this.mapping = buildPMView(this.documentIR, this.config);
    const safeCaret = Math.max(0, Math.min(caret, nextSource.length));
    const pm = sourceToPM(this.mapping, safeCaret);
    return {
      doc: this.mapping.doc,
      snapshot: {
        source: nextSource,
        ir: this.documentIR,
        cursor: { pm, source: safeCaret },
      },
    };
  }

  /**
   * Feed back a saved IR after undo/redo: rebuild the PM document and mapping without re-parsing
   * the source. Unlike fromSource, no transaction beyond creating a new document object is needed.
   */
  reset(ir: DocumentIR): void {
    this.sourceText = ir.source;
    this.documentIR = ir;
    this.mapping = buildPMView(ir, this.config);
    // The IR arrives from undo/redo (no parse happened), so there are no fragments that match
    // it: drop them and let the next edit pay for one full parse rather than reuse a stale tree.
    this.fragments = [];
  }

  /** Parse `next` against the previous source text and tree fragments. */
  private reparse(next: string): ReturnType<typeof parseMarkdown> {
    const changes = diffSource(this.sourceText, next);
    const started = performance.now();
    const parsed = parseMarkdown({
      source: next,
      previous: this.documentIR,
      fragments: this.fragments,
      changes: changes ? [changes] : undefined,
    });
    // One counter and one latency series, both read by the diagnostics panel. Parsing is the
    // hot path of every keystroke; without a p95 here, "feels slow" is the only available report.
    diagnostics.count("parse.runs");
    diagnostics.observe("parse", performance.now() - started);
    return parsed;
  }

  /** Current PM pos → current source offset. */
  pmToSource(pos: number): number {
    return pmToSource(this.mapping, pos);
  }

  /** Current source offset → current PM pos. */
  sourceToPM(offset: number): number {
    return sourceToPM(this.mapping, offset);
  }
}
