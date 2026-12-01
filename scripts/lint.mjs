#!/usr/bin/env node
/**
 * Project lint — zero dependencies, on purpose.
 *
 * `typescript-eslint` pins `typescript < 6.1`, and this project is on TS 7, so the usual stack is
 * not installable. That turned out to be a blessing: everything worth guarding here lives at the
 * *text* level (imports, globals, identifiers, file size), while the things that need real types
 * (unused vars, narrowing, exhaustiveness) are already enforced by `tsc` with `strict` +
 * `noUnused*`. A 100-package dependency tree would buy nothing but a second way to fail.
 *
 * The scanner is a small tokeniser rather than a set of regexes over raw text: comments and
 * string/template literals are blanked out first (keeping offsets, so line numbers stay right).
 * Without that step, `// localStorage is slow` would count as a violation and `"no-console"` in a
 * string would look like a call.
 *
 * Known limitation: regular-expression literals are not detected, so a pattern that literally
 * contains `localStorage` or `TODO` would be flagged. None exist today; if one becomes necessary,
 * move it into a constant and reference it.
 *
 * Usage:
 *   node scripts/lint.mjs             # check
 *   node scripts/lint.mjs --update    # rewrite the ratchet baseline to the current numbers
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const SRC = join(ROOT, "src");
const BASELINE_FILE = join(ROOT, "scripts", "lint-baseline.json");
const UPDATE = process.argv.includes("--update");

/* ------------------------------- file discovery ------------------------------- */

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

/** Tests get a pass on `any` (fixtures) and console (debug output), but not on layering. */
const isTest = (file) => /\.test\.tsx?$/.test(file);
/** Scripts and build glue are Node programs: console is their interface. */
const rel = (file) => relative(ROOT, file).replaceAll("\\", "/");

/* --------------------------------- tokeniser --------------------------------- */

/**
 * Blank out comments and string literals, preserving length and newlines.
 *
 * Template literals are treated as opaque: code inside `${…}` is skipped too. That is acceptable
 * for these rules (nobody writes `console.log` inside an interpolation) and keeps the scanner
 * small enough to be obviously correct.
 */
function strip(text) {
  let out = "";
  let state = "code";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (state === "code") {
      if (ch === "/" && next === "/") {
        state = "line";
        out += "  ";
        i += 1;
        continue;
      }
      if (ch === "/" && next === "*") {
        state = "block";
        out += "  ";
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        state = ch;
        out += " ";
        continue;
      }
      out += ch;
      continue;
    }

    if (state === "line") {
      if (ch === "\n") {
        state = "code";
        out += "\n";
      } else out += " ";
      continue;
    }

    if (state === "block") {
      if (ch === "*" && next === "/") {
        state = "code";
        out += "  ";
        i += 1;
        continue;
      }
      out += ch === "\n" ? "\n" : " ";
      continue;
    }

    // Inside a string literal
    if (ch === "\\") {
      out += "  ";
      i += 1;
      continue;
    }
    if (ch === state) {
      state = "code";
      out += " ";
      continue;
    }
    out += ch === "\n" ? "\n" : " ";
  }
  return out;
}

/* ---------------------------------- rules ---------------------------------- */

/**
 * Allowed to touch `localStorage` directly.
 *
 * A9 lands before A3 (the persistence port), so the honest thing today is a ratchet: the list
 * cannot grow, and emptying it is exactly what A3 means by "done".
 */
const STORAGE_ALLOWED = new Set([
  "src/core/settings.ts",
  "src/core/revision-store.ts",
  "src/core/workspace-storage.ts",
  "src/core/theme-pack-store.ts",
  "src/core/workspace.ts",
  "src/core/workspace-fs.ts",
  "src/core/workspace-env.ts",
  "src/core/seed.ts",
  "src/core/templates.ts",
  "src/core/goals.ts",
  "src/core/tabs.ts",
  "src/core/asset.ts",
  "src/core/image-host.ts",
  "src/core/vfs/credentials.ts",
  "src/plugins/loader.ts",
  "src/i18n/index.ts",
  "src/App.tsx",
  "src/ui/ExportDialog.tsx",
  "src/ui/FileDrawer.tsx",
  "src/ui/useUpdater.ts",
]);

/** Console is a tool interface, not an app interface. Diagnostics (A2) will own the rest. */
const CONSOLE_ALLOWED = new Set(["src/core/log.ts", "scripts/"]);

/** Files whose size is already over the limit; each may not grow. Shrinks as A4/A5 land. */
const MAX_LINES = 1400;
/**
 * Room for a real edit (an import, a field, a few lines of wiring) without a failing build.
 *
 * A ratchet with zero slack would block every change to these files until they are split — which
 * is not what "stop growing" means. 25 lines still cannot hide a new feature.
 */
const SIZE_SLACK = 25;

