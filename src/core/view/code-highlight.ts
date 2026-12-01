/**
 * Lightweight syntax highlighting for WYSIWYG code blocks.
 *
 * Why not highlight.js / Shiki:
 * - PM's codeBlock is atom-like content (text*, no marks), so highlighting can only touch
 *   the DOM, not the document; cramming a thousands-of-lines language pack into every
 *   repaint isn't worth it.
 * - The goal here is "code blocks aren't monochrome", not an IDE-grade syntax tree. A
 *   tokenizer of a few dozen lines covering keywords / strings / comments / numbers for
 *   common languages is enough, has zero dependencies, and can be asserted directly in
 *   node unit tests.
 *
 * The emitted span classes correspond to the existing .cm/.kw/.st/.nu in styles.css.
 */

import { canonicalLang, isPlainLang } from "./code-lang";

export type TokenKind = "plain" | "comment" | "keyword" | "string" | "number";

export interface Token {
  kind: TokenKind;
  text: string;
}

/**
 * Keyword tables, grouped by language family.
 *
 * A single flat union was enough when every block was unlabelled, but once the user can
 * pick a language the highlight has to *react* — leaving `const` lit up inside a Python
 * block makes the picker look broken. Unknown and unlabelled languages still fall back to
 * the union, which is what the pre-picker documents expect.
 */
const C_LIKE = (
  "const let var function return if else for while do break continue class extends new " +
  "import export from default async await try catch finally throw typeof instanceof this super switch case " +
  "delete in of yield static get set public private protected final abstract interface implements package override " +
  "int long double float char bool void string null true false nil undefined fn pub struct enum impl trait match " +
  "use mod crate mut ref where type self"
).split(/\s+/);

const PYTHON = (
  "def self None True False elif lambda pass raise with as global nonlocal not and or is " +
  "if else for while break continue class import from return try except finally yield async await del assert in"
).split(/\s+/);

const RUBY = (
  "def end class module if elsif else unless while until for in do then begin rescue ensure " +
  "return yield self nil true false and or not require attr_accessor puts"
).split(/\s+/);

const SQL = (
  "select insert update delete create table from where join group by order limit drop alter " +
  "index values into set union distinct having as and or not null primary key foreign references on"
).split(/\s+/);

const SHELL = (
  "if then else elif fi for while do done case esac function local export echo return exit " +
  "set unset readonly shift"
).split(/\s+/);

const POWERSHELL = (
  "if else elseif foreach for while do switch function param return try catch finally throw " +
  "filter where process begin end break continue"
).split(/\s+/);

const BATCH =
  "if else exist defined errorlevel echo set setlocal endlocal call goto for in do rem pause exit cd".split(
    /\s+/,
  );

const LUA =
  "function end if then else elseif for while do return local nil true false repeat until break".split(
    /\s+/,
  );

const HASKELL =
  "module where import data type class instance let in case of if then else do return deriving".split(
    /\s+/,
  );

const MATLAB = (
  "function end if else elseif for while switch case otherwise return break continue " +
  "disp fprintf zeros ones figure plot"
).split(/\s+/);

const JULIA = (
  "function end if else elseif for while begin let local global return module using import " +
  "struct mutable struct"
).split(/\s+/);

const ELIXIR =
  "def defp defmodule do end if else unless case cond fn when and or not true false nil raise try rescue after".split(
    /\s+/,
  );

const ERLANG = "module export define if case of end fun when and or not true false".split(/\s+/);

const CLOJURE =
  "def defn let fn if do loop recur when cond case and or not nil true false ns require".split(
    /\s+/,
  );

const R_KEYWORDS =
  "function if else for while repeat break next in return TRUE FALSE NULL library".split(/\s+/);

