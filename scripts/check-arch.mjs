#!/usr/bin/env node
/**
 * Architecture check — the rules that `tsc` cannot see.
 *
 * Dependency shape is the one property of a codebase that decays silently: nothing breaks when
 * `core` starts importing `ui`, it just stops being possible to reason about or test the core
 * without a DOM. The same is true of cycles: a 146-module graph with 0 cycles is a fact today and
 * nobody notices the first 3-cycle introduced by a convenient import.
 *
 * So these are checked, not hoped for. Every rule below is a statement someone would otherwise
 * have to keep in their head:
 *
 *   no-cycles       an import cycle means two modules are really one, split badly
 *   layering        core knows nothing about React; ui knows nothing about plugin wiring
 *   leaf-types      the IR is data only — if it imports the world, everything inherits the world
 *   parser-first    the parser must not depend on the views it feeds
 *   no-dead-imports every relative import resolves (a rename that missed a file)
 *   no-test-leaks   app code never imports a `.test.ts`
 *   fan-in          no module becomes a second centre of gravity (allowlist for the legit hubs)
 *   root-size       the composition root stays a composition root (A4: App.tsx <= 410 lines)
 *   facade-size     the Workspace facade stays a facade (A5: workspace.ts <= 250 lines)
 *   security-ratchet  two review fixes stay fixed: split URL whitelist, scoped native FS commands
 *
 * Usage: node scripts/check-arch.mjs [--verbose]
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// See scripts/lint.mjs: URL.pathname yields `E:\E:\...` once joined on Windows.
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC = join(ROOT, "src");
const VERBOSE = process.argv.includes("--verbose");

/* ---------------------------------- discovery ---------------------------------- */

const MODULES = [];
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else if (/\.(ts|tsx)$/.test(entry)) MODULES.push(full);
  }
}
walk(SRC);

const rel = (file) => relative(ROOT, file).replaceAll("\\", "/");
const isTest = (file) => /\.test\.tsx?$/.test(file);

/** Strip comments so a commented-out import cannot satisfy or violate a rule. */
function withoutComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/[^\n]*/g, (match, lead) => lead + " ".repeat(match.length - lead.length));
}

