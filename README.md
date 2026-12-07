# Vellink

[![CI](https://github.com/bepersevering/vellink/actions/workflows/ci.yml/badge.svg)](https://github.com/bepersevering/vellink/actions/workflows/ci.yml) [![Desktop Build](https://github.com/bepersevering/vellink/actions/workflows/build-desktop.yml/badge.svg)](https://github.com/bepersevering/vellink/actions/workflows/build-desktop.yml)

[中文文档](./README.zh-CN.md)

> A Markdown editor built for writers: an immersive, distraction-free writing surface plus extensible knowledge management — and every capability is a plugin.

Vellink puts two usually mutually exclusive things together: **the UI disappears while you write, and everything is at hand when you manage**. By default you only see the editor and a minimal toolbar; the file tree, outline, plugins, AI assistant and backlink panel all live in drawers, one click away. More importantly, cloud sync, AI knowledge base, and syntax extensions all exist as plugins — nothing is hard-wired into the kernel.

## Why

Most Markdown editors force a trade-off. The ones that write beautifully tend to be closed and unextendable — no plugin system, little knowledge management. The ones with rich plugin ecosystems keep the interface permanently crowded, so focus is the first thing you lose.

Vellink's answer: **a unified document model (IR) as the kernel, with everything above it built as plugins**. The writing surface stays as clean as a plain sheet of paper; extensibility is owned by the community. Under one architecture, the two no longer conflict.

## Core Features

- **Dual modes**: Focus mode hides the UI completely; Manage mode unfolds the file tree, outline, plugin panel, AI assistant and backlink panel
- **WYSIWYG + source dual view**: both views share cursor position and undo stack via a unified document IR
- **Unified document IR**: an AST with bidirectional source maps — the common foundation for the editor, AI rewriting, plugins and collaboration
- **Plugin-first**: eight contribution points (commands, menus, view panels, settings forms, block renderers, syntax, providers, theme packs); plugins are written in TypeScript
- **Your files stay yours**: the desktop app reads and writes a regular folder of `.md` files — nothing is locked in a database; the file name follows the first heading, deletions move to `.vellink-trash`, and a filesystem watcher reloads external edits the moment they land
- **Local-first sync**: the VFS abstraction unifies local and remote storage; WebDAV is the first storage plugin, and other backends can plug into the same interface. Offline edits are preserved as conflict copies rather than silently overwritten
- **AI assistant**: structure-aware chunking and lexical vector retrieval for the active document, streamed answers with selection-based continue / polish / translate, swappable AI providers (DeepSeek / Ollama / any OpenAI-compatible endpoint)
- **MCP bridging (planned)**: act as an MCP client calling external tools, and as an MCP server exposing documents and retrieval to other agents
- **Find & replace**: both views search the text you actually see (WYSIWYG text vs raw Markdown), highlight every hit, and replace one or all in a single undo step
- **Search everything**: the command palette (`⌘P`) searches every document's title and body as you type, shows a snippet per hit, and jumps straight to the word — title hits rank first
- **Export**: `⌘E` exports the whole document or just the selection — Markdown stays byte-for-byte as written, HTML is one self-contained styled file, PDF goes through the system print panel so pagination and CJK fonts are the OS's job. Native save dialog + atomic write on desktop; selection exports get an "excerpt" suffix so they never overwrite the full document
- **Settings**: `⌘,` opens a panel for text size, column width, theme, autosave interval, typewriter mode and focus paragraph — applied and saved as you change them
- **Images**: paste or drop a screenshot into the workspace's `.vellink-assets/`; both views render it, HTML / PDF exports embed the bytes, Markdown exports keep the relative path
- **Import**: `⌘⇧O` imports several `.md` files at once — copied into the workspace on the desktop, into localStorage in the browser; titles come from the first heading, duplicates get a suffix
- **Math**: `$E=mc^2$` and `$$...$$` render as KaTeX in WYSIWYG while the source view keeps the original syntax; exports use self-contained MathML
- **Mermaid**: ` ```mermaid ` blocks render as SVG in WYSIWYG (flowcharts, sequences, Gantt); syntax errors show the reason
- **Code highlight**: WYSIWYG code blocks colour keywords, strings, numbers and comments; the source view and HTML exports use the same palette
- **Extended syntax**: YAML frontmatter, `[TOC]`, heading anchors, footnotes, heading numbers and image sizing
- **Web paste**: content copied from a browser is converted to Markdown on paste (headings, lists, emphasis, links, code, tables, images)
- **i18n**: 13 locale packs (English, Simplified Chinese, Japanese, Korean, French, Spanish, German, Italian, Thai, Vietnamese, Indonesian, Malay, Filipino) with a key-parity test
- **Three platforms**: macOS / Windows / Linux

## Getting Started

| M6.11 | Symbol auto-pair | Source view uses CodeMirror `closeBrackets` for quotes and brackets; WYSIWYG uses a PM plugin so typing `*`, `_` or a backtick over a selection applies bold / italic / inline code. ([checklist](./功能差距清单.md), Chinese) |

Prebuilt installers live on the [Releases](https://github.com/bepersevering/vellink/releases) page. Once installed, new versions arrive in-app: the app checks quietly on launch, and you can force a check with `⌘U` or the version badge in the status bar.

```bash
# Prerequisites: Node.js 20+, Rust toolchain, Xcode Command Line Tools (macOS)
git clone https://github.com/bepersevering/vellink.git
cd vellink
npm install
npm run dev            # browser dev server (quick UI verification)
npm run tauri dev      # desktop app
npm test               # run unit tests (539 tests)
npm run test:e2e       # 10 browser smoke cases (needs: npx playwright install chromium)
npx tsc --noEmit       # type check
```

Architecture design and the phased plan: [`开发清单.md`](./开发清单.md) (Chinese). UI design baseline: [`ui-prototype.html`](./ui-prototype.html).

### CI & Builds

- **CI**: every push to `main` or PR runs `npm ci` → version consistency check → unit tests → type check → frontend build, plus `cargo check` and `cargo test` of the Rust shell; `dist/` is uploaded as an artifact (7-day retention).
- **Release build**: pushing a `v*` tag builds macOS (arm64 / x86_64), Windows (NSIS + MSI) and Linux (deb + AppImage) on four runners, signs the updater artifacts and publishes a Release with `latest.json`, which is what the in-app updater reads. A manual "Release Build" run only produces workflow artifacts. Builds run one platform at a time so they don't overwrite each other's entry in `latest.json`.
- **Versioning**: `npm version patch|minor|major` is the only way to bump; it syncs `tauri.conf.json`, `Cargo.toml` and `Cargo.lock` and stages them into the tag commit. CI fails if the three disagree.
- **Working convention**: commit + push immediately after each milestone task; a green CI run is the acceptance criterion.

## Architecture

```
L4  Plugins           cloud storage · AI knowledge base · syntax · UI extensions
L3  App services      retrieval · sync · link index · AI service bus
L2  Extension runtime contribution points · permission gating · lifecycle
L1  Platform kernel   IR · commands · event bus · transactions
L0  Host              Tauri 2 (Rust) · filesystem · atomic writes · OS dialogs
```

Tech stack: TypeScript (primary) + Rust (Tauri host shell), React, ProseMirror (WYSIWYG, integrated), CodeMirror 6 (source view, integrated), Lezer Markdown parsing (shared by both views), ESM plugin runtime + eight contribution points (integrated), WebDAV VFS + ETag sync (integrated), OpenAI-compatible AIProvider + in-memory vector retrieval (integrated); OS keychain, SQLite + sqlite-vec and Yjs are planned; today credentials are stored locally and vector search runs in memory.

## Plugin Development

A plugin is an ESM module with a `manifest.json` that declares what it contributes to the host:

```json
{
  "id": "webdav",
  "name": "WebDAV",
  "version": "0.1.0",
  "entry": "./index.ts",
  "activationEvents": ["onStartup"],
  "permissions": ["storage", "credentials", "network", "documents:read"],
  "contributes": {
    "commands": [{ "command": "webdav.sync", "title": "Sync now" }],
    "providers": [{ "kind": "vfs", "id": "webdav.provider" }]
  }
}
```

Eight contribution points are declared: commands, menus, views, settings, block renderers, syntax, providers and theme packs. Commands, block renderers, providers and theme packs have live consumers today; menu / view / syntax rendering is declared but not yet wired into the host UI (tracked in the gap plan). Four theme plugins and three everyday document plugins ship in the box ([notes](./M6.46-内置插件包说明.md), Chinese).

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| M0 | Foundation: scaffold + IR types + commands/transactions | Done (13 tests) |
| M1 | Kernel: incremental parsing + source maps + dual-view sync | Incremental parsing & source maps done ([report](./M1-技术验证报告.md), Chinese); cursor-sync validation passed, WYSIWYG stays ([report](./M2-光标同步验证报告.md), Chinese) |
| M2 | UI: minimal writing shell + drawers + dual modes | React shell done: focus/manage modes, drawers, four-tab panel, command palette (⌘P), light/dark theme. ProseMirror + CodeMirror 6 live dual-view sync (⌘1 source / ⌘2 WYSIWYG), undo unified in DocumentStore (⌘Z / ⌘⇧Z), IME composition never pollutes content or undo history. ([notes](./M2-反向序列化说明.md), Chinese) |
| M3 | Plugin runtime: manifest + loading + contribution points | Strict manifest validation + dynamic ESM loading + seven contribution-point registries; lifecycle / permission gating / private storage / failure rollback implemented, with a `word-count` sample plugin and seven bundled theme / utility plugins wired into UI. ([notes](./M3-插件运行时说明.md), Chinese) |
| M4 | Official plugins: WebDAV + DeepSeek Q&A | VFS abstraction + WebDAV provider + ETag offline sync (conflicts preserved as copies); IR semantic chunking + vector retrieval + OpenAI-compatible AIProvider; both official plugins and config panel wired in. ([notes](./M4-官方插件说明.md), Chinese) |
| M4.5 | Workspace: real documents, autosave, live outline | Document list with create / switch / two-step delete, a separate undo stack per document, title derived from the first heading, debounced autosave with reload recovery, outline built from the IR and clickable in both views, ⌘N / ⌘S wired, and a ProseMirror base keymap (Enter / Backspace / Mod-B / Mod-I). ([notes](./M4.5-文档工作区说明.md), Chinese) |
| M4.6 | Local Markdown files: Tauri fs backend | Open or switch a workspace folder; one document = one real `.md` file; atomic write (temp file + rename), BOM/CRLF normalisation on read, recursive listing that skips `node_modules` / hidden dirs, deletion to `.vellink-trash`, folder picker + reveal in file manager, and a 4s poll that reloads externally edited files while never overwriting unsaved local edits. ([notes](./M4.6-本地文件后端说明.md), Chinese) |
| M4.7 | File names follow titles, live watching | Renaming a heading renames the file on disk after a 900ms pause (atomic, collision-suffixed, undo stack and cursor preserved); only local edits count, so an external tool changing the H1 is never overruled. A `notify`-based recursive watcher replaces the 4s poll (200ms event coalescing, self-write suppression, stale-scan guard, 30s fallback). ([notes](./M4.7-文件名跟随与实时监听说明.md), Chinese) |
| M5 | Three-platform packaging + CI + auto-update | Signed installers for macOS (dmg/app, both arches), Windows (NSIS/MSI) and Linux (deb/AppImage), published to Releases by tag. In-app updater: quiet check 4s after launch (6h throttle), progress + signature verification, restart to apply; `⌘U` / status-bar version badge / command palette to check manually. Version numbers come from `package.json` only — `npm version` syncs the other three files and CI enforces it. ([notes](./M5-三平台打包与自动更新说明.md), Chinese) |
| M6.1 | Find & replace across both views | `⌘F` opens a compact bar instead of a browser dialog: WYSIWYG searches visible text (block-aware, never stitches two paragraphs together), the source view searches raw Markdown, cross-view coordinates are never mixed. All hits highlighted, current one selected and scrolled into view, `Enter` / `Shift+Enter` to step, case + regex toggles, replace-one and replace-all commit as a single undo step. The command palette (`⌘P`) now also searches titles and bodies across the whole workspace, with snippets and jump-to-word. ([notes](./M6.1-查找替换说明.md), Chinese) |
| M6.2 | Export Markdown / HTML / PDF | `⌘E` opens a panel for format + scope (whole document or selection). Markdown is the source moved as-is; HTML is one self-contained file sharing the editor's typesetting rules; PDF mounts a print-only DOM and calls the system print panel, where the user picks "Save as PDF". Native save dialog + atomic Rust write (`.md` / `.html` only) on desktop, a plain download in the browser. Selection exports re-parse the source slice instead of cutting DOM, and carry an "excerpt" suffix so they never overwrite a full export; link and image URLs pass a scheme allowlist, so `javascript:` and `data:text/html` are downgraded. ([notes](./M6.2-导出说明.md), Chinese) |
| M6.3 | Settings panel | `⌘,`, the title-bar gear or the command palette. Body text 13–22px, column 560–960px, theme light / dark / follow-system (reacts to OS appearance changes at once; an existing `vellink-theme` choice migrates to an explicit one), autosave 0.3–3.0s (in-flight timers reschedule immediately). Everything applies and persists as you change it, and out-of-range values from storage are clamped back. ([notes](./M6.3-设置面板说明.md), Chinese) |
| M6.4 | Image paste and self-contained export | Screenshots paste or drop straight into `.vellink-assets/` (ASCII slug + content hash, atomic Rust write, extension allowlist) render as a thumbnail in WYSIWYG while the source view keeps the Markdown. Block insertion lands after the current line so a heading is never split, and one undo removes the whole image. HTML / PDF export reads local assets back as data URIs; Markdown keeps relative paths. ([notes](./M6.4-图片粘贴与导出内嵌说明.md), Chinese) |
| M6.5 | Batch Markdown import | `⌘⇧O`, the file-tree upload button or the command palette. The system dialog accepts multiple `.md` files; the desktop writes them atomically into the workspace, the browser hands them to autosave. Titles come from the first heading rather than the file name (otherwise the title jumps on first edit), duplicates within the batch and against existing notes get a suffix, BOM / CRLF are normalized and non-Markdown files are reported as skipped. ([notes](./M6.5-导入Markdown文件说明.md), Chinese) |
| M6.6 | Math formulas | `$...$` and `$$...$$` render through KaTeX: IR carries math atom nodes, WYSIWYG swaps placeholder DOM for rendered output, source view and Markdown export keep the original syntax. HTML / PDF exports use MathML (no external assets), not KaTeX HTML with 60 font files. Includes a per-item feature checklist. ([notes](./M6.6-数学公式说明.md), Chinese · [checklist](./功能差距清单.md)) |
| M6.7 | WYSIWYG code highlight | A dependency-free lexer plus PM Decorations colour keywords, strings, numbers and comments in code blocks. Decorations only wrap text nodes, so the document is untouched and blocks stay editable; HTML exports use the same palette. ([notes](./M6.7-代码高亮说明.md), Chinese) |
| M6.8 | Extended syntax | Top-of-file YAML frontmatter renders as a property card, `[TOC]` expands into a jumpable outline and headings get anchors; source view and Markdown export keep the original syntax, exported HTML carries the same outline. ([checklist](./功能差距清单.md), Chinese) |
| M6.9 | Web paste to Markdown | Clipboard HTML is walked through a DOM and converted to Markdown before insertion, sharing one undo step in both views; plain text and images keep their existing path. Dependency-free converter at runtime, with script/style dropped and `javascript:` links neutralised. ([notes](./M6.9-网页粘贴转Markdown说明.md), Chinese · [checklist](./功能差距清单.md)) |
| M6.10 | Footnotes | `[^1]` renders as a superscript jump; `[^1]: text` definitions collect into an end-of-document notes section in exported HTML. Source view and Markdown export keep the original syntax. Lezer does not know footnotes, so recognition happens at the source layer with IR atoms. ([checklist](./功能差距清单.md), Chinese) |
| M6.11 | Symbol auto-pair | Source view uses CodeMirror `closeBrackets` for quotes and brackets; WYSIWYG uses a PM plugin so typing `*`, `_` or a backtick over a selection applies bold / italic / inline code. ([checklist](./功能差距清单.md), Chinese) |
| M6.12 | Emoji completion | Source view pops a candidate list on `:smi`; WYSIWYG turns `:smile:` into 😄 as you type. Built-in table of common shortcodes (including Chinese), unknown ones stay as text. ([checklist](./功能差距清单.md), Chinese) |
| M6.13 | Quick table insert | `⌘⇧T` or the palette opens a rows/columns panel; a header table is inserted after the current line (headings stay intact) as one undo step. ([checklist](./功能差距清单.md), Chinese) |
| M6.14 | Reading time | Status bar shows "~N min read" next to the character count, mixing 400 CJK chars and 200 words per minute with a one-minute floor. ([checklist](./功能差距清单.md), Chinese) |
| M6.15 | List indent | Tab / Shift+Tab sink and lift list items in WYSIWYG via PM commands; source view adds/removes two spaces before `- / * / + / 1.` markers, leaving other lines to the default Tab. ([checklist](./功能差距清单.md), Chinese) |
| M6.16 | List type switching | `⌘⇧7/8/9` switches the list under the caret between bullet, ordered and task, preserving item content, order and checked state. ([checklist](./功能差距清单.md), Chinese) |
| M6.17 | Line-number jump | Clicking a line number in source view moves the caret there and scrolls it into view; the active number is highlighted. Uses a native capture-phase listener because gutters sit outside CM's contentDOM. ([checklist](./功能差距清单.md), Chinese) |
| M6.18 | Writing modes | Settings gain a typewriter mode (centre the current line) and focus paragraph (dim the rest), independent of the existing focus mode that only collapses sidebars. ([checklist](./功能差距清单.md), Chinese) |
| M6.19 | Drag to reorder documents | In the browser, drag documents in the file tree to reorder them and persist the order in localStorage; on the desktop the order follows the filesystem. Also fixes autosave pushing the current document to the top and undoing a manual order. ([checklist](./功能差距清单.md), Chinese) |
| M6.20 | List input finish | Typing `*`, `_` or a backtick over a selection applies the matching mark; Enter on an empty list item exits the list instead of adding another empty item. ([checklist](./功能差距清单.md), Chinese) |
| M6.21 | Table row / column move | Alt + arrow keys move the current row or column inside a table. Markdown has no column width, so "resizing" becomes a persistable column reorder, serialized as a new Markdown table. ([checklist](./功能差距清单.md), Chinese) |
| M6.22 | DOCX export | `⌘E` now offers Word documents: headings, emphasis, lists, tables, code and images map to WordprocessingML. A dependency-free ZIP writer (store + CRC32) produces the package; desktop writes atomically, the browser downloads. ([checklist](./功能差距清单.md), Chinese) |
| M6.23 | EPUB / ODT export | `⌘E` adds EPUB 3 and OpenDocument text, reusing the dependency-free ZIP writer: EPUB carries mimetype/OPF/nav/content, ODT maps IR blocks to ODF elements. ([checklist](./功能差距清单.md), Chinese) |
| M6.24 | Export formats and image migration | `⌘E` now has 8 formats grouped by exchange / publish / archive; adds LaTeX (ctex) and MediaWiki source. Importing Markdown also copies relative-path images into `.vellink-assets/` and rewrites references. PDF bookmarks deliberately skipped (print-panel route cannot emit them; a custom engine costs far more than it returns). ([checklist](./功能差距清单.md), Chinese) |
| M6.25 | Custom CSS | Paste CSS in Settings to style both the editor and exported HTML; `@import` and remote image URLs are stripped to prevent external requests. ([checklist](./功能差距清单.md), Chinese) |
| M6.26 | Orphan asset cleanup | On the desktop, deleting a document scans all remaining sources and moves unreferenced `.vellink-assets/` images into the trash (not a hard delete), so they can be recovered. ([checklist](./功能差距清单.md), Chinese) |
| M6.27 | Image resize | Settings offer a max image edge (0–4096, default 2048, 0 disables); pasted images are shrunk via canvas before storage. GIFs are skipped to preserve animation; failures fall back to the original bytes. ([checklist](./功能差距清单.md), Chinese) |
| M6.28 | Storage quota guard | The browser blocks pasted images over 1.5MB up front (data URI inflates by a third) and reports quota exhaustion on autosave instead of failing silently. ([checklist](./功能差距清单.md), Chinese) |
| M6.29 | Mermaid diagrams | ` ```mermaid ` blocks render as SVG, covering flowcharts, sequences and Gantt; mermaid is dynamically imported on demand and syntax errors show the reason. HTML / PDF exports keep a readable source block. ([checklist](./功能差距清单.md), Chinese) |
| M6.30 | Typography details | Settings toggle for heading numbers (CSS counters, display only); images accept `![alt](url =300x200 "title")` with size and tooltip, exported as width/height attributes. ([checklist](./功能差距清单.md), Chinese) |
| M6.31 | Image path base | Settings accept an export image base path; relative image URLs get prefixed in HTML export for static blogs, while external/data/anchor URLs stay untouched. ([checklist](./功能差距清单.md), Chinese) |
| M6.32 | Code block language picker | A chip on the block's top-right corner (shown when the caret is inside or the pointer hovers); its menu lists 52 fence languages with search plus a custom escape hatch. Highlighting switched from one global keyword union to per-family tables, so `const` no longer lights up in a Python block; explicit `text` fences render plain. ([checklist](./功能差距清单.md), Chinese) |
| M6.33 | Image lightbox | Clicking an image opens a full-screen preview with a 9-stop zoom ladder, drag-to-pan once zoomed, wrapped left/right cycling through the document's images, and Esc to close — all without touching the editor's selection or scroll position. ([checklist](./功能差距清单.md), Chinese) |
| M6.34 | Document tabs | A tab strip above the editor: drag to reorder, pin to keep at the front, close (middle click works too), unsaved dot per tab. Each document remembers its own caret and scroll offset, and the strip is restored on restart from localStorage. Single-file mode hides the strip. ([checklist](./功能差距清单.md), Chinese) |
| M6.35 | Office-grade export fidelity | DOCX gets native Word equations (LaTeX → KaTeX → MathML → OMML, so `∑` becomes a real n-ary operator instead of a superscript), real footnotes with Word's separator entries, and pictures sized from their actual pixel dimensions. ODT gets real Math objects, native footnotes and embedded pictures. PDF gains a clickable contents page — the bookmark route was ruled out earlier because the system print panel cannot emit them. ([notes](./M6.2-导出说明.md), Chinese) |
| M6.36 | Theme packs | A theme is a JSON manifest plus CSS custom properties, one set per light/dark mode. Import, export and delete from Settings; four built-ins ship. Variables live on `html` rather than `body`, so a rule you write on `body` still overrides a pack — specificity would otherwise beat source order. Themes stay out of exports on purpose. ([format](./M6.36-主题包说明.md), Chinese) |
| M6.37 | Incremental parse on the typing path | The parser has supported tree-fragment reuse since M1, but the edit path never supplied the change list, so every keystroke re-parsed the whole document. Wiring it (plus fixing two latent bugs it exposed: stale inner spans on reused blocks, and boundary edits slipping past the reuse check) takes a 95 KB document from 81 ms to 20 ms per keystroke. ([architecture review](./架构与代码质量检视-2026-12.md), Chinese) |
| M6.38 | Engineering guards in CI | `npm run check` runs three zero-dependency checks before the tests: a project linter (no `any`, no direct web storage outside the persistence list, no `console` outside the log seam, no debt markers, file-size ratchet), an architecture check (0 cycles, layer rules, dead imports, test leaks, fan-in caps) and `prettier --check`. Every rule was verified to actually fail; the first run caught five `console` sites and one inverted dependency. ([notes](./M6.38-工程护栏说明.md), Chinese) |
| M6.39 | Crash containment and diagnostics | Three error boundaries — whole window, editor, one per plugin panel — so a fault takes down only the smallest region that can own it. Each offers retry and copy-diagnostics; the window layer also offers reload. `core/diagnostics.ts` keeps a 200-entry ring buffer fed by the log seam and by `window.onerror`/`unhandledrejection`, counters (parses, autosave failures, plugin errors, fs events, boundary crashes) and p50/p95/p99 for input latency. A panel (⌘⌥D or Settings) exports all of it as JSON, and its self-check crashes a chosen region on purpose to prove the boundaries hold. ([notes](./M6.39-崩溃边界与诊断说明.md), Chinese) |
| M6.40 | Incremental serialization | `SerializeCache` keys blocks by PM node identity — ProseMirror shares unchanged subtrees, so a WeakMap needs no invalidation and a keystroke re-serializes only the edited block (15.6 → 1.0 ms). Profiling the rest of the path exposed three hidden per-keystroke O(document) costs in the parser and removed them: the id-pool rebuilt the whole tree per keystroke (17–24 ms), footnote scanning allocated a source-length marker array, and span shifting rebuilt every node via `Object.entries`. A 95 KB / 2400-block document now types at 6.7 ms per keystroke end-to-end, under the 8 ms frame budget. 300-step random-edit tests assert incremental ≡ full byte-for-byte, anchors included. ([notes](./M6.40-增量序列化说明.md), Chinese) |
| M6.41 | Unified persistence port | Twenty modules reached into browser storage directly, with four copies of "try/catch, fall back to memory". Now only `core/persist.ts` knows the browser API exists: a three-verb backend interface, an injectable browser/memory mount, and a typed store with an explicit version chain (v1 plain JSON stays compatible; v2+ uses an envelope with step-by-step migrations). Private mode keeps writes in a session shadow map instead of failing differently in each subsystem. i18n stays a leaf and receives its persistence by injection. The lint allowlist collapsed from twenty files to one; grep confirms it. ([notes](./M6.41-持久化端口说明.md), Chinese) |
| M6.42 | Deduplicated export escaping | Five exporters carried three-line `esc()` helpers with *different* entity sets: DOCX alone escaped apostrophes, ODT/EPUB escaped double quotes, the MathML converters escaped only the XML trio. They now live in `core/text/escape.ts` as four named functions (`xmlText`, `xmlAttr`, `htmlText`, `ooxmlText`), matched by what each call site actually emits rather than by a single lowest common denominator. A golden comparison of 21 unpacked export files before and after is byte-identical (EPUB timestamps normalised); eleven new tests pin both the primitives and the format-level output. ([notes](./M6.42-转义去重说明.md), Chinese) |
| M6.43 | Composition-root split | `App.tsx` went from 2152 lines (42 states, 18 effects) to 382 lines with none of either. A side-effect-free shared model holds state and refs; nine domain hooks own their own effects. The plugin hook lives in `plugins/`, not `ui/` — the architecture check rejects UI code that wires plugins (even a type-only import). A new `root-size` rule keeps the root under 400 lines and was verified to fail when injected with extra lines. Also fixed a pre-existing dead shortcut (`⌘⇧P` was shadowed by `⌘P`). ([notes](./M6.43-App拆分说明.md), Chinese) |
| M6.44 | Workspace layered behind a facade | The 484-line all-in-one class is now a 176-line facade over one shared state object and four independently constructible layers: `DocumentCollection`, `ActiveSession`, `LibrarySearch`, `ExternalSync`. Undo authority (lazy store creation + subscription) and change notification stay on the facade. Public API and types are unchanged. Seven new layer tests plus the original 32 pass; `check-arch` gained a `facade-size` rule (<=250 lines), verified by injection. ([notes](./M6.44-Workspace分层说明.md), Chinese) |
| M6.45 | Plugin timeouts and circuit breakers | A synchronous `while (true)` in a renderer cannot be stopped by a JS timer — third-party renderers now run in a terminable Worker, while async hangs (commands, activation, data URIs) use deadlines (5s / 2s). Three failures open a 30s circuit with a half-open probe, so a broken plugin is no longer invoked on every keystroke. Every permission check and breaker transition is recorded in diagnostics; a self-check button runs a real infinite-loop renderer to prove the UI survives. ([notes](./M6.45-插件熔断说明.md), Chinese) |
| M6 | 10-user beta polish → public release | In progress |

## Design Principles

1. **The IR is the single source of truth**; every view is a projection of it. The IR never crosses IPC, avoiding AST serialization on the Rust side.
2. **Storage and AI are always plugins**; host code knows no concrete cloud drive or model.
3. **Local-first**: fully functional offline; CRDT merges when back online.
4. **Contracts first**: humans review core types; AI produces the boilerplate.

## License

[VNSL-1.0](./LICENSE) — a non-commercial, source-available license. You may read, study, modify and share the source for personal, educational and research use; commercial use, hosted services, rebranding and AI-training use are not permitted. Chinese translation: [LICENSE.zh-CN.md](./LICENSE.zh-CN.md).
