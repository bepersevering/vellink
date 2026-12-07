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

## Design Principles

1. **The IR is the single source of truth**; every view is a projection of it. The IR never crosses IPC, avoiding AST serialization on the Rust side.
2. **Storage and AI are always plugins**; host code knows no concrete cloud drive or model.
3. **Local-first**: fully functional offline; CRDT merges when back online.
4. **Contracts first**: humans review core types; AI produces the boilerplate.

## License

[VNSL-1.0](./LICENSE) — a non-commercial, source-available license. You may read, study, modify and share the source for personal, educational and research use; commercial use, hosted services, rebranding and AI-training use are not permitted. Chinese translation: [LICENSE.zh-CN.md](./LICENSE.zh-CN.md).
