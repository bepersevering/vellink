# Vellink 全项目代码审查报告

> 审查日期：2026-12-21 ｜ 审查引擎：**代码质量审查助手（code-review-doctor v1.1.0）** ｜ 口径：规则库 R-001—R-050 + 模板库 M-001—M-008
> 栈：Tauri 2 (Rust) + React + TypeScript + ProseMirror + CodeMirror ｜ 范围：全项目（TS/TSX 437 文件 74,982 行 + Rust 7 文件 1,949 行）｜ 提交基线：`ab4973f`

---

## M-007 审查口径记录

| 项 | 内容 |
|---|---|
| 被审代码来源 | 本地工作区全量源码（非粘贴片段），工作区干净 |
| 语言栈 | TypeScript 主 + Rust (Tauri host) + React 18 + ProseMirror/CodeMirror 6 |
| 意图 | 本地优先 Markdown 编辑器，普通 `.md` 落盘，三平台桌面分发，插件可扩展 |
| 未提供上下文（假设） | ① 未做运行时压测，性能项一律标「建议压测确认」(R-029)；② 插件为已安装的可信来源，但渲染结果按不可信处理；③ Tauri capability 已按 `default.json` 生效，未做真机越权测试 |
| 敏感信息扫描 | 无硬编码密钥/Token/内网地址（仅 `credentials.test.ts` 的 `"top-secret"` fixture）(R-048 通过) |
| 审查纪律 | 每条意见定位到行、四要素齐、改法可编译或标伪码、安全项不给攻击载荷、无上下文处标假设 (R-002/R-007/R-008/R-018) |

---

## 先肯定（R-047）

审查前先明确做得好的部分，避免通篇挑刺：

1. **原子写 + 内容级 CAS 双防线设计扎实**：`fs.rs` 的 `write_atomic_bytes` 用唯一临时名 + `create_new` + `sync_all` + rename + 父目录 fsync，Rust 单测含 8 线程并发写竞态用例（`fs.rs:739`），前端 + IPC 双层 CAS 闭合 TOCTOU 窗口（`workspace-fs.ts:278-314`、`fs.rs:288-304`）。这是整个项目最见功力的部分。
2. **路径校验分层清晰**：`markdown_path` / `export_target` / `asset_target` / `document_path` 四套独立 allowlist，注释明确说明为何不混用（`fs.rs:411-430`）。git 命令全走固定参数 + `current_dir`，无 shell，无注入面（`git.rs:65-81`）。
3. **插件权限非纸面声明**：`runtime.ts` 的 `require(record, "network"|"credentials")` 真实 gate API（`runtime.ts:611,718-719`），worker 沙箱可终止 + 结果回放前 sanitize（`worker-sandbox.ts:96-157`），熔断 `guard.ts` 有 cooldown。
4. **导出转义体系诚实**：`text/escape.ts` 明确区分 `xmlText/xmlAttr/htmlText/ooxmlText` 四种语义而非粗暴合并（`escape.ts:1-79`），这是有文档意识的做法。
5. **工程质量护栏到位**：0 个 TODO/FIXME，catch 块绝大多数有降级注释或计数，13 语言 i18n 有 fan-in 架构护栏，1380 单测 + 13 E2E + 26 Rust 单测。

---

## M-001 四级分级意见表（主交付）

```
语言/框架【TS + Rust/Tauri2】｜关注点【全维】｜上下文范围【整文件 + 全局交叉验证】
```

