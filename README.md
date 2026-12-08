<p align="center">
  <img src="docs/screenshots/hero-banner.svg" alt="Harness Bot — Local-First AI Agent Mission Control for macOS" width="100%" />
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-F59E0B?style=flat-square" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon%20(arm64)-111827?style=flat-square&logo=apple" alt="macOS Apple Silicon" />
  <img src="https://img.shields.io/badge/Runtime-Bun-FBF0DF?style=flat-square&logo=bun&logoColor=111827" alt="Bun" />
  <img src="https://img.shields.io/badge/UI-React%2019%20%2B%20Tailwind%20v4-2563EB?style=flat-square&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/Local--First-SQLite%20FTS5%20%2B%20Keychain-10B981?style=flat-square" alt="Local-First" />
</p>

<h3 align="center">
  把分散的模型 API、Coding CLI、浏览器自动化与本地工作流，收进一个真正能干活的 macOS 智能体指挥中心。
</h3>

<p align="center">
  <strong>多智能体编队</strong> · <strong>Live Canvas 交互画布</strong> · <strong>红绿 Diff 时光机</strong> · <strong>活体浏览器人工接管</strong> · <strong>轮次耗时瀑布流</strong> · <strong>本机安全熔断护栏</strong>
</p>

---

## 一眼看懂 Harness Bot

普通 AI 客户端只能“聊天”，而日常开发工具（Claude Code / Codex / Cursor / 各类 API / 浏览器脚本 / 定时任务）又彼此割裂。

**Harness Bot** 是一个面向 macOS 的 **Local-First（本地优先）AI 智能体工作台**——你可以在一个界面里拉起一整支智能体小队（如 `架构主控`、`代码执行手`、`Diff 审阅员`），让它们直接读写代码仓、运行终端与模拟器、操作独立浏览器、产出文档与原型，并在右侧 **四合一实时舞台（Live Stage）** 中同步审阅、编辑、回滚与排错。

<p align="center">
  <img src="docs/screenshots/02-canvas-studio.png" alt="对话工作台 + 实时交互画布（Live Canvas）" width="960" />
</p>
<p align="center"><sub><strong>对话工作台 × Live Canvas 实时画布</strong> — 多图并排验收与大图画廊、Markdown 文档悬浮大纲、划词局部改写、一键宽屏分屏实时编辑</sub></p>

---

## 核心界面一览

| Mission Control 总控中心 | 红绿 Diff 审阅 & 时光机 |
| :---: | :---: |
| <img src="docs/screenshots/01-mission-control.png" alt="Mission Control 总控中心" width="460" /> | <img src="docs/screenshots/03-diff-review.png" alt="Diff 审阅与回滚" width="460" /> |
| 每日 Token / 缓存趋势、任务看板分布、活跃编队状态与一键建队 | 逐次 / 净变更切换、单双栏对比、单 Hunk 撤销、行内批注直接打回返工 |

| 行动时间轴（轮次耗时瀑布流） | Agent Board 任务看板 & 安全护栏 |
| :---: | :---: |
| <img src="docs/screenshots/04-action-timeline.png" alt="行动时间轴瀑布流" width="460" /> | <img src="docs/screenshots/05-issue-board.png" alt="任务看板与 DAG" width="460" /> |
| 按对话轮次独立归一化甘特图、重启后历史自动水合、展开查入参与输出 | 拖拽派工、Review Gate 人工验收、DAG 依赖拓扑与 Git Worktree 隔离并行 |

<p align="center">
  <img src="docs/screenshots/06-security-governor.png" alt="系统权限、密钥库与企业级安全治理" width="920" />
</p>
<p align="center"><sub><strong>企业级本机安全护栏</strong> — macOS TCC 权限体检、Keychain 密钥库、Air-Gap 隐私飞行模式、Dry-Run 演练、Token/轮次熔断与 APFS 瞬间快照</sub></p>

---

## 为什么选择 Harness Bot？

### 1. Live Stage 四合一实时舞台（边聊边审、所见即改）
- **Live Canvas 实时交互画布**
  - 自动汇聚会话中的 **Markdown 长文档、HTML / SVG / Mermaid / JSON / CSV、落盘代码文件与模拟器截图**，并支持拖入或打开本地任意文件；
  - **Markdown 文档级体验**：悬浮目录大纲（TOC）、内嵌 Mermaid 实时图表渲染、字数/阅读时长/待办进度、**无跳动划词局部改写**、一键导出独立 HTML 或打印 PDF；
  - **HTML 交互沙箱**：桌面 / 平板 / 手机三端视口切换、实时捕获 `console.error` 与运行时异常并一键**让智能体修复报错**；
  - **宽屏专注 & 左右分屏**：一键进入宽屏专注模式，宽屏下自动左源码右预览实时热更新，支持 `⌘S` 直接写回磁盘。
