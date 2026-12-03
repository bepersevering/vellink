/**
 * Fence-language catalog for the code-block language picker (G8).
 *
 * Two jobs, both pure:
 * 1. Offer a searchable list of languages a writer can pick without leaving WYSIWYG.
 * 2. Resolve what the fence actually says (`js`, `JS`, `JavaScript`, `c++`) to one
 *    canonical id, so the picker can tick the right row and the tokenizer can share
 *    one comment/keyword table.
 *
 * The catalog never rewrites the document: if a user typed ```` ```node ```` we keep
 * `node` on disk. Normalisation is for *matching* only, which is why `canonicalLang`
 * and `langLabel` are separate from anything that mutates a node attribute.
 */

export interface CodeLang {
  /** Canonical id — what we write into the fence when the user picks this row. */
  id: string;
  /** Display name in the picker (product names are not translated). */
  label: string;
  /** Other spellings that must resolve to this id. */
  aliases?: readonly string[];
}

/**
 * Ordered by how often a Markdown writer reaches for it, not alphabetically:
 * the first screenful of the picker should cover the common cases.
 */
export const CODE_LANGS: readonly CodeLang[] = [
  { id: "text", label: "Plain text", aliases: ["plain", "txt", "none", "nohighlight"] },
  { id: "markdown", label: "Markdown", aliases: ["md", "mdx"] },
  { id: "javascript", label: "JavaScript", aliases: ["js", "mjs", "cjs", "node"] },
  { id: "typescript", label: "TypeScript", aliases: ["ts"] },
  { id: "jsx", label: "JSX" },
  { id: "tsx", label: "TSX" },
  { id: "json", label: "JSON", aliases: ["jsonc", "json5"] },
  { id: "yaml", label: "YAML", aliases: ["yml"] },
  { id: "toml", label: "TOML" },
  { id: "ini", label: "INI", aliases: ["conf", "properties", "env", "dotenv"] },
  { id: "python", label: "Python", aliases: ["py", "python3"] },
  { id: "java", label: "Java" },
  { id: "kotlin", label: "Kotlin", aliases: ["kt", "kts"] },
  { id: "scala", label: "Scala" },
  { id: "groovy", label: "Groovy", aliases: ["gradle"] },
  { id: "c", label: "C" },
  { id: "cpp", label: "C++", aliases: ["c++", "cxx", "cc", "hpp"] },
  { id: "csharp", label: "C#", aliases: ["cs", "c#", "dotnet"] },
  { id: "go", label: "Go", aliases: ["golang"] },
  { id: "rust", label: "Rust", aliases: ["rs"] },
  { id: "ruby", label: "Ruby", aliases: ["rb"] },
  { id: "php", label: "PHP" },
  { id: "swift", label: "Swift" },
  { id: "dart", label: "Dart" },
  { id: "lua", label: "Lua" },
  { id: "r", label: "R", aliases: ["rscript"] },
  { id: "matlab", label: "MATLAB", aliases: ["octave"] },
  { id: "julia", label: "Julia", aliases: ["jl"] },
  { id: "haskell", label: "Haskell", aliases: ["hs"] },
  { id: "elixir", label: "Elixir", aliases: ["ex", "exs"] },
  { id: "erlang", label: "Erlang", aliases: ["erl"] },
  { id: "clojure", label: "Clojure", aliases: ["clj", "cljs"] },
  { id: "bash", label: "Shell", aliases: ["sh", "shell", "zsh", "console", "terminal"] },
  { id: "powershell", label: "PowerShell", aliases: ["ps1", "pwsh", "posh"] },
  { id: "batch", label: "Batch", aliases: ["bat", "cmd", "dos"] },
  { id: "sql", label: "SQL", aliases: ["mysql", "postgres", "postgresql", "sqlite", "plsql"] },
  { id: "html", label: "HTML", aliases: ["htm", "xhtml"] },
  { id: "xml", label: "XML", aliases: ["svg", "rss", "plist"] },
  { id: "css", label: "CSS" },
  { id: "scss", label: "SCSS", aliases: ["sass"] },
  { id: "less", label: "Less" },
  { id: "vue", label: "Vue" },
  { id: "svelte", label: "Svelte" },
  { id: "graphql", label: "GraphQL", aliases: ["gql"] },
  { id: "protobuf", label: "Protocol Buffers", aliases: ["proto"] },
  { id: "dockerfile", label: "Dockerfile", aliases: ["docker", "containerfile"] },
  { id: "makefile", label: "Makefile", aliases: ["make", "cmake"] },
  { id: "nginx", label: "Nginx" },
  { id: "diff", label: "Diff", aliases: ["patch"] },
  { id: "plantuml", label: "PlantUML", aliases: ["puml", "uml"] },
  { id: "mermaid", label: "Mermaid", aliases: ["mmd"] },
  { id: "flow", label: "Flowchart", aliases: ["flowchart"] },
  { id: "seq", label: "Sequence diagram", aliases: ["sequence", "seqdiag"] },
  { id: "latex", label: "LaTeX", aliases: ["tex"] },
  // Extended catalog: broad editor parity. Still curated by family, not alphabetical.
  { id: "perl", label: "Perl", aliases: ["pl", "pm"] },
  { id: "awk", label: "Awk", aliases: ["gawk", "mawk"] },
  { id: "sed", label: "Sed" },
  { id: "tcl", label: "Tcl", aliases: ["tk"] },
  { id: "fish", label: "Fish", aliases: ["fishshell"] },
  { id: "racket", label: "Racket", aliases: ["rkt"] },
  { id: "scheme", label: "Scheme", aliases: ["scm", "guile"] },
  { id: "lisp", label: "Lisp", aliases: ["lsp", "common-lisp", "cl"] },
  { id: "fsharp", label: "F#", aliases: ["fs", "fsi", "f#"] },
  { id: "ocaml", label: "OCaml", aliases: ["ml", "mli"] },
  { id: "nim", label: "Nim", aliases: ["nimlang"] },
  { id: "crystal", label: "Crystal", aliases: ["cr"] },
  { id: "d", label: "D", aliases: ["dlang"] },
  { id: "zig", label: "Zig" },
  { id: "pascal", label: "Pascal", aliases: ["pas", "delphi", "objectpascal"] },
  { id: "fortran", label: "Fortran", aliases: ["f90", "f95", "for"] },
  { id: "cobol", label: "COBOL", aliases: ["cob"] },
  { id: "ada", label: "Ada", aliases: ["adb", "ads"] },
  { id: "prolog", label: "Prolog", aliases: ["plg", "pro"] },
  { id: "smalltalk", label: "Smalltalk", aliases: ["st80"] },
  { id: "forth", label: "Forth", aliases: ["fth"] },
  { id: "objectivec", label: "Objective-C", aliases: ["objc", "objective-c"] },
  { id: "verilog", label: "Verilog", aliases: ["v"] },
  { id: "vhdl", label: "VHDL", aliases: ["vhd"] },
  { id: "systemverilog", label: "SystemVerilog", aliases: ["sv"] },
  { id: "solidity", label: "Solidity", aliases: ["sol"] },
  { id: "glsl", label: "GLSL" },
  { id: "hlsl", label: "HLSL", aliases: ["fx"] },
  { id: "wat", label: "WebAssembly", aliases: ["wasm", "webassembly"] },
  { id: "assembly", label: "Assembly", aliases: ["asm", "nasm", "x86asm"] },
  { id: "cypher", label: "Cypher", aliases: ["cypherql"] },
  { id: "sparql", label: "SPARQL", aliases: ["rq"] },
  { id: "hcl", label: "HCL", aliases: ["terraform", "tf"] },
  { id: "csv", label: "CSV" },
  { id: "tsv", label: "TSV" },
  { id: "thrift", label: "Thrift" },
  { id: "capnp", label: "Cap'n Proto", aliases: ["capnproto"] },
  { id: "graphviz", label: "Graphviz", aliases: ["dot", "gv"] },
  { id: "regex", label: "Regex", aliases: ["regexp", "re"] },
  { id: "http", label: "HTTP" },
  { id: "bibtex", label: "BibTeX", aliases: ["bib"] },
  { id: "ebnf", label: "EBNF", aliases: ["bnf", "grammar"] },
  { id: "handlebars", label: "Handlebars", aliases: ["hbs", "mustache"] },
  { id: "jinja2", label: "Jinja2", aliases: ["jinja", "j2"] },
  { id: "liquid", label: "Liquid" },
  { id: "erb", label: "ERB" },
  { id: "pug", label: "Pug", aliases: ["jade"] },
  { id: "haml", label: "Haml" },
  { id: "slim", label: "Slim" },
  { id: "twig", label: "Twig" },
  { id: "ejs", label: "EJS" },
  { id: "asciidoc", label: "AsciiDoc", aliases: ["adoc"] },
  { id: "restructuredtext", label: "reStructuredText", aliases: ["rst", "rest"] },
  { id: "org", label: "Org mode", aliases: ["orgmode"] },
  { id: "textile", label: "Textile" },
  { id: "mediawiki", label: "MediaWiki", aliases: ["wiki"] },
  { id: "roff", label: "Roff", aliases: ["man", "groff"] },
  { id: "stylus", label: "Stylus", aliases: ["styl"] },
  { id: "nix", label: "Nix" },
  { id: "cue", label: "CUE" },
  { id: "dhall", label: "Dhall" },
  { id: "rego", label: "Rego", aliases: ["opa"] },
  { id: "bicep", label: "Bicep" },
  { id: "promql", label: "PromQL", aliases: ["prometheus"] },
  { id: "kusto", label: "Kusto", aliases: ["kql"] },
  { id: "gcode", label: "G-code", aliases: ["gco", "g-code"] },
  { id: "elm", label: "Elm" },
  { id: "purescript", label: "PureScript", aliases: ["purs"] },
];