/** Every module specifier in a file: static imports, re-exports and dynamic `import()`. */
function specifiers(text) {
  const code = withoutComments(text);
  const found = [];
  for (const match of code.matchAll(
    /(?:from\s+|import\s*\(\s*|export\s+\*\s+from\s+|require\s*\(\s*)["'`]([^"'`]+)["'`]/g,
  )) {
    found.push(match[1]);
  }
  return found;
}

function resolveSpecifier(fromFile, spec) {
  if (!spec.startsWith(".")) return null;
  const base = resolve(dirname(fromFile), spec);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.json`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ];
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      /* try the next shape */
    }
  }
  return null;
}

/* ------------------------------------ graph ------------------------------------ */

const edges = new Map(); // module -> Set<module>
const dead = [];

for (const file of MODULES) {
  const targets = new Set();
  for (const spec of specifiers(readFileSync(file, "utf8"))) {
    const target = resolveSpecifier(file, spec);
    if (!target) {
      if (spec.startsWith(".")) dead.push(`${rel(file)} → ${spec}`);
      continue;
    }
    targets.add(target);
  }
  edges.set(file, targets);
}

/* ------------------------------------ rules ------------------------------------ */

/**
 * Layer rules. `from` matches a path prefix; `deny` lists prefixes the module may not reach.
 *
 * Written as data because the value is in reading them in one place: the whole architecture fits
 * in eight lines, which is the point.
 */
const LAYERS = [
  {
    from: "src/core/",
    deny: ["src/ui/", "src/plugins/", "src/App.tsx"],
    why: "core must run without React or the plugin loader",
  },
  {
    from: "src/ui/",
    deny: ["src/plugins/", "src/App.tsx"],
    why: "plugin wiring belongs to the composition root",
  },
  {
    from: "src/core/ir/",
    deny: ["src/ui/", "src/core/view/", "src/core/export/", "src/core/parser/"],
    why: "the IR is data; nothing it imports should leak back into it",
  },
  {
    from: "src/core/parser/",
    deny: ["src/core/view/", "src/core/export/", "src/ui/"],
    why: "the parser is fed by the views, it must not depend on them",
  },
  // export may use view's pure renderers (tokenize, diagram export): one highlighter for both
  // surfaces is the point. The reverse direction would make the editor depend on a format.
  {
    from: "src/core/view/",
    deny: ["src/core/export/", "src/ui/"],
    why: "the view must not depend on an export format",
  },
  {
    from: "src/i18n/",
    deny: ["src/core/", "src/ui/", "src/plugins/", "src/App.tsx"],
    why: "translations are a leaf",
  },
];

const FAN_IN_ALLOWED = new Map([
  // The parser is where `Change` and `parseMarkdown` live: everything that touches a document
  // ends up here. Legitimate, but the ceiling is the point — 43 modules today, and moving the
  // `Change` type into core/ir would drop it by a dozen.
  ["src/core/parser/markdown.ts", 60],
  // Every host-rendered dialog and panel imports the translation leaf directly; G15/G16 added
  // the AI and sync surfaces, so the ceiling tracks the number of UI surfaces rather than modules.
  // The help dialogs and language picker add two more host-rendered surfaces; G5 added the
  // frontmatter-card and embed-card render helpers; G6 added the quick-switch dialog and its
  // wiring hook, both reading t() live. The custom prompt editor and the find/replace
  // hook, the split editor surface and the image annotator are more such surfaces.
  // The external-edit conflict resolver dialog is another host-rendered surface.
  // Each is a distinct host-rendered surface.
  ["src/i18n/index.ts", 58],
  ["src/ui/Icon.tsx", 30],
  ["src/core/ir/types.ts", 30],
  // The persistence port is a legitimate hub: every module that stores anything imports it,
  // which is the point. It is a leaf (no imports from ui/plugins/App), so the fan-in is cheap.
  ["src/core/persist.ts", 40],
  // The plugin runtime is the single type hub for every plugin module and host panel; A7 put the
  // explicit run context there, so fan-in grows with each bundled plugin rather than by accident.
  ["src/core/plugin/runtime.ts", 30],
]);
const FAN_IN_LIMIT = 20;

function checkLayers() {
  const violations = [];
  for (const [file, targets] of edges) {
    const name = rel(file);
    // A test exists precisely to assert across layers ("does the export reuse the editor's
    // highlighter?"). Excluding them keeps the rule about production code, where it has teeth.
    if (isTest(file)) continue;
    for (const layer of LAYERS) {
      if (!name.startsWith(layer.from)) continue;
      for (const target of targets) {
        const targetName = rel(target);
        if (!layer.deny.some((prefix) => targetName.startsWith(prefix))) continue;
        violations.push(`${name} → ${targetName}\n    ${layer.why}`);
      }
    }
  }
  return violations;
}

function checkCycles() {
  const state = new Map();
  const stack = [];
  const found = [];
  const visit = (node) => {
    const current = state.get(node);
    if (current === "done") return;
    if (current === "open") {
      const at = stack.indexOf(node);
      found.push([...stack.slice(at), node].map(rel).join("\n    → "));
      return;
    }
    state.set(node, "open");
    stack.push(node);
    for (const next of edges.get(node) ?? []) visit(next);
    stack.pop();
    state.set(node, "done");
  };
  for (const file of MODULES) visit(file);
  return found;
}

function checkDeadImports() {
  return dead;
}

function checkTestLeaks() {
  const leaks = [];
  for (const [file, targets] of edges) {
    if (isTest(file)) continue;
    for (const target of targets) {
      if (isTest(target)) leaks.push(`${rel(file)} → ${rel(target)}`);
    }
  }
  return leaks;
}

function checkFanIn() {
  const counts = new Map();
  for (const [, targets] of edges) {
    for (const target of targets) counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const violations = [];
  for (const [file, count] of ranked) {
    const name = rel(file);
    const allowed = FAN_IN_ALLOWED.get(name) ?? FAN_IN_LIMIT;
    if (count > allowed)
      violations.push(`${name} is imported by ${count} modules (limit ${allowed})`);
  }
  return { violations, ranked };
}

/* --------------------------- composition root size --------------------------- */

/**
 * A4's acceptance criterion, enforced rather than remembered: once the root grows past four
 * hundred lines it is quietly accumulating state that belongs in a domain hook again. The
 * generic 1400-line ratchet cannot catch that, so this rule is deliberately stricter.
 */
function checkRootSize() {
  const file = join(ROOT, "src/App.tsx");
  const lines = readFileSync(file, "utf8").split("\n").length;
  return lines > 410 ? [`src/App.tsx is ${lines} lines (limit 410)`] : [];
}

/**
 * A5's acceptance criterion, enforced: a facade that grows back past 250 lines is accumulating
 * responsibilities that belong in one of the workspace layers again.
 */
function checkFacadeSize() {
  const file = join(ROOT, "src/core/workspace.ts");
  const lines = readFileSync(file, "utf8").split("\n").length;
  return lines > 250 ? [`src/core/workspace.ts is ${lines} lines (limit 250)`] : [];
}

/* --------------------------- security ratchet (R-050) --------------------------- */

/**
 * Two fixes from the 2026-12-21 review are one-line regressions: merging the split URL
 * whitelist back into one `SAFE_URL` re-opens the SVG-XSS vector, and dropping `root` from a
 * native FS command re-opens workspace traversal. Both are invisible to tsc. Pin them here so a
 * future edit fails `npm run check` instead of silently reintroducing either hole.
 *
 * These read the two source files directly rather than going through the module graph: the
 * invariants are about literal declarations (a regex constant, a command signature), not about
 * import shape. Comments are stripped first so a note like "do not use SAFE_URL" cannot trip it.
 */
function checkSecurityRatchet() {
  const violations = [];

  const sanitize = withoutComments(readFileSync(join(SRC, "core/text/sanitize.ts"), "utf8"));
  if (
    !/\bconst\s+SAFE_HREF_URL\s*=/.test(sanitize) ||
    !/\bconst\s+SAFE_SRC_URL\s*=/.test(sanitize)
  ) {
    violations.push(
      "sanitize.ts: href/src URL whitelists must stay separate (SAFE_HREF_URL + SAFE_SRC_URL)",
    );
  }
  if (/\bSAFE_URL\b/.test(sanitize)) {
    violations.push("sanitize.ts: a merged SAFE_URL would allow data: in href (SVG-XSS vector)");
  }
  const hrefDecl = sanitize.match(/SAFE_HREF_URL\s*=\s*([^\n]+)/)?.[1] ?? "";
  const srcDecl = sanitize.match(/SAFE_SRC_URL\s*=\s*([^\n]+)/)?.[1] ?? "";
  if (/data:/i.test(hrefDecl))
    violations.push("sanitize.ts: SAFE_HREF_URL must not allow data: URIs");
  if (/svg\+xml/i.test(srcDecl))
    violations.push("sanitize.ts: SAFE_SRC_URL must not allow image/svg+xml (active content)");

  const fsRs = withoutComments(readFileSync(join(ROOT, "src-tauri/src/fs.rs"), "utf8"));
  const scopedCommands = [
    "fs_read_markdown",
    "fs_write_markdown",
    "fs_trash_markdown",
    "fs_trash_folder",
    "fs_rename_markdown",
  ];
  for (const cmd of scopedCommands) {
    const signature = fsRs.match(
      new RegExp(`pub\\s+fn\\s+${cmd}\\s*\\(([\\s\\S]*?)\\)\\s*->`),
    )?.[1];
    if (!signature) {
      violations.push(`fs.rs: ${cmd} signature not found (command renamed or removed?)`);
      continue;
    }
    if (!/\broot\s*:\s*Option\s*<\s*String\s*>/.test(signature))
      violations.push(`fs.rs: ${cmd} must accept root: Option<String> (workspace boundary)`);
  }
  if (!/\bfn\s+scoped_path\s*\(/.test(fsRs))
    violations.push("fs.rs: scoped_path boundary helper must exist");
  if (!/\bfn\s+scoped_markdown_path\s*\(/.test(fsRs))
    violations.push("fs.rs: scoped_markdown_path boundary helper must exist");

  return violations;
}

/* ------------------------------------ report ------------------------------------ */

const checks = [
  ["no-cycles", checkCycles()],
  ["layering", checkLayers()],
  ["no-dead-imports", checkDeadImports()],
  ["no-test-leaks", checkTestLeaks()],
  ["fan-in", checkFanIn().violations],
  ["root-size", checkRootSize()],
  ["facade-size", checkFacadeSize()],
  ["security-ratchet", checkSecurityRatchet()],
];

const edgeCount = [...edges.values()].reduce((sum, set) => sum + set.size, 0);
console.log(`arch: ${MODULES.length} modules, ${edgeCount} edges`);

let failed = 0;
for (const [name, violations] of checks) {
  const ok = violations.length === 0;
  if (!ok) failed += 1;
  console.log(
    `  ${ok ? "ok  " : "FAIL"}  ${name.padEnd(18)} ${ok ? "" : `${violations.length} violation(s)`}`,
  );
  if (!ok) for (const violation of violations.slice(0, 20)) console.log(`      ${violation}`);
}

if (VERBOSE) {
  const { ranked } = checkFanIn();
  console.log("\nfan-in:");
  for (const [file, count] of ranked.slice(0, 10))
    console.log(`  ${String(count).padStart(3)}  ${rel(file)}`);
}

if (failed) {
  console.log(`\narch: ${failed} check(s) failed`);
  process.exit(1);
}
console.log("\narch: clean");