- **Diff 审阅 & 无损时光机**
  - 自动追踪每次 `fs.write` / `fs.edit` 变更，提供逐次快照与同文件合并「净变更」视图、单栏/双栏对比、单 Hunk 精准撤销、整轮冲突保护回滚，以及点击任意代码行发起 **PR 级行内批注返工**。
- **Bot 专属活体浏览器**
  - 每个智能体拥有隔离的登录态与 Cookie；AI 操作网页实时可见，遇到登录或验证码时自动高亮呼出**人工鼠标接管**，并支持一键抓取 Console / 失败网络请求喂给 Bot 修 Bug。
- **行动时间轴 & 安全审计**
  - 融合落盘历史、流式草稿与运行检查器事件，按轮次呈现真实耗时甘特瀑布流（App 重启不丢失），联动展示权限放行与拦截审计记录。

### 2. 多智能体编队与工程级协同
- **一句话建队**：自然语言创建角色清晰的专属 Bot，支持自定义人设、模型、推理强度、技能开关与独立工作目录；
- **群聊接力 & `bot.ask` 委派**：支持 `@` 点名协作、主控统筹拆任务、子智能体实时接力回传；
- **Agent Board 任务看板 & Git Worktree**：可视化看板 + DAG 依赖编排 + 一键批量派工，每个任务可在独立 Git Worktree 分支并行开发并干跑/合并回主仓；
- **多图 Lightbox & ⌘F 会话检索**：支持整会话多图左右切换与缩略图条、轮次目录跳转、导出 Markdown / 精美 HTML / 高清长图 PNG / DLP 脱敏时间胶囊。

### 3. 本地优先与企业级安全治理
- **真·运行时熔断护栏（BudgetGovernor）**：每日 Token 硬上限（CLI/本地模型支持自动估算兜底）、单会话最大轮次拦截、**Air-Gap 隐私飞行模式**（强制本机模型 + 拦截外网/云端工具 + 强制断网 Seatbelt 沙箱）、**Dry-Run 影子演练**（暂存变更生成 Diff/命令预览，支持一键批准真实执行或丢弃）、多模型分层自动路由（标题/摘要/自检）；
- **macOS 原生安全能力**：系统钥匙串（Keychain）加密密钥库（`{{secret:KEY}}` 占位注入，明文绝不落盘）、TCC 辅助功能/录屏权限体检、**真实 `sandbox-exec` Seatbelt 物理沙箱**、主链路与出站渠道 **DLP 敏感凭证自动脱敏**、**APFS 写时复制自动/手动快照（同盘原子暂存安全回滚）**、主进程强制 **Touch ID 高危审批**；
- **数据完全归你**：SQLite FTS5 毫秒级全文检索（启动自动增量回填并接入侧栏与 `⌘K` 全局搜索）、Crash Journal 崩溃断点续跑（覆盖对话与看板派工）、本地知识库（支持 `.docx`/`.rtf`/`.pdf` 文本提取与实时文件监听自动重索引）、整包配置/记忆热备与迁移导出。

### 4. 开放模型与工具生态
- **多模型 & 本地模型自动发现**：原生支持 OpenAI / Anthropic / Gemini 兼容接口，一键探测本机 **Ollama / LM Studio**，也可外包调用 **Claude Code / Codex / Cursor** 等 Coding CLI；
- **MCP 双向互通 & 技能体系**：既可挂载外部 MCP Server，也可一键开启**本地 MCP Server** 供外部工具调用；支持 `SKILL.md` 技能市场与「**教一遍（操作录制编译为永久技能）**」；
- **多渠道触达 & 桌面侧车**：内置 Telegram / 飞书 / 企业微信 / Slack 渠道桥、定时例行任务与日历视图、本地知识库（RAG）、全局快问条（`⌥Space`），以及可按需开关的 Live2D 桌面宠物娱乐侧车。

---

## 系统架构

```mermaid
flowchart LR
  subgraph UI["Electron 桌面端 (React 19 + Tailwind v4 + Zustand)"]
    MC["Mission Control 总控"]
    Chat["ChatWorkspace 对话工作台"]
    Stage["Live Stage 四合一舞台\nDiff · 活体浏览器 · Canvas · 时间轴"]
    Board["Agent Board 看板 & DAG"]
    Hub["Settings & Guardrails 治理中心"]
  end

  subgraph Core["Core 纯 TypeScript 运行时 (Bun)"]
    RT["BotRuntime 工具循环\n流式保序 · 纠偏 · 自进化"]
    Gov["安全与熔断护栏\nBudgetGovernor · Consent · DLP · Seatbelt"]
    Tools["原生工具链\nfs / bash / browser / sys / mcp / git-worktree"]
    Store["本地持久化引擎\nSQLite FTS5 · Checkpoints · Keychain · RAG"]
  end

  subgraph Ext["开放生态"]
    LLM["OpenAI / Claude / Ollama / Coding CLIs"]
    Ch["Telegram · 飞书 · 企微 · Slack · Webhook"]
    MCP["外部 MCP Servers / 本地 MCP Server"]
  end

  UI <-- "Typed IPC Bridge" --> Core
  RT --> Gov --> Tools
  RT --> Store
  Tools <--> LLM
  Tools <--> MCP
  Core <--> Ch
```

