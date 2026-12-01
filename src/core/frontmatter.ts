/**
 * Frontmatter properties: parse a YAML *subset* and write it back without touching what
 * the user did not edit.
 *
 * Why not a real YAML library: the property panel must be able to rewrite one value while
 * leaving comments, key order, quoting style, block scalars and nested maps exactly as they
 * were. A round-trip through a YAML parser would normalise all of that. So each property
 * keeps its original lines and only the edited ones are re-emitted.
 *
 * Supported for editing: plain/quoted scalars, numbers, booleans, ISO dates, inline lists
 * (`[a, b]`) and block lists (`- a`). Anything else (nested maps, block scalars, multi-line
 * folded values) is surfaced read-only as `raw` and copied verbatim on save.
 */

import { findFrontmatter, type Frontmatter } from "./ext-syntax";

export type PropertyType = "text" | "number" | "boolean" | "date" | "list" | "tags" | "raw";

export type PropertyValue = string | number | boolean | string[];

export interface PropertyEntry {
  /** Property key (`tags`, `title`, …). */
  key: string;
  type: PropertyType;
  /** Typed value; for `raw` properties this is the untouched original block text. */
  value: PropertyValue;
  /** Original lines (including the key line), used verbatim while the entry is clean. */
  raw: string[];
  /** Trailing `# comment` on the key line, preserved across edits. */
  comment?: string;
  /** True once the UI changed the value; only then are lines re-emitted. */
  dirty?: boolean;
}

export interface ParsedFrontmatter {
  entries: PropertyEntry[];
  /** Lines that belong to no property (comments, blank lines) with their position. */
  others: Array<{ at: number; raw: string }>;
}

/** Reuse the source-level detector from ext-syntax so both layers agree on the block. */
export type FrontmatterBlock = Frontmatter;
export { findFrontmatter };

/* -------------------------------- parsing -------------------------------- */

const KEY_LINE = /^([A-Za-z0-9_\-.\u4e00-\u9fff][^:]*?)\s*:(?:\s+(.*))?$/;
const BLOCK_ITEM = /^\s+-\s+(.*)$/;
const CONTINUATION = /^\s+\S/;

function splitComment(value: string): { value: string; comment?: string } {
  // A trailing comment only counts when preceded by whitespace and outside quotes.
  let quote: string | null = null;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "#" && i > 0 && /\s/.test(value[i - 1])) {
      return { value: value.slice(0, i).trimEnd(), comment: value.slice(i) };
    }
  }
  return { value: value.trimEnd() };
}

function unquote(text: string): string {
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    return text.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, "\n").replace(/\\\\/g, "\\");
  }
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replace(/''/g, "'");
  }
  return text;
}

function parseInlineList(text: string): string[] | null {
  if (!text.startsWith("[") || !text.endsWith("]")) return null;
  const inner = text.slice(1, -1).trim();
  if (!inner) return [];
  const items: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ",") {
      items.push(unquote(current.trim()));
      current = "";
    } else {
      current += ch;
    }
  }
  items.push(unquote(current.trim()));
  return items.filter((item) => item !== "");
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Infer the editable type of a scalar value, honouring the key name for tags. */
function classify(key: string, text: string, hasBlockChildren: boolean): PropertyType {
  if (hasBlockChildren) return "raw";
  const inline = parseInlineList(text);
  if (inline) return key === "tags" || key === "aliases" ? "tags" : "list";
  if (ISO_DATE.test(text)) return "date";
  if (NUMBER.test(text)) return "number";
  if (/^(?:true|false)$/i.test(text)) return "boolean";
  if (/^[|>]/.test(text)) return "raw";
  if (text === "") return key === "tags" ? "tags" : "text";
  return key === "tags" || key === "aliases" ? "tags" : "text";
}

function toValue(type: PropertyType, text: string): PropertyValue {
  if (type === "list" || type === "tags") return parseInlineList(text) ?? [];
  if (type === "number") return Number(text);
  if (type === "boolean") return text.toLowerCase() === "true";
  return unquote(text);
}

/**
 * Parse the YAML inside the fences.
 *
 * A property owns its key line plus every following indented line (block lists, nested maps,
 * block scalars). Comments and blank lines between properties are recorded separately so
 * their position survives a save.
 */
export function parseFrontmatter(yaml: string): ParsedFrontmatter {
  const lines = yaml.split("\n");
  // The block text usually ends with a newline; drop the trailing empty line.
  if (lines.length && lines[lines.length - 1] === "") lines.pop();

  const entries: PropertyEntry[] = [];
  const others: Array<{ at: number; raw: string }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "" || line.trimStart().startsWith("#")) {
      others.push({ at: entries.length, raw: line });
      continue;
    }
    const match = KEY_LINE.exec(line);
    if (!match) {
      others.push({ at: entries.length, raw: line });
      continue;
    }
    const key = match[1].trim();
    const inlineRaw = (match[2] ?? "").trim();
    const { value: valueText, comment } = splitComment(inlineRaw);

    // Gather continuation lines (indented content belongs to this key).
    const block: string[] = [line];
    while (
      i + 1 < lines.length &&
      (BLOCK_ITEM.test(lines[i + 1]) || CONTINUATION.test(lines[i + 1]))
    ) {
      // A comment line indented under a key stays with the key only when we already have
      // block children; otherwise it is a trailing comment for the section.
      block.push(lines[++i]);
    }

    const children = block.slice(1);
    const blockItems = children
      .map((child) => BLOCK_ITEM.exec(child))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => unquote(m[1].trim()));

    // Pure block list (every child is `- item`) stays editable; anything else is raw.
    const allItems = children.length > 0 && children.every((child) => BLOCK_ITEM.test(child));
    const type: PropertyType = allItems
      ? key === "tags" || key === "aliases"
        ? "tags"
        : "list"
      : classify(key, valueText, children.length > 0);

    const value: PropertyValue = allItems ? blockItems : toValue(type, valueText);

    entries.push({
      key,
      type,
      value,
      raw: block,
      ...(comment ? { comment } : {}),
    });
  }

  return { entries, others };
}