| 级别 | 行号/片段 | 问题 | 为什么 | 改法（可编译或伪码标注） |
|---|---|---|---|---|
| **major** | `sanitize.ts:52,150,170` | 插件 HTML 白名单的 `SAFE_URL` 允许 `data:image/svg+xml;`，且该判定同时用于 `href` 与 `src` | SVG 是Active Content：`data:image/svg+xml` 可内嵌 `<script>`/`<foreignObject>`。放在 `href` 上点击可能导航执行；放在 `src` 上多数浏览器虽禁用脚本，但把同一白名单一分为二是修此类的前提。插件渲染结果会经 `replay()` 注入真实 DOM（`worker-sandbox.ts:153`），构成 XSS 链路 | 拆分 URL 判定：`href` 只允许 `https?: / mailto: / # / ./ / /`（去掉 data:）；`src` 单独保留 `data:image/(png\|jpeg\|gif\|webp)`，**移除 svg+xml**。伪码：<br>`const HREF_SAFE=/^(https?:\/\/\|mailto:\|#\|\.\/\|\/)/i;`<br>`const IMG_SAFE=/^(https?:\/\/\|data:image\/(png\|jpeg\|gif\|webp);)/i;`<br>`if(key==="href"&&HREF_SAFE.test(v) \|\| key==="src"&&IMG_SAFE.test(v)) ...` |
| **major** | `html-raw.ts:75` | 导出 HTML 的 iframe 用 `sandbox="allow-scripts allow-same-origin"` | 这两个 flag 同时出现是经典沙箱逃逸组合：同源脚本可自行移除 sandbox 属性，等于无沙箱。导出文件双击打开时同源即 `file://`，恶意 iframe 内容可访问父文档 DOM | 二选一：若 iframe 只需展示，去掉 `allow-scripts` 只留 `allow-same-origin`；若需脚本，改 `allow-scripts` 不带 `same-origin`。修改为 `sandbox="allow-scripts"`（按实际嵌入内容确认，此处标假设）(R-049) |
| **major** | `fs.rs:96-105` + `bridge.ts:51-59` | `markdown_path` 只校验「绝对路径 + 扩展名」，未校验路径是否落在选定工作区 root 内；`read/write/trash/rename` 命令均不接收 root | 文件对话框拿到绝对路径是设计，但 IPC 命令是 WebView 可调用面：被注入的脚本或恶意插件可传入工作区外任意 `.md` 绝对路径读写/改名/移入回收站（如其他项目、`.ssh` 下的 `.md` 配置）。与 README「files inside one workspace directory」的安全声明不符。**假设**：Tauri 信任模型里前端本就可信，但插件系统引入第三方代码，风险为真实 | 给四类命令增加 `root: String` 参数，校验 `target.starts_with(canonical_root)`（Windows 统一大小写 + canonicalize 防 `..`/symlink）；前端调用点补传当前 `workspaceDir`。伪码：<br>`fn in_root(root:&str,target:&Path)->Result<(),String>{ let r=canonicalize(root)?; let t=canonicalize(target)?; if !t.starts_with(r){return Err("outside workspace".into())} Ok(()) }` |
| **major** | `sanitize.ts:52` `worker-sandbox.ts:43` | 插件 renderer 源码经 `new Function(data.source)` 在 Worker 内执行；Worker 内可访问 `fetch`/`importScripts`，不受 `runtime.ts` 的 `require("network")` 约束 | 浏览器模式下 Worker 与主线程同源，`fetch` 可直接外发数据到任意 URL，绕过权限模型。虽 sanitize 限制了回放 HTML，但数据外泄面在「执行」而非「回放」 | 在 WORKER_SOURCE 顶部遮蔽网络全局：`var fetch=undefined,XMLHttpRequest=undefined,WebSocket=undefined,importScripts=undefined;`（在 `new Function` 之前的作用域），或在创建 Worker 时用 CSP/Blob 限制。标注：需验证遮蔽后宿主注入的 `host` 对象是否仍够用（R-002 假设） |
| **minor** | `file-lock.ts:208-227` | 浏览器锁后端 `acquire` 是「先读后写」非原子：两个 tab 同时进入时都可能读到无锁并双双写入成功 | 纯逻辑竞态；dev/CI 用，桌面端走内核锁不受影响。E2E 未覆盖「真正并发 acquire」 | 用 `localStorage` 无法原子 CAS，可加一层 `navigator.locks`（Web Locks API）包住 read-modify-write，或在租约里加随机 nonce + 二次确认。标假设：是否值得取决于 dev 模式是否允许双写（R-002） |
| **minor** | `fs.rs:658-690` `fs_reveal` | Windows 分支 `explorer /select,{path}` 把整个 path 拼进单个参数 | 无 shell，`Command::arg` 不解析特殊字符，不是命令注入；但 Windows Explorer 对 `/select,` 后含逗号/特殊字符的路径解析不稳 | 改用 `explorer /select,"{path}"` 并测试含空格/逗号/中文路径；或统一用 `explorer {parent}` 只定位目录（牺牲选中文件）。建议真机验证（R-029） |
| **minor** | `useWorkspace.ts:296-336` | 文件监听用「事件 + 30s 轮询」双路径，`scan` 用 `mutationRef` generation 防抖，但外部删除的文档在 `detector.diff` 后没有看到显式的批量清理逻辑 | 若外部批量删除/改名，`detector` 的 candidates 处理在 318 行之后被截断未审全；generation 检查存在，风险可控但需确认删除分支是否覆盖 | 复核 `useWorkspace.ts:318-360` 的删除/改名处理，补一条 E2E：外部删除后工作区不再显示该文档且不自动重建。此项为「需确认」而非已确认缺陷 (R-002) |
| **minor** | `file-lock.ts:48-55` `lock.rs:76-83` | 两端各实现一份 FNV-1a，JS 版用 `charCodeAt`（UTF-16 code unit），Rust 版用 `as_bytes()`（UTF-8 byte） | 对非 ASCII 路径（中文文件名）两版哈希值不同。桌面端与浏览器端不会同时对同一工作区生效，故无实际冲突；但两份实现若无交叉测试，未来一旦共享 key 空间会错位 | 加一条交叉测试锁定「同一路径两版哈希一致」；若无法一致，在注释中明确「key 空间不共享」的前提。当前影响：无 (R-002) |
| **nit** | 全局（合并一条） | ① `html.ts:91-98` 模块级可变渲染状态 `footnoteNumbers/mathCounter/tableWidths` 依赖「同步非重入」假设；② `i18n` 15 文件约 1.3 万行、单文件约 1000 行；③ `Editor.tsx`(1149)/`fs.rs`(1032)/`markdown.ts`(1025) 三个超长文件 | ① 同步假设当前成立，但若未来引入并发渲染会串号；②③ 维护成本，非缺陷 | ① 渲染状态改为显式参数对象传入，或在注释顶部标注「禁止异步化」；②③ 维持现状（已有 M6.43/M6.44 分层文档），不强行拆分 (R-009/R-027) |