---

## 30 秒快速开始

> **运行要求**：macOS（Apple Silicon 优先，支持 Intel）、[Bun](https://bun.sh) ≥ 1.2，以及任意可用的云端 API 或本机 Ollama / Coding CLI。

```bash
# 1. 克隆仓库
git clone https://github.com/zjyzhj/harness-system.git
cd harness-system

# 2. 安装依赖（首次会下载 Electron 二进制）
bun install

# 3. 运行核心测试与类型检查
bun run typecheck
bun test

# 4. 构建并启动桌面端（菜单栏 + 主控台）
bun start
```

### 常用开发命令

| 命令 | 说明 |
| :--- | :--- |
| `bun start` | 构建主进程与 `renderer-v2` 前端并启动 macOS 桌面应用 |
| `bun run dev` | 快速本地构建并拉起开发版 Electron（保留 TCC 权限签名） |
| `bun run build` | 生成图标、编译 Electron 壳与 Vite React 19 前端至 `dist/` |
| `bun run typecheck` | 全仓 + `renderer-v2` 双重 TypeScript 严格类型检查 |
| `bun test` | 运行核心运行时、安全护栏、Diff、画布与时间轴单测套件 |
| `bun run dist` | 使用 `electron-builder` 打包 macOS `arm64` `.dmg` 安装包 |

<details>
<summary><strong>排障：国内网络下载 Electron 慢 / 提示找不到 Electron.app？</strong></summary>

`electron` 包安装后还需下载二进制到 `node_modules/electron/dist/Electron.app`。如果网络波动导致缺失，可执行镜像重装：

```bash
rm -rf node_modules/electron
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ bun install
bun start
```

开发签名脚本 `bun run sign:electron` 会在缺开发者证书时自动跳过，不影响本地启动与调试。
</details>

---

## 工程目录与文档

```text
harness-system/
├── app/
│   ├── main.ts                 # Electron 主进程与 IPC 编排
│   ├── preload.ts              # 强类型安全 ContextBridge
│   ├── host/                   # 安全 / 看板 / 渠道 / 极限治理 / 快问条宿主模块
│   └── renderer-v2/            # React 19 + Tailwind v4 + Zustand 现代化桌面前端
├── core/
│   ├── bot-runtime.ts          # 多轮工具循环、实时纠偏与流式状态机
│   ├── budget-governor.ts      # Token / 轮次熔断、Air-Gap 与 Dry-Run 治理
│   ├── file-checkpoint.ts      # 文件 Diff 快照、Hunk 回滚与净变更计算
│   ├── run-inspector.ts        # 执行轨迹采集与耗时结算
│   ├── issue-board.ts          # 任务看板与多智能体派工引擎
│   ├── git-worktree.ts         # Git Worktree 隔离并行开发
│   ├── dlp-guard.ts            # 敏感凭证脱敏与时间胶囊保护
│   └── ...                     # RAG / SQLite FTS5 / MCP / 渠道桥 / 桌宠侧车
├── shared/                     # 前后端共享 IPC 契约类型
├── docs/                       # 架构文档、目标规格（G1–G20）与产品截图
└── tests/                      # Bun 自动化单元测试套件
```

- 路线图与设计文档：[ROADMAP](docs/ROADMAP.md) · [GOAL](docs/GOAL.md) · [SPEC](docs/SPEC.md) · [DESIGN](docs/DESIGN.md)
- 专题规格书：[Agent Board (G17)](docs/goals/G17-agent-board-spec.md) · [Design System (G18)](docs/goals/G18-design-system-spec.md)
- 云端短链桥部署：[cloud/share-bridge/README.md](cloud/share-bridge/README.md)
- 贡献指南：[CONTRIBUTING.md](CONTRIBUTING.md)

---

## 参与贡献

欢迎 **Star**、**Fork**、提交 [Issue](https://github.com/zjyzhj/harness-system/issues) 与 [Pull Request](https://github.com/zjyzhj/harness-system/pulls)！提交代码前请确保本地通过 `bun run typecheck && bun test`。

## License

本项目以 [MIT License](./LICENSE) 开源发布。

Live2D Cubism 样本与运行时遵循其各自开放 / 专有许可，详见 [`app/renderer/live2d/LICENSE-samples.md`](app/renderer/live2d/LICENSE-samples.md)。部分交互理念受现代 AI 桌面工作台启发，**非**任何第三方厂商官方产品，亦无隶属关系。
