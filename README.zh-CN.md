# Vellink

[![CI](https://github.com/bepersevering/vellink/actions/workflows/ci.yml/badge.svg)](https://github.com/bepersevering/vellink/actions/workflows/ci.yml) [![桌面构建](https://github.com/bepersevering/vellink/actions/workflows/build-desktop.yml/badge.svg)](https://github.com/bepersevering/vellink/actions/workflows/build-desktop.yml)

[English](./README.md)

> 一个安静的 Markdown 编辑器，导出最保真。专注写作，文件始终是普通 `.md`；导出 Word、EPUB、PDF、HTML 时，公式、脚注、表格都不丢。

Vellink 让写作界面保持安静：文件树、大纲、高级工具在你不需要时都不出现。它关心的不是编辑器本身，而是**文档离开它时依然完整**。

## 为什么做这个

大多数写作工具都逼你取舍：写得舒服的，导出往往一塌糊涂；导出格式丰富的，写起来又处处受阻。Vellink 围绕一份文档模型构建，因此两个视图始终同步，每个导出器都从同一份真源工作。

内核是带双向 source map 的文档 IR。它本身不是卖点——它是「切视图不改写正文」的原因，也是「Word 导出里留下真正的公式而不是截图」的原因。

## 核心特性

- **无扰写作**：专注模式隐藏界面；命令面板（`⌘P`）让高级工具只差一次按键
- **所见即所得 + 源码双视图**：共享光标与单一撤销栈，切换不改写正文
- **导出保真**：`⌘E` 输出 Markdown、HTML、PDF、DOCX、EPUB、ODT、LaTeX、MediaWiki——公式变成真正的 Word/ODF 公式，脚注仍是脚注，图片保留尺寸
- **文件始终是你的**：选定文件夹里的普通 `.md`，没有数据库、无厂商锁定；改名跟随首个标题，删除进 `.vellink-trash`
- **本地优先**：内置文件监听回灌外部改动；会话级文件锁让第二个窗口只读观察而不是抢同一份草稿；WebDAV 与 Git 是可选插件，离线编辑绝不静默覆盖
- **打字即成型**：标题、列表、任务项、粗斜体、代码围栏、URL 随写随成型；KaTeX 公式与 Mermaid 图表就地渲染
- **查找与全库搜索**：双视图内替换；全库搜索带标签过滤，每篇文档各留一步撤销
- **图片与粘贴**：截图写入 `.vellink-assets/` 并在导出时内嵌；浏览器 HTML 粘贴转成干净 Markdown
- **可定制**：主题、自定义 CSS、13 种语言、10 个可绑定快捷键与可携带的 JSON 配置
- **三平台**：macOS / Windows / Linux，支持应用内更新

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
npm test               # 运行核心单测（1380 项）
npm run test:e2e       # 运行 13 条浏览器冒烟（首次需 npx playwright install chromium）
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

技术栈：TypeScript（主）+ Rust（Tauri 宿主壳）、React、ProseMirror（WYSIWYG，已接入）、CodeMirror 6（源码视图，已接入）、Lezer Markdown 解析（两视图同源）、ESM 插件运行时 + 八类贡献点（已接入）、WebDAV VFS + ETag 同步（已接入）、OpenAI 兼容 AIProvider + 混合检索（已接入）：配置嵌入模型时用真实语义向量，未配置时退回本地 n-gram 词法召回；面板始终标明当前模式。OS 密钥链、SQLite + sqlite-vec 与 Yjs 为规划项；当前凭据存本地，向量在内存中运行。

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
3. **本地优先**，离线可完整工作；可选的同步插件裁决改动，绝不静默覆盖
4. **接口契约先行**，核心类型由人把关，样板实现交给 AI

## 许可证

[VNSL-1.0](./LICENSE.zh-CN.md) —— 非商业、源代码可用协议。你可以为个人、教育、研究目的阅读、学习、修改与分享源码；商业使用、托管服务、改名再发布、用于 AI 训练均不被允许。英文原文：[LICENSE](./LICENSE)。