---

## M-002 安全检查专列

| 类别 | 命中行 | 模式说明 | 修法方向 | 是否给载荷 |
|---|---|---|---|---|
| XSS（存储/渲染） | `sanitize.ts:52` | SVG data URI 白名单跨 `href`/`src` 复用 | 拆分判定，`href` 去 data: | 否（只描述） |
| 沙箱逃逸 | `html-raw.ts:75` | `allow-scripts` + `allow-same-origin` 并存 | 去掉其一 | 否 |
| 权限绕过 | `worker-sandbox.ts:43` | Worker 内 `fetch`/`importScripts` 不受插件 permission gate | 遮蔽网络全局 | 否 |
| 路径越界 | `fs.rs:96-105` | IPC 命令无 workspace root 约束 | 加 root 前缀校验 | 否 |
| 命令注入 | `git.rs:65-81` / `keychain.rs:23-60` | 检查结论：**无**。全走 `Command::args` 分离参数，无 shell | 无需修改 | 否 |
| 硬编码密钥 | 全局扫描 | 检查结论：**无** | 无需修改 | 否 |
| 依赖漏洞 | `Cargo.toml` / `package.json` | 静态审查无法判定真实 CVE，不臆断 (R-019) | 建议 `npm audit` + `cargo audit` 在 CI 加门禁 | 否 |
| 凭证落盘 | `credentials.ts:createLocalCredentialStore` | 桌面降级时 secret 写入 localStorage，但通过 `status.protected=false` 明确告知 (R-022) | 保持现状，降级提示已到位 | 否 |