/* ------------------------------ serializing ------------------------------ */

const NEEDS_QUOTES = /^[\s>|*&!%#@`,?[\]{}]|: |\s#|^$|^(?:true|false|null|~)$|^-?\d/;

function quoteIfNeeded(text: string): string {
  if (text === "") return '""';
  if (NEEDS_QUOTES.test(text)) return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  return text;
}

function emitScalar(type: PropertyType, value: PropertyValue): string {
  switch (type) {
    case "number":
      return String(typeof value === "number" ? value : Number(value));
    case "boolean":
      return value === true || value === "true" ? "true" : "false";
    case "date":
      return String(value);
    case "list":
    case "tags": {
      const items = Array.isArray(value)
        ? value
        : String(value)
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
      return `[${items.map((item) => quoteIfNeeded(item)).join(", ")}]`;
    }
    case "raw":
      return String(value);
    default:
      return quoteIfNeeded(String(value));
  }
}

/** Render one entry: original lines when clean, otherwise freshly emitted. */
function emitEntry(entry: PropertyEntry): string[] {
  if (!entry.dirty && entry.raw.length) return entry.raw;
  const scalar = emitScalar(entry.type, entry.value);
  const comment = entry.comment ? ` ${entry.comment}` : "";
  const head = `${entry.key}:${scalar === "" ? "" : ` ${scalar}`}${comment}`;
  // Keep list items on one line: simpler, still valid YAML, and diffs read better.
  return [head];
}

/** Serialize parsed entries back to YAML (no fences). */
export function serializeFrontmatter(parsed: ParsedFrontmatter): string {
  const out: string[] = [];
  const byIndex = new Map<number, string[]>();
  for (const other of parsed.others) {
    const list = byIndex.get(other.at) ?? [];
    list.push(other.raw);
    byIndex.set(other.at, list);
  }

  parsed.entries.forEach((entry, index) => {
    out.push(...(byIndex.get(index) ?? []));
    out.push(...emitEntry(entry));
  });

  // Trailing comments/blank lines that sat after the last property.
  out.push(...(byIndex.get(parsed.entries.length) ?? []));
  return out.join("\n");
}

/* --------------------------------- writing -------------------------------- */

/**
 * Replace the document's frontmatter with `parsed`.
 *
 * - No entries left → the whole block is removed (including its trailing blank line).
 * - No frontmatter yet → a block is created at the top, after a BOM if present.
 * - Otherwise only the YAML between the fences changes; the body is untouched.
 */
export function writeFrontmatter(source: string, parsed: ParsedFrontmatter): string {
  const block = findFrontmatter(source);
  const yaml = serializeFrontmatter(parsed);
  const isEmpty = parsed.entries.length === 0 && parsed.others.every((o) => o.raw.trim() === "");

  if (!block) {
    if (isEmpty) return source;
    const bom = source.charCodeAt(0) === 0xfeff ? "\ufeff" : "";
    const body = source.slice(bom.length);
    const fence = `---\n${yaml}\n---\n`;
    return `${bom}${fence}${body.startsWith("\n") ? body : `\n${body}`}`;
  }

  if (isEmpty) {
    // Drop the block plus the single blank line that usually follows it.
    let end = block.end;
    if (source[end] === "\n") end++;
    if (source[end] === "\n") end++;
    return source.slice(0, block.start) + source.slice(end);
  }

  const head = source.slice(0, block.start);
  const tail = source.slice(block.end);
  return `${head}---\n${yaml}\n---${tail}`;
}

/* ------------------------------- utilities -------------------------------- */

/** Parse the document's frontmatter, tolerating documents that have none. */
export function readProperties(source: string): ParsedFrontmatter {
  const block = findFrontmatter(source);
  return block ? parseFrontmatter(block.yaml) : { entries: [], others: [] };
}

/** Values of a list-ish property, regardless of whether it is inline or block style. */
export function propertyList(source: string, key: string): string[] {
  const entry = readProperties(source).entries.find((item) => item.key === key);
  if (!entry) return [];
  if (Array.isArray(entry.value)) return entry.value;
  const text = String(entry.value);
  return text ? [text] : [];
}

/** Human-readable display text for a property value (used by the inline card). */
export function propertyDisplay(entry: PropertyEntry): string {
  if (Array.isArray(entry.value)) return entry.value.join(" · ");
  if (typeof entry.value === "boolean") return entry.value ? "true" : "false";
  return String(entry.value);
}
