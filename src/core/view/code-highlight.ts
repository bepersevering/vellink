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

// Extended families. Each new language maps to one of these rather than shipping its own
// table — the point is "code isn't monochrome", not IDE-grade accuracy.
const ML = (
  "let in val rec fun fn match with type module sig struct functor of datatype exception " +
  "if then else begin end and or not ref mutable private external include open"
).split(/\s+/);

const LISP = (
  "defun defmacro defvar defparameter lambda let let* cond if when unless progn quote " +
  "car cdr cons nil setq loop for in do and or not map reduce apply"
).split(/\s+/);

const PASCAL = (
  "program unit uses interface implementation var const type begin end if then else " +
  "for do while repeat until function procedure record array of nil true false div mod"
).split(/\s+/);

const FORTRAN = (
  "program module use implicit none integer real character logical dimension allocatable " +
  "do end if then else elseif call function subroutine return contain read write print"
).split(/\s+/);

const HDL = (
  "module endmodule input output inout wire reg always initial assign begin end if else " +
  "case endcase posedge negedge entity architecture signal process generic port"
).split(/\s+/);

const ASM = (
  "mov add sub mul div inc dec cmp test jmp je jne jz jnz call ret push pop lea nop " +
  "section global extern byte word dword qword org align"
).split(/\s+/);

const QUERY = (
  "select match optional return where create delete set remove distinct as order by limit " +
  "skip group having with union all filter count sum avg min max property"
).split(/\s+/);

const CONFIG = (
  "resource provider variable output module data locals terraform backend required_providers " +
  "true false null for in if else"
).split(/\s+/);

const TEMPLATE = (
  "if else elseif endif for endfor each endeach block endblock extends include set with " +
  "macro endmacro raw endraw define enddefine when unless case"
).split(/\s+/);

const SHARED_C_LIKE = [
  ...C_LIKE,
  "my our local sub use package require print warn die eval qw state goto unless elsif",
  "mut self exposed static inline typedef enum union sizeof volatile restrict",
  "fn let mut impl trait pub mod use crate match loop self where type ref",
].flatMap((s) => s.split(/\s+/));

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
  // Extended catalog
  perl: SHARED_C_LIKE,
  awk: SHARED_C_LIKE,
  sed: SHARED_C_LIKE,
  tcl: SHARED_C_LIKE,
  fish: SHELL,
  racket: LISP,
  scheme: LISP,
  lisp: LISP,
  fsharp: ML,
  ocaml: ML,
  elm: ML,
  purescript: ML,
  nim: PYTHON,
  crystal: RUBY,
  d: SHARED_C_LIKE,
  zig: SHARED_C_LIKE,
  pascal: PASCAL,
  fortran: FORTRAN,
  cobol: PASCAL,
  ada: PASCAL,
  prolog: LISP,
  smalltalk: RUBY,
  forth: ASM,
  objectivec: SHARED_C_LIKE,
  verilog: HDL,
  vhdl: HDL,
  systemverilog: HDL,
  solidity: SHARED_C_LIKE,
  glsl: SHARED_C_LIKE,
  hlsl: SHARED_C_LIKE,
  wat: LISP,
  assembly: ASM,
  cypher: QUERY,
  sparql: QUERY,
  hcl: CONFIG,
  rego: CONFIG,
  cue: CONFIG,
  bicep: CONFIG,
  nix: CONFIG,
  dhall: ML,
  promql: QUERY,
  kusto: QUERY,
  handlebars: TEMPLATE,
  jinja2: TEMPLATE,
  liquid: TEMPLATE,
  erb: TEMPLATE,
  pug: TEMPLATE,
  haml: TEMPLATE,
  slim: TEMPLATE,
  twig: TEMPLATE,
  ejs: TEMPLATE,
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
  // Extended catalog — hash-comment family
  perl: "#",
  pl: "#",
  awk: "#",
  sed: "#",
  tcl: "#",
  fish: "#",
  nim: "#",
  crystal: "#",
  racket: ";",
  scheme: ";",
  forth: "\\",
  pascal: "//",
  fortran: "!",
  cobol: "*>",
  ada: "--",
  vhdl: "--",
  dhall: "--",
  asm: ";",
  nasm: ";",
  wat: ";;",
  cypher: "//",
  sparql: "#",
  hcl: "#",
  terraform: "#",
  tf: "#",
  rego: "#",
  nix: "#",
  bibtex: "%",
  asciidoc: "//",
  adoc: "//",
  org: "#",
  promql: "#",
  kusto: "//",
  stylus: "//",
  gcode: ";",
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
  // Extended catalog — C-style block comments
  perl: ["/*", "*/"],
  awk: ["/*", "*/"],
  tcl: ["/*", "*/"],
  nim: ["#[", "]#"],
  crystal: ["/*", "*/"],
  d: ["/*", "*/"],
  zig: ["/*", "*/"],
  pascal: ["{", "}"],
  objectivec: ["/*", "*/"],
  solidity: ["/*", "*/"],
  glsl: ["/*", "*/"],
  hlsl: ["/*", "*/"],
  systemverilog: ["/*", "*/"],
  verilog: ["/*", "*/"],
  cypher: ["/*", "*/"],
  sparql: ["/*", "*/"],
  hcl: ["/*", "*/"],
  rego: ["/*", "*/"],
  cue: ["/*", "*/"],
  bicep: ["/*", "*/"],
  stylus: ["/*", "*/"],
  graphviz: ["/*", "*/"],
  thrift: ["/*", "*/"],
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
    // Line comment (an empty delimiter would match everywhere and stall the loop)
    if (lineComment && lineComment.length > 0 && rest.startsWith(lineComment)) {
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