---

## M-003 性能热点提示卡

| 位置 | 现象 | 推断复杂度/IO 模式 | 建议 | 备注 |
|---|---|---|---|---|
| `worker-sandbox.ts:79-83,100` | 每次渲染新建 Worker + 结束即 `terminate()` | 每个代码块/插件渲染一次 Worker 创建开销 | 对高频 inline 渲染可考虑 Worker 池复用；但换来的是隔离性下降 | 建议压测确认；非热点不炫技 (R-027/R-029) |
| `workspace-fs.ts:311-314` | 每次保存前 `deps.read(doc.id)` 全量读盘做 CAS | 一次额外文件读 I/O / 保存周期 | 当前为正确性必需，不建议优化掉 | 建议压测确认大文档（>1MB）时的保存延迟 |
| `useWorkspace.ts:305-336` | 30s 轮询 `listMeta()` 扫全目录 + 事件双路径 | O(文件数) / 30s | 目录很大时可评估只轮询当前工作区层级 | 建议压测确认 (R-029) |
| `fs.rs:117-146` `walk` | 列表遍历递归，`MAX_DEPTH=6` 上限 | O(文件数)，已有深度/符号链接保护 | 无问题 | 无需改动 |

---

## M-004 可读性重构前后对照（择一示例，R-031/R-037）

**改前**（`sanitize.ts:150`，一个白名单一分为二前）：

```ts
else if ((key === "href" || key === "src") && safeUrl(value))
  attrs += ` ${key}="${escapeAttr(value)}"`;
```

**改后**（伪码标注，行为对合法 URL 不变，仅收紧 data: 适用范围）：

```ts
const urlOk = key === "href" ? hrefSafe(value) : key === "src" ? imgSafe(value) : false;
if (urlOk) attrs += ` ${key}="${escapeAttr(value)}"`;
```

说明：拆分 `href`/`src` 判定消除 SVG 向量；对 http(s)/mailto/相对路径行为不变；`data:image/svg+xml` 从两者中移除属**行为变更**（安全修复），非纯重构，单独说明 (R-037)。

---

## M-005 测试缺口清单

| 用例 | 类型 | 输入 | 预期 | 现状 |
|---|---|---|---|---|
| 插件 HTML `href="data:image/svg+xml;..."` | 安全/回归 | 恶意 renderer 输出 | 导出 DOM 中该 href 被剥离 | 缺（建议随 major#1 补） |
| 导出 iframe sandbox 属性 | 安全 | 含 iframe 的 md 导出 | sandbox 不含 `allow-scripts allow-same-origin` 组合 | 缺（建议随 major#2 补） |
| 工作区外路径读写 | 安全/边界 | `/etc/hosts.md` 或外盘绝对路径 | 被 root 前缀校验拒绝 | 缺（建议随 major#3 补） |
| 双 tab 并发 acquire | 并发 | 两页面同时抢同一锁 | 仅一个 owned | 缺（当前 E2E 是串行） |
| Worker 内 fetch 被遮蔽 | 安全 | renderer 调 fetch | 抛错/不可用 | 缺 |
| 外部批量删除文档 | 异常/回归 | watcher 报多个删除事件 | 工作区同步移除且不重建 | 需确认（见 minor#4） |
| 非 ASCII 路径锁 key 一致性 | 边界 | 中文文件名 | 两端哈希一致或明确不共享 | 缺 |