/** Canonical id → entry. */
const BY_ID = new Map<string, CodeLang>();
/** Any spelling (id, alias) → canonical id. */
const BY_SPELLING = new Map<string, string>();

for (const lang of CODE_LANGS) {
  BY_ID.set(lang.id, lang);
  BY_SPELLING.set(lang.id, lang.id);
  for (const alias of lang.aliases ?? []) BY_SPELLING.set(alias, lang.id);
}

/**
 * Languages that must stay uncoloured even though the keyword table would match words.
 * Deliberately excludes the empty string: a fence without a language keeps the generic
 * keyword pass (that behaviour predates the picker and existing documents rely on it).
 */
const PLAIN: ReadonlySet<string> = new Set(["text", "plain", "txt", "none", "nohighlight"]);

/** Normalise a fence language for matching: trim, lower-case, drop dialect suffixes. */
function spelling(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Canonical id for any spelling, or the trimmed raw value when unknown.
 * Unknown languages are returned as-is so a custom `protobuf2` still displays.
 */
export function canonicalLang(raw: string): string {
  const key = spelling(raw);
  if (!key) return "";
  return BY_SPELLING.get(key) ?? key;
}

/** True when the fence explicitly asks for plain text (no tokenising at all). */
export function isPlainLang(raw: string): boolean {
  return PLAIN.has(canonicalLang(raw));
}

/**
 * Human-readable name: the catalog label when known, otherwise what the user typed.
 * Returns "" for an empty fence so callers can substitute their own "Plain text".
 */
export function langLabel(raw: string): string {
  const key = spelling(raw);
  if (!key) return "";
  const id = BY_SPELLING.get(key) ?? key;
  return BY_ID.get(id)?.label ?? raw.trim();
}

/**
 * Case-insensitive search over id, label and aliases. An empty query returns the
 * catalog in its curated order. Exact matches sort first so typing `go` does not
 * bury Go under Django-ish partials.
 */
export function searchLangs(query: string): CodeLang[] {
  const q = spelling(query);
  if (!q) return [...CODE_LANGS];
  const exact: CodeLang[] = [];
  const prefix: CodeLang[] = [];
  const loose: CodeLang[] = [];

  for (const lang of CODE_LANGS) {
    const id = lang.id;
    const label = spelling(lang.label);
    const aliases = (lang.aliases ?? []).map(spelling);
    if (id === q || label === q || aliases.includes(q)) exact.push(lang);
    else if (id.startsWith(q) || label.startsWith(q) || aliases.some((a) => a.startsWith(q)))
      prefix.push(lang);
    else if (label.includes(q) || id.includes(q) || aliases.some((a) => a.includes(q)))
      loose.push(lang);
  }
  return [...exact, ...prefix, ...loose];
}

/** The id to write into the fence when the user picks a row (or types a custom value). */
export function fenceLangFor(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const key = spelling(trimmed);
  // Pick the canonical spelling so `js` becomes `javascript`; unknown stays verbatim.
  return BY_SPELLING.get(key) ?? trimmed;
}