const FAMILY_KEYWORDS: Record<string, readonly string[]> = {
  javascript: C_LIKE,
  typescript: C_LIKE,
  jsx: C_LIKE,
  tsx: C_LIKE,
  java: C_LIKE,
  c: C_LIKE,
  cpp: C_LIKE,
  csharp: C_LIKE,
  go: C_LIKE,
  rust: C_LIKE,
  swift: C_LIKE,
  kotlin: C_LIKE,
  scala: C_LIKE,
  groovy: C_LIKE,
  dart: C_LIKE,
  php: C_LIKE,
  python: PYTHON,
  ruby: RUBY,
  sql: SQL,
  bash: SHELL,
  powershell: POWERSHELL,
  batch: BATCH,
  lua: LUA,
  haskell: HASKELL,
  matlab: MATLAB,
  julia: JULIA,
  elixir: ELIXIR,
  erlang: ERLANG,
  clojure: CLOJURE,
  r: R_KEYWORDS,
};

/** Union of every family — used for unlabelled fences and languages we have no table for. */
const ALL_KEYWORDS = new Set(
  Object.values(FAMILY_KEYWORDS)
    .flat()
    .map((word) => word.toLowerCase()),
);

const keywordCache = new Map<string, Set<string>>();

function keywordsFor(lang: string): Set<string> {
  const id = canonicalLang(lang);
  const cached = keywordCache.get(id);
  if (cached) return cached;
  const list = FAMILY_KEYWORDS[id];
  const set = list ? new Set(list.map((word) => word.toLowerCase())) : ALL_KEYWORDS;
  keywordCache.set(id, set);
  return set;
}

const LINE_COMMENT: Record<string, string> = {
  js: "//",
  javascript: "//",
  ts: "//",
  typescript: "//",
  jsx: "//",
  tsx: "//",
  java: "//",
  c: "//",
  cpp: "//",
  "c++": "//",
  cs: "//",
  csharp: "//",
  go: "//",
  rust: "//",
  rs: "//",
  swift: "//",
  kotlin: "//",
  kt: "//",
  php: "//",
  scala: "//",
  dart: "//",
  groovy: "//",
  gradle: "//",
  vue: "//",
  svelte: "//",
  less: "//",
  scss: "//",
  sass: "//",
  graphql: "//",
  gql: "//",
  proto: "//",
  protobuf: "//",
  python: "#",
  py: "#",
  ruby: "#",
  rb: "#",
  bash: "#",
  sh: "#",
  shell: "#",
  zsh: "#",
  yaml: "#",
  yml: "#",
  toml: "#",
  makefile: "#",
  cmake: "#",
  dockerfile: "#",
  docker: "#",
  nginx: "#",
  julia: "#",
  jl: "#",
  r: "#",
  elixir: "#",
  ex: "#",
  exs: "#",
  powershell: "#",
  ps1: "#",
  pwsh: "#",
  properties: "#",
  env: "#",
  dotenv: "#",
  sql: "--",
  lua: "--",
  haskell: "--",
  hs: "--",
  elm: "--",
  matlab: "%",
  octave: "%",
  erlang: "%",
  erl: "%",
  latex: "%",
  tex: "%",
  clojure: ";",
  clj: ";",
  cljs: ";",
  ini: ";",
  lisp: ";",
  batch: "::",
  bat: "::",
  cmd: "::",
};

const BLOCK_COMMENT: Record<string, [string, string]> = {
  js: ["/*", "*/"],
  javascript: ["/*", "*/"],
  ts: ["/*", "*/"],
  typescript: ["/*", "*/"],
  jsx: ["/*", "*/"],
  tsx: ["/*", "*/"],
  java: ["/*", "*/"],
  c: ["/*", "*/"],
  cpp: ["/*", "*/"],
  "c++": ["/*", "*/"],
  cs: ["/*", "*/"],
  csharp: ["/*", "*/"],
  go: ["/*", "*/"],
  rust: ["/*", "*/"],
  rs: ["/*", "*/"],
  swift: ["/*", "*/"],
  kotlin: ["/*", "*/"],
  kt: ["/*", "*/"],
  php: ["/*", "*/"],
  scala: ["/*", "*/"],
  css: ["/*", "*/"],
  scss: ["/*", "*/"],
  sass: ["/*", "*/"],
  less: ["/*", "*/"],
  sql: ["/*", "*/"],
  dart: ["/*", "*/"],
  groovy: ["/*", "*/"],
  gradle: ["/*", "*/"],
  vue: ["/*", "*/"],
  svelte: ["/*", "*/"],
  graphql: ["/*", "*/"],
  gql: ["/*", "*/"],
  nginx: ["/*", "*/"],
  proto: ["/*", "*/"],
  protobuf: ["/*", "*/"],
};