可测性障碍：Worker 沙箱依赖 `Worker` 全局，Node 测试用 `canSandbox()` 降级，网络遮蔽的验证需 headless 浏览器 E2E（R-042）。只给清单，不承诺结果 (R-044)。

---

## M-006 合并结论单

```
最高级问题：major（4 项：SVG XSS / iframe 沙箱逃逸 / 路径越界 / Worker 权限绕过）
结论：改后合并（R-046：由最高级 major 推导，无 blocker）
必改项（major）：sanitize.ts:52；html-raw.ts:75；fs.rs:96-105 + bridge.ts；worker-sandbox.ts:43
建议项（minor/nit）：file-lock 原子性、fs_reveal 参数、watch 删除分支、哈希一致性 + 1 条 nit
```

**总体判断**：这是一个**工程质量高于同类平均水平**的项目——原子写、CAS、权限门、转义语义分离、架构护栏都做得很扎实，0 TODO、测试矩阵完整。4 个 major 集中在「安全边界」这一层：核心数据不丢（atomic+CAS 已证），但**外部输入面（插件输出、IPC 路径、导出 HTML）的边界还可以收紧**。没有发现会导致数据丢失的 blocker。

按 R-045 三态：**改后合并**——建议按 major 清单逐项修复并补对应测试后再发版；minor 可排入后续迭代。

---

## M-008 交付自查单

| 检查项 | 依据 | 状态 |
|---|---|---|
| 每条意见定位到行 | R-006 | ✅ |
| 四要素齐（问题/为什么/改法） | R-007 | ✅ |
| 改法可编译或伪码标注 | R-008 | ✅（伪码处均标注） |
| 安全专列未含攻击载荷 | R-018 | ✅ |
| 性能项标「压测确认」 | R-029 | ✅ |
| 无上下文处标假设未臆断 | R-002/R-049 | ✅ |
| 敏感信息已提示脱敏 | R-048 | ✅（无敏感信息） |
| 给了三态合并结论 | R-045 | ✅ |
| 先肯定后建议语气建设性 | R-047 | ✅ |
| nit 已合并未刷屏 | R-009 | ✅ |

---

## 附：本次审查的边界说明

- 静态审查不等于安全审计：运行时漏洞、依赖真实 CVE、业务逻辑缺陷需专业工具与人工审计（SKILL 边界）。
- 本次未运行压测、未做真机越权测试；性能与平台相关项均标注「建议压测/真机确认」。
- 审查基于 `ab4973f` 基线；报告中行号以该提交为准。
- 高频问题回填建议（R-050）：把「URL 白名单一分为二」「IPC 命令 root 边界」两条加入项目的 `scripts/check-arch.mjs` 或评审清单，防止后续新增命令/白名单时重复引入。

---

## 修复实施记录（2026-12-21 当日完成）

> 以下为审查后按清单逐项落地的结果，每项均补测试并即时提交推送。**结论从「改后合并」升级为「可合并」**。

### 4 个 major（必改项）

