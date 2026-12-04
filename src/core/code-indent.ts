/**
 * Language-aware indentation for fenced code blocks, shared by the WYSIWYG view and the
 * CodeMirror source view.
 *
 * A full formatter would need one parser per language; this is the smaller, honest scope:
 * keep the previous line's indent, add one level after an opening bracket (brace family) or a
 * trailing colon (Python / YAML / config families), and remove one level when the line starts
 * with a closing bracket. Tabs on a selected range indent every line as one operation.
 */

export type IndentStyle = "braces" | "colon" | "plain";

/** Fence info → indentation family. Unknown and diagram languages keep the plain prefix. */
export function indentStyle(lang: string | null | undefined): IndentStyle {
  const id = (lang ?? "").trim().toLowerCase().split(/\s+/, 1)[0];
  if (!id) return "plain";
  if (COLON_LANGS.has(id)) return "colon";
  if (BRACE_LANGS.has(id)) return "braces";
  return "plain";
}

const COLON_LANGS = new Set([
  "python",
  "py",
  "python3",
  "yaml",
  "yml",
  "toml",
  "ini",
  "ruby",
  "rb",
  "coffeescript",
  "coffee",
]);

const BRACE_LANGS = new Set([
  "javascript",
  "js",
  "jsx",
  "typescript",
  "ts",
  "tsx",
  "json",
  "jsonc",
  "java",
  "kotlin",
  "kt",
  "scala",
  "groovy",
  "c",
  "cpp",
  "c++",
  "csharp",
  "cs",
  "go",
  "rust",
  "rs",
  "php",
  "swift",
  "dart",
  "css",
  "scss",
  "less",
  "html",
  "xml",
  "vue",
  "svelte",
  "graphql",
  "sql",
  "bash",
  "sh",
  "shell",
  "powershell",
  "rust",
  "perl",
  "lua",
  "r",
  "julia",
  "solidity",
  "glsl",
  "hlsl",
]);

/** Leading whitespace of a line (spaces and tabs, as typed). */
export function leadingIndent(line: string): string {
  const match = /^[\t ]*/.exec(line);
  return match ? match[0] : "";
}

function trimIndent(indent: string, unit: string): string {
  if (indent.endsWith(unit)) return indent.slice(0, -unit.length);
  return indent.replace(/[\t ]$/, "");
}

/**
 * Indent for the line inserted after `lines[index]`.
 * A closer at the start of the current line dedents even when an opener ends it, so `} else {`
 * keeps the same level as the original `if`.
 */
export function nextLineIndent(
  lines: readonly string[],
  index: number,
  style: IndentStyle,
  unit = "  ",
): string {
  const current = lines[index] ?? "";
  let indent = leadingIndent(current);
  const trimmed = current.trimEnd();
  if (!trimmed || style === "plain") return indent;
  const startsWithCloser = /^[\}\)\]]/.test(trimmed.trimStart());
  const endsWithOpener = /[\{\[\(]$/.test(trimmed);
  const endsWithColon = style === "colon" && /:$/.test(trimmed) && !/:\/\//.test(trimmed);
  if (startsWithCloser) indent = trimIndent(indent, unit);
  if (endsWithOpener || endsWithColon) indent += unit;
  return indent;
}

/** Result of indenting a range of lines: new lines plus the length delta of the first line. */
export interface IndentedLines {
  lines: readonly string[];
  /** Signed change in the first line's length, for caret adjustment. */
  firstDelta: number;
  changed: boolean;
}

/** Indent (or outdent) every line in `[from, to]`. Empty lines are left empty. */
export function indentLines(
  lines: readonly string[],
  from: number,
  to: number,
  outdent: boolean,
  unit = "  ",
): IndentedLines {
  const next = lines.slice();
  let firstDelta = 0;
  let changed = false;
  for (let index = Math.max(0, from); index <= Math.min(next.length - 1, to); index += 1) {
    const line = next[index];
    if (!line.trim()) continue;
    const indent = leadingIndent(line);
    const replacement = outdent
      ? trimIndent(indent, unit) + line.slice(indent.length)
      : unit + line;
    if (replacement === line) continue;
    next[index] = replacement;
    if (index === from) firstDelta = replacement.length - line.length;
    changed = true;
  }
  return { lines: next, firstDelta, changed };
}