function isWord(ch: string): boolean {
  return /[A-Za-z_$]/.test(ch) || ch.charCodeAt(0) > 127;
}

function isWordPart(ch: string): boolean {
  return isWord(ch) || /[0-9]/.test(ch);
}

/**
 * Split a piece of code into typed tokens. Scans character by character, ensuring every
 * character belongs to some token so no content is lost — highlighting only changes the
 * DOM, the source remains the original text in PM.
 */
export function tokenize(code: string, lang = ""): Token[] {
  // An explicit plain-text fence (`text`, `plain`, …) opts out of colouring entirely;
  // an *absent* language keeps the generic pass for backwards compatibility.
  if (isPlainLang(lang)) return code ? [{ kind: "plain", text: code }] : [];
  const key = lang.trim().toLowerCase();
  const words = keywordsFor(key);
  const lineComment = LINE_COMMENT[key];
  const blockComment = BLOCK_COMMENT[key];
  const out: Token[] = [];
  let i = 0;

  const push = (kind: TokenKind, text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  };

  while (i < code.length) {
    const rest = code.slice(i);

    // Block comment (may span lines)
    if (blockComment && rest.startsWith(blockComment[0])) {
      const end = code.indexOf(blockComment[1], i + blockComment[0].length);
      const stop = end === -1 ? code.length : end + blockComment[1].length;
      push("comment", code.slice(i, stop));
      i = stop;
      continue;
    }
    // Line comment
    if (lineComment && rest.startsWith(lineComment)) {
      const nl = code.indexOf("\n", i);
      const stop = nl === -1 ? code.length : nl;
      push("comment", code.slice(i, stop));
      i = stop;
      continue;
    }
    // Strings: single / double / backtick quotes, with backslash escaping handled
    const quote = code[i];
    if (quote === '"' || quote === "'" || quote === "`") {
      let j = i + 1;
      while (j < code.length) {
        if (code[j] === "\\") {
          j += 2;
          continue;
        }
        if (code[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      push("string", code.slice(i, j));
      i = j;
      continue;
    }
    // Numbers (including decimals / hex / underscores)
    if (/[0-9]/.test(code[i])) {
      let j = i + 1;
      while (j < code.length && /[0-9a-fA-FxX._]/.test(code[j])) j++;
      push("number", code.slice(i, j));
      i = j;
      continue;
    }
    // Identifiers / keywords
    if (isWord(code[i])) {
      let j = i + 1;
      while (j < code.length && isWordPart(code[j])) j++;
      const word = code.slice(i, j);
      push(words.has(word.toLowerCase()) ? "keyword" : "plain", word);
      i = j;
      continue;
    }
    push("plain", code[i]);
    i += 1;
  }
  return out;
}

/** Build a safe HTML fragment from tokens (only used to wrap existing text nodes in spans; never enters the IR). */
export function highlightHtml(code: string, lang: string): string {
  const cls: Record<TokenKind, string> = {
    plain: "",
    comment: "cm",
    keyword: "kw",
    string: "st",
    number: "nu",
  };
  return tokenize(code, lang)
    .map((t) => {
      const text = t.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      return cls[t.kind] ? `<span class="${cls[t.kind]}">${text}</span>` : text;
    })
    .join("");
}