| # | 提交 | 改动 | 测试 |
|---|---|---|---|
| 1 | `a8b53d1` | `sanitize.ts` 把单一 `SAFE_URL` 拆成 `SAFE_HREF_URL`（仅 http(s)/mailto/相对锚点）与 `SAFE_SRC_URL`（http(s)/位图 data URI），两处消费点按 attr 分派；`data:image/svg+xml` 从两者移除 | `sanitize.test.ts` +4：渲染 HTML 剥离 SVG href/src、href 拒绝一切 data URI、合法导航/位图 URL 保持，14/14 通过 |
| 2 | `08edda0` | `html-raw.ts` 导出 iframe 的 `sandbox` 由 `allow-scripts allow-same-origin` 改为仅 `allow-scripts`，保留嵌入播放器能力同时切断同源提权 | `html-raw.test.ts` +1：断言 sandbox 不含 `allow-same-origin`；连同 `html-nodes` 15/15 通过 |
| 3 | `cda063a` | `fs.rs` 新增 `scoped_path` / `scoped_markdown_path`，对 read/write/trash/trashFolder/rename 五个命令加 `root: Option<String>`，canonicalize 后做前缀校验（Windows/macOS 大小写不敏感，拒 `..`/symlink）；`bridge.ts` 透传 root，`workspace-env.ts` 用闭包把 root 绑定到工作区 deps；导入对话框读外部 md 的合法路径不传 root | `fs.rs` +1：验证越界文件读写/改名/移入回收站全被拒且原文件不变、`..` 内外之分、trash_dir 越界拒绝、`None` 保持导入行为。Rust 28 测试全过 |
| 4 | `b50ecb3` | `worker-sandbox.ts` 在 WORKER_SOURCE 顶部遮蔽 `fetch`/`XHR`/`WebSocket`/`importScripts`/`EventSource`/`navigator.sendBeacon`，renderer 经 `new Function` 执行时无法外发数据；导出 WORKER_SOURCE 供测试 | `worker-sandbox.test.ts` +1：用 `node:vm` 真实执行 worker 源码，注入伪网络全局，断言插件内六类全局均 `undefined` 且 host 注入仍可用，5/5 通过 |

### 4 个 minor + 1 nit

| # | 提交 | 改动 | 测试 |
|---|---|---|---|
| 5 | `8129964` | 浏览器锁 acquire 的 read-check-write 用注入式 `LockMutex` 包成临界区，默认走 `navigator.locks`（跨 tab 互斥），无 Web Locks 的宿主降级为直调 | `file-lock.test.ts` +1：注入 promise-chain 串行 mutex，两个并发 acquire 仅一个 owned、无临界区重叠，11/11 通过 |
| 6 | `bfcaba3` | `fs_reveal` 的 Windows 分支把 `/select,` 与路径拆成两个参数（提取 `explorer_reveal_args` 纯函数），修掉含空格/CJK 路径被整体加引号导致 explorer 丢失 `/select,` 前缀的问题 | `fs.rs` +1：断言参数恰好两个、分隔符独立、路径原样保留 |
| 7 | `dffbb4e` | 复核 `syncExternal` 删除分支：确认 `present` 集合已正确移除磁盘上消失的干净文档，脏文档保留（原即无缺陷） | `layers.test.ts` +1：补「脏文档在外部删除时仍保留未保存内容」的边界用例，8/8 通过 |
| 8 | `a5b4121` | JS `fnv1a` 由 UTF-16 code unit + 混合位宽改为 UTF-8 字节的 64 位 FNV-1a（BigInt），与 `lock.rs` 逐字节一致，消除中文路径两端哈希错位 | `file-lock.test.ts` +1：用 Rust 生成的基准值锁定 ASCII/中文路径哈希一致，12/12 通过 |
| nit | `4358da6` | `html.ts` 模块级渲染状态加「RENDER STATE — DO NOT ASYNCIFY」注释块，明确同步非重入前提与异步化改造方向 | 注释变更，typecheck/lint 通过 |

### 最终验证矩阵

- **Rust**：`cargo test` 28/28 通过（审查前 26，+2）
- **前端单测**：1389 通过 / 4 跳过（审查前 1380，+9）
- **E2E**：13/13 通过
- **静态**：三套 typecheck、lint、arch 全绿
- **构建**：`vite build` 成功（1893 模块，bundle 2.44 MB）。首次 `npm run build` 因沙箱 safe-delete 二进制清空 `dist` 超时（`ETIMEDOUT`）失败，属环境工具问题，手动清空后重跑通过，与代码无关。
- **提交链**：`a8b53d1` → `08edda0` → `cda063a` → `b50ecb3` → `8129964` → `bfcaba3` → `dffbb4e` → `a5b4121` → `4358da6`，全部已 push，工作区干净。

### 未采纳 / 保留说明