const RULES = [
  {
    id: "no-explicit-any",
    test: (line) => line.match(/(:\s*any\b|\bas\s+any\b|<any>|any\[\])/g),
    message: "explicit `any` — use a precise type or `unknown` and narrow it",
    skipTests: false,
  },
  {
    id: "no-local-storage",
    test: (line) => line.match(/\blocalStorage\b|\bsessionStorage\b/g),
    message: "use core/persist (A3) instead of touching web storage directly",
    allow: STORAGE_ALLOWED,
    // Tests exercise the storage path itself (locale persistence); that is not a layering breach.
    skipTests: true,
  },
  {
    id: "no-console",
    test: (line) => line.match(/\bconsole\s*\.\s*(log|debug|info|warn|error|trace)\s*\(/g),
    message: "log through core/diagnostics (A2); console is for scripts only",
    allow: CONSOLE_ALLOWED,
    skipTests: true,
  },
  {
    id: "no-debt-markers",
    raw: true,
    test: (code) => code.match(/\b(TODO|FIXME|HACK|XXX)\b/g),
    message: "no TODO/FIXME — open a numbered item instead of leaving a note",
  },
];

/** Count matches per file, with line numbers, on stripped source. */
function scan(file, source) {
  const code = strip(source);
  const lines = code.split("\n");
  // Debt markers live in comments, which `code` has blanked out — those rules read raw text.
  const rawLines = source.split("\n");
  const hits = [];
  for (const rule of RULES) {
    if (rule.skipTests && isTest(file)) continue;
    const name = rel(file);
    if (rule.allow && [...rule.allow].some((allowed) => name === allowed)) continue;
    (rule.raw ? rawLines : lines).forEach((line, index) => {
      const found = rule.test(line);
      if (!found) return;
      for (let i = 0; i < found.length; i += 1) {
        hits.push({
          rule: rule.id,
          message: rule.message,
          file: name,
          line: index + 1,
          text: line.trim(),
        });
      }
    });
  }
  return hits;
}

/* ---------------------------------- ratchet ---------------------------------- */

function readBaseline() {
  try {
    return JSON.parse(readFileSync(BASELINE_FILE, "utf8"));
  } catch {
    return { "max-file-lines": {} };
  }
}

function fileLineCounts(files) {
  const out = {};
  for (const file of files) {
    const count = readFileSync(file, "utf8").split("\n").length;
    if (count > MAX_LINES) out[rel(file)] = count;
  }
  return out;
}

/* ----------------------------------- main ----------------------------------- */

const files = walk(SRC);
const hits = files.flatMap((file) => scan(file, readFileSync(file, "utf8")));
const baseline = readBaseline();
const oversized = fileLineCounts(files);

const problems = [];
const notes = [];

// 1. Rule violations
for (const hit of hits)
  problems.push(`${hit.file}:${hit.line}  ${hit.rule}  ${hit.text}\n    → ${hit.message}`);

// 2. File size ratchet: never grow, and the baseline itself must not gain entries
const sizeCeiling = baseline["max-file-lines"] ?? {};
const grown = [];
for (const [file, count] of Object.entries(oversized)) {
  const ceiling = sizeCeiling[file];
  if (ceiling === undefined) {
    grown.push(`${file} (new offender, ${count} lines > ${MAX_LINES})`);
  } else if (count > ceiling + SIZE_SLACK) {
    grown.push(
      `${file} (${count} lines, baseline ${ceiling} + ${SIZE_SLACK} slack exceeded; split it instead of growing it)`,
    );
  }
}
for (const entry of grown) problems.push(`size  ${entry}`);

// 3. Ratchet hygiene: entries that shrank or disappeared are progress worth locking in
for (const [file, ceiling] of Object.entries(sizeCeiling)) {
  const count = oversized[file];
  if (count === undefined)
    notes.push(`${file} is now under ${MAX_LINES} lines — drop it from the baseline`);
  else if (count < ceiling)
    notes.push(`${file} shrank ${ceiling} → ${count} — tighten the baseline`);
}

if (UPDATE) {
  writeFileSync(BASELINE_FILE, `${JSON.stringify({ "max-file-lines": oversized }, null, 2)}\n`);
  console.log(`lint: baseline updated (${Object.keys(oversized).length} oversized files)`);
  process.exit(0);
}

/* ---------------------------------- report ---------------------------------- */

const counts = {};
for (const hit of hits) counts[hit.rule] = (counts[hit.rule] ?? 0) + 1;

console.log(`lint: ${files.length} files`);
for (const rule of RULES) {
  const count = counts[rule.id] ?? 0;
  console.log(`  ${count === 0 ? "ok  " : "FAIL"}  ${rule.id.padEnd(20)} ${count}`);
}
console.log(
  `  ${grown.length === 0 ? "ok  " : "FAIL"}  ${"max-file-lines".padEnd(20)} ` +
    `${Object.keys(oversized).length} over ${MAX_LINES} lines (ratcheted)`,
);

if (notes.length) {
  console.log("\nnotes:");
  for (const note of notes) console.log(`  · ${note}`);
}

if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n`);
  for (const problem of problems.slice(0, 60)) console.log(`  ${problem}`);
  if (problems.length > 60) console.log(`  … and ${problems.length - 60} more`);
  process.exit(1);
}

console.log("\nlint: clean");
