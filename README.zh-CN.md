# Vellink

[![CI](https://github.com/bepersevering/vellink/actions/workflows/ci.yml/badge.svg)](https://github.com/bepersevering/vellink/actions/workflows/ci.yml) [![桌面构建](https://github.com/bepersevering/vellink/actions/workflows/build-desktop.yml/badge.svg)](https://github.com/bepersevering/vellink/actions/workflows/build-desktop.yml)

[English](./README.md)

> 一个为写作者设计的 Markdown 编辑器：沉浸无扰的写作界面，加上可扩展的知识管理，一切能力皆可插拔。

Vellink 把两件通常互斥的事放在一起——**写作时界面隐形，管理时信息尽在掌握**。默认只有编辑器和极简工具栏；文件树、大纲、插件、AI 助手、反链面板都藏在抽屉里，需要时一键展开。更重要的是，同步、AI 助手、语法扩展等能力全部以插件形式存在，而不是被写死在内核里。

## 为什么做这个

大多数 Markdown 编辑器都逼你做一次取舍：写得舒服的那些往往闭源、无法扩展，既没有插件系统，也几乎没有知识管理能力；而插件生态丰富的那些，界面永远信息密集，专注是第一个被牺牲的东西。

Vellink 的选择是：**以统一文档模型（IR）为内核，把一切上层能力做成插件**。写作界面干净得像一张白纸，扩展能力交给社区——这两件事在同一个架构下不再矛盾。

## 核心特性

- **双模式**：写作模式界面完全隐形；管理模式展开文件树、大纲、插件面板、AI 助手、反链面板
- **所见即所得 + 源码双视图**：基于统一文档 IR，两种视图共享光标位置与撤销栈
- **统一文档 IR**：带双向 source map 的 AST，是编辑器、AI 改写、插件、协同的共同底座
- **插件优先**：命令、菜单、视图面板、设置表单、块渲染器、语法、Provider、主题包八类贡献点，插件用 TypeScript 编写
- **文件始终是你的**：桌面端读写的就是一个普通的 `.md` 文件夹，不锁进数据库；文件名跟随首个一级标题，删除进 `.vellink-trash`，外部改动由文件监听即时回灌
- **本地优先的同步**：VFS 抽象统一本地与远端，WebDAV 是第一个存储插件，其他后端可按同一接口接入；离线编辑以冲突副本保留，不静默覆盖
- **AI 助手**：当前文档的结构化切片与词面向量检索，流式回答与选中续写 / 润色 / 翻译，AI Provider 可替换（DeepSeek / Ollama / OpenAI 兼容）
- **MCP 双向桥接**：既作为客户端调用外部工具，也作为服务端把文档与检索能力暴露给其他 Agent
- **查找替换**：两种视图都能用，搜的是你真正看见的字（WYSIWYG 搜可见文本、源码视图搜原始 Markdown）；全部命中高亮，替换一处或全部只占一步撤销
- **全库搜索**：命令面板（`⌘P`）边打边搜所有文档的标题与正文，每条命中带上下文片段，回车直接跳到那个词并选中；标题命中排在最前
- **导出**：`⌘E` 导出整篇或选区，Markdown 原样搬运、HTML 单文件自带样式、PDF 走系统打印面板（分页与中文字体交给系统）；桌面端用系统保存对话框 + 原子写，选区导出自动加「摘录」后缀，不会覆盖整篇
- **设置**：`⌘,` 调出面板调正文字号、栏宽、主题、自动保存间隔、打字机模式与聚焦段落；改完立即生效并保存
- **图片**：粘贴或拖入截图即写入工作区 `.vellink-assets/`，两种视图都能看到；导出 HTML / PDF 时自动内嵌，Markdown 导出保留相对路径
- **导入**：`⌘⇧O` 从系统对话框批量导入 `.md`，桌面端复制进工作区、浏览器端进 localStorage；标题按正文首行派生，重名自动加后缀
- **数学公式**：`$E=mc^2$` 与 `$$...$$` 在所见即所得视图里渲染为 KaTeX 公式，源码视图保留原始语法；导出用 MathML 自包含
- **Mermaid 图表**：` ```mermaid ` 代码块在所见即所得视图里渲染为 SVG（流程图 / 时序图 / 甘特图），语法错误显示原因
- **代码高亮**：所见即所得视图里的代码块按关键字 / 字符串 / 数字 / 注释着色，源码视图与导出 HTML 一致
- **扩展语法**：YAML frontmatter 属性卡、`[TOC]` 自动目录、标题锚点跳转、脚注、自动编号与图片尺寸
- **网页粘贴**：从浏览器复制的内容粘贴时自动转成 Markdown（标题 / 列表 / 粗斜体 / 链接 / 代码 / 表格 / 图片）
- **国际化**：13 个语言包（英、简中、日、韩、法、西、德、意、泰、越、印尼、马来、菲律宾），并有键位一致性单测
- **三平台**：macOS / Windows / Linux

## 快速开始

| M6.11 | 符号自动配对 | 源码视图接 CodeMirror `closeBrackets`（括号 / 引号自动补齐、选中包裹），所见即所得视图用 PM 插件在选中文本时输入 `*` / `_` / 反引号直接套粗体 / 斜体 / 行内代码。[清单](./功能差距清单.md) |

现成安装包在 [Releases](https://github.com/bepersevering/vellink/releases)。装好之后新版本在应用内升级：启动后静默检查一次，也可以按 `⌘U` 或点状态栏右下角的版本号手动检查。

```bash
# 前置：Node.js 20+、Rust 工具链、Xcode Command Line Tools（macOS）
git clone https://github.com/bepersevering/vellink.git
cd vellink
npm install
npm run dev            # 浏览器热更新（快速验收 UI）
npm run tauri dev      # 启动桌面应用
npm test               # 运行核心单测（539 项）
npm run test:e2e       # 运行 10 条浏览器冒烟（首次需 npx playwright install chromium）
npx tsc --noEmit       # 类型检查
```

架构设计与分阶段开发计划见 [`开发清单.md`](./开发清单.md)。UI 设计基准见 [`ui-prototype.html`](./ui-prototype.html)。

### 持续集成与构建

- **CI**：每次推送到 `main` 或提 PR 自动运行 `npm ci` → 版本号一致性校验 → 单测 → 类型检查 → 前端构建，并对 Rust 壳跑 `cargo check` 与 `cargo test`；`dist/` 作为 artifact 保留 7 天。
- **发布构建**：推送 `v*` 标签后，四台 runner 依次产出 macOS（arm64 / x86_64）、Windows（NSIS + MSI）、Linux（deb + AppImage）安装包，签名更新产物并发布 Release（含 `latest.json`，应用内更新就是读它）。Actions 页手动触发只产出 workflow artifacts。四个平台串行执行，避免并行 job 互相覆盖 `latest.json` 里的平台条目。
- **版本号**：只能用 `npm version patch|minor|major` 升版本，它会同步 `tauri.conf.json`、`Cargo.toml`、`Cargo.lock` 并把改动放进 tag 提交；三处不一致 CI 直接红。
- **工作约定**：每个阶段任务完成后立即 commit + push（**提交信息用英文**），以 CI 绿灯作为验收依据。

## 架构

```
L4  插件层         云存储 · AI 助手 · 语法 · 界面增强
L3  应用服务       检索 · 同步 · 链接索引 · AI 服务总线
L2  扩展运行时     贡献点 · 权限门控 · 生命周期
L1  平台内核       IR · 命令 · 事件总线 · 事务
L0  宿主层         Tauri 2 (Rust) · 文件系统 · 原子写 · 系统对话框
```

技术栈：TypeScript（主）+ Rust（Tauri 宿主壳）、React、ProseMirror（WYSIWYG，已接入）、CodeMirror 6（源码视图，已接入）、Lezer Markdown 解析（两视图同源）、ESM 插件运行时 + 八类贡献点（已接入）、WebDAV VFS + ETag 同步（已接入）、OpenAI 兼容 AIProvider + 内存向量检索（已接入）、OS 密钥链、SQLite + sqlite-vec 与 Yjs 为规划项；当前凭据存本地，向量检索在内存中运行。

## 插件开发

插件是一个带 `manifest.json` 的 ESM 模块，通过 `contributes` 声明它往宿主里加什么：

```json
{
  "id": "webdav",
  "name": "WebDAV",
  "version": "0.1.0",
  "entry": "./index.ts",
  "activationEvents": ["onStartup"],
  "permissions": ["storage", "credentials", "network", "documents:read"],
  "contributes": {
    "commands": [{ "command": "webdav.sync", "title": "立即同步" }],
    "providers": [{ "kind": "vfs", "id": "webdav.provider" }]
  }
}
```

八类贡献点已声明：命令、菜单、视图、设置表单、块渲染器、语法、Provider 与主题包。命令、块渲染器、Provider、主题包已有真实消费方；菜单 / 视图 / 语法目前只注册、尚未接入宿主 UI（见差距清单）。内置 4 个主题风格插件与 3 个常用文档插件，见[说明](./M6.46-内置插件包说明.md)。

## 设计原则

1. **IR 是唯一真源**，所有视图都是它的投影；IR 不跨 IPC 传输，避免在 Rust 侧序列化 AST
2. **存储与 AI 一律插件化**，宿主代码不认识任何具体云盘或模型
3. **本地优先**，离线可完整工作，联网后由 CRDT 合并
4. **接口契约先行**，核心类型由人把关，样板实现交给 AI

## 许可证

[VNSL-1.0](./LICENSE.zh-CN.md) —— 非商业、源代码可用协议。你可以为个人、教育、研究目的阅读、学习、修改与分享源码；商业使用、托管服务、改名再发布、用于 AI 训练均不被允许。英文原文：[LICENSE](./LICENSE)。