- **报告 M-005 的「双 tab 并发 acquire」E2E**：用 `node:vm` + 串行 mutex 的单测覆盖了同一竞态的判定逻辑；真实浏览器 `navigator.locks` 的跨 tab 互斥无法在 headless 串行 E2E 中可靠触发，故未新增 flaky 用例。
- **报告 M-002 的 `npm audit` / `cargo audit` CI 门禁**：`npm audit --omit=dev` 已于 2026-12-21 追加到 CI frontend job（本地确认生产依赖 0 漏洞，dev-only 公告不 ship 故不 gate）；`cargo-audit` 工具本机未安装、Rust 传递依赖漏洞存量未验证，本轮不强行加，保持建议状态。
- **iframe sandbox 保留 `allow-scripts`**（按报告标注的假设）：Vellink 嵌入的多为需脚本的第三方播放器；若产品上确认只需静态展示，可进一步去掉 `allow-scripts`。

---

## 收尾：护栏回填与遗留项盘点（2026-12-21 续）

审查清单逐项修复后，继续把报告里"明确标注但未做"的项推进一轮。

### 本轮新增（均已推送）

| 提交 | 改动 | 验证 |
|---|---|---|
| `51977a7` | **R-050 护栏回填**：`scripts/check-arch.mjs` 新增 `security-ratchet` 硬规则——① `sanitize.ts` 必须保持 `SAFE_HREF_URL` / `SAFE_SRC_URL` 分离、不得出现合并的 `SAFE_URL`、href 不得含 `data:`、src 不得含 `svg+xml`；② `fs.rs` 五个原生文件命令必须带 `root: Option<String>` 且 `scoped_path` / `scoped_markdown_path` 存在。做**反向验证**：在临时镜像注入"合并白名单 + 删 root"后规则精确报 3 条违规，证明不是永远不报警的空检查 | `arch: clean`；注入违规后 `security-ratchet 3 violations`，临时目录已清理 |
| `dc0bde1` | **CI 生产依赖门禁**：frontend job 在 `npm ci` 后加 `npm audit --omit=dev`，fail fast；dev-only 公告不 ship 故不 gate | 本地 `npm audit --omit=dev` → 0 漏洞 |

### 仍需外部条件 / 产品决策（本轮未动，非缺陷）

- **cargo audit 门禁**：本机未装 `cargo-audit`，Rust 传递依赖漏洞存量未验证；强加会让 CI 因未知存量变红。装好工具并跑过基线后可补。
- **iframe 去 `allow-scripts`**：产品决策项，需确认嵌入内容是否只需静态展示（去掉会废掉第三方播放器）。
- **双 tab 并发 E2E**：已用 `node:vm` + 串行 mutex 单测覆盖同一竞态判定，headless 串行下 `navigator.locks` 跨 tab 互斥不可靠，不新增 flaky 用例。
- **性能压测**（Worker 池复用 / CAS 全量读盘 / 30s 目录轮询）：报告标注"建议压测确认"，非缺陷，需真实大文档与目录环境。
- **实机验证项**：E4 标题栏拖拽 / E5 发版实跑（需 GitHub signing secret）/ F1–F3 桌面实机，均需真实桌面或外部条件。
- **功能路线图**：G18–G22（Bases / Canvas / 发布分享 / 移动端 / Web Clipper）为"有商业前提再做"的 10–20 人日工程；D4 快捷键自定义明确暂不做。

### 最终验证矩阵（本轮后）

- **静态**：arch（含新 `security-ratchet`）/ lint / 三套 typecheck 全绿
- **单测**：1389 通过 / 4 跳过 · **E2E**：13/13
- **构建**：`vite build` 成功（2.03s）。`npm run check` 本地全量 format 告警仍是 Windows `core.autocrlf=true` 与 prettier LF 的既有冲突，CI Linux 不受影响。
- **提交链**：`51977a7` → `dc0bde1`，全部已 push，工作区干净。
