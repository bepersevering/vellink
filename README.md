# Vellink

[![CI](https://github.com/bepersevering/vellink/actions/workflows/ci.yml/badge.svg)](https://github.com/bepersevering/vellink/actions/workflows/ci.yml) [![Desktop Build](https://github.com/bepersevering/vellink/actions/workflows/build-desktop.yml/badge.svg)](https://github.com/bepersevering/vellink/actions/workflows/build-desktop.yml)

[中文文档](./README.zh-CN.md)

> A quiet Markdown editor with the most faithful exports. Write without distraction, keep your files as plain `.md`, and export to Word, EPUB, PDF or HTML without losing formulas, footnotes or tables.

Vellink keeps the writing surface calm: the file tree, outline and advanced tools stay out of the way until you need them. Its focus is the document that leaves the editor intact — not the editor itself.

## Why

Most writing tools make you choose between a clean surface and a usable export. Beautiful editors often export messy files; format-rich converters are painful to write in. Vellink is built around one document model so the two views stay in sync and every exporter works from the same source.

The kernel is a document IR with bidirectional source maps. It is not a selling point on its own — it is the reason switching views never rewrites your text, and the reason a Word export keeps a real equation instead of a screenshot.

## Core Features

- **Distraction-free writing**: focus mode hides the UI; the command palette (`⌘P`) keeps advanced tools one keystroke away
- **WYSIWYG + source dual view**: shared cursor and a single undo stack, so switching never rewrites your text
- **Faithful export**: `⌘E` writes Markdown, HTML, PDF, DOCX, EPUB, ODT, LaTeX and MediaWiki — formulas become real Word/ODF equations, footnotes stay footnotes, images keep their size
- **Your files stay yours**: a folder of plain `.md` files you choose; no database, no lock-in, renames follow the first heading, deletions go to `.vellink-trash`
- **Local-first**: built-in filesystem watcher reloads external edits; session-level file locks make a second window read-only instead of fighting over one draft; WebDAV and Git are optional plugins, and offline edits are never silently overwritten
- **Markdown that types itself**: headings, lists, task items, emphasis, code fences and URLs format as you write; KaTeX math and Mermaid diagrams render inline
- **Find and search everywhere**: in-document replace in both views, full-library search with tag filters and per-document undo
- **Images and paste**: screenshots go into `.vellink-assets/` and are embedded on export; browser HTML pastes convert to clean Markdown
- **Make it yours**: themes, custom CSS, 13 locales, ten rebindable shortcuts and a portable JSON config
- **Three platforms**: macOS / Windows / Linux, with in-app updates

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
npm test               # run unit tests (1380 tests)
npm run test:e2e       # 13 browser smoke cases (needs: npx playwright install chromium)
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

Tech stack: TypeScript (primary) + Rust (Tauri host shell), React, ProseMirror (WYSIWYG, integrated), CodeMirror 6 (source view, integrated), Lezer Markdown parsing (shared by both views), ESM plugin runtime + eight contribution points (integrated), WebDAV VFS + ETag sync (integrated), OpenAI-compatible AIProvider + hybrid retrieval (integrated): real semantic embeddings when an embedding model is configured, local lexical n-gram recall otherwise; the panel always shows which mode is active. OS keychain, SQLite + sqlite-vec and Yjs are planned; today credentials are stored locally and vectors live in memory.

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

## Design Principles

1. **The IR is the single source of truth**; every view is a projection of it. The IR never crosses IPC, avoiding AST serialization on the Rust side.
2. **Storage and AI are always plugins**; host code knows no concrete cloud drive or model.
3. **Local-first**: fully functional offline; optional sync plugins reconcile changes without silent overwrites.
4. **Contracts first**: humans review core types; AI produces the boilerplate.

## License

[VNSL-1.0](./LICENSE) — a non-commercial, source-available license. You may read, study, modify and share the source for personal, educational and research use; commercial use, hosted services, rebranding and AI-training use are not permitted. Chinese translation: [LICENSE.zh-CN.md](./LICENSE.zh-CN.md).
