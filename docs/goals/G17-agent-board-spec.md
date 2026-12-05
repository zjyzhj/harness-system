# G17 规格书：Multica 式任务看板、实时纠偏、Worktree 隔离与全链路完备升级

> 日期：2026-12-05 · 对标吸收：Multica（任务单/看板/依赖唤醒/实时纠偏/`issue.*` 工具）× Conductor（Git Worktree 隔离 + Diff 行内批注回喂）× OpenClaw（Ollama/CLI 零配置冷启动）× Agent-TARS（活体浏览器多 Tab + Console/Network 报错直修）
>
> 目标：让 Harness Bot 从「单机聊天指挥台」升级为**单机零部署的 AI 团队操作系统**——既有 Issue 任务看板、依赖自动唤醒与并行 Worktree 安全改仓，又保留单机开箱即用、活体浏览器接管与行动时光机的独特优势。

---

## 1. 核心领域模型与状态机

### 1.1 Issue（任务单，`core/issue-board.ts`）

```ts
export type IssueStatus = "backlog" | "todo" | "in_progress" | "in_review" | "done" | "blocked";
export type IssuePriority = "urgent" | "high" | "medium" | "low";

export interface IssueComment {
  id: string;
  authorId: string;       // "user" | botId | "system"
  authorName: string;
  kind: "comment" | "run_log" | "handoff" | "review" | "steer" | "blocker";
  body: string;
  createdAt: number;
}

export interface IssueItem {
  id: string;             // 例如 ISS-1, ISS-2（单调递增可读编号）
  title: string;
  description: string;
  status: IssueStatus;
  priority: IssuePriority;
  assigneeBotId?: string; // 指派的 Bot；拖入 in_progress 或依赖解除时自动唤醒
  reviewerBotId?: string; // 可选审阅 Bot（进入 in_review 时可自动交接）
  parentId?: string;      // 支持子任务
  blockedBy: string[];    // 前置依赖 Issue IDs；全部变为 done 时自动唤醒本单
  repoPath?: string;      // 关联 Git 仓库路径
  worktreePath?: string;  // 若开启 Worktree 隔离，记录独立工作树路径
  worktreeBranch?: string;
  sessionId?: string;     // 关联执行会话（对话与 Diff 快照可一键下钻）
  labels: string[];
  comments: IssueComment[];
  createdAt: number;
  updatedAt: number;
}
```

### 1.2 状态机与不变量（Invariants）
1. **依赖检查**：若 `blockedBy` 中仍有状态 `!== "done"` 的前置单，禁止直接进入 `in_progress`（`canStart(id)` 返回 `{ ok: false, blockers: [...] }`）。
2. **依赖自动唤醒（Dependency Wakeup）**：当任意 Issue `A` 变为 `done` 时，自动扫描所有 `blockedBy.includes(A.id)` 且当前状态为 `todo | backlog | blocked` 的下游 Issue `B`；若 `B` 的全部前置依赖均已 `done`，将 `B` 标记为就绪并触发 `onWakeup(B)`（若已指派 `assigneeBotId`，自动排入执行并写入一条系统唤醒评论）。
3. **防环校验（Cycle Guard）**：设置 `blockedBy` 时必须检测依赖图无环（DFS），禁止自依赖或循环依赖（A→B→A）。
4. **交接闭环（Handoff & Review Gate）**：
   - Agent 完成执行后默认把 Issue 推入 `in_review`（而非直接 `done`），等待人工或 `reviewerBotId` 验收；
   - 人工点击「通过」→ `done`（触发下游依赖唤醒）；点击「批注打回」→ 追加 `review` 评论并切回 `in_progress` 自动让 Agent 按批注返工。

### 1.3 Bot 原生工具集（`issue.*`）
允许主控或专责 Bot 作为工作台一等成员直接操作任务板：
- `issue.list`：按状态 / 指派人筛选当前任务板；
- `issue.create`：创建任务单（支持 `title`, `description`, `assignee`, `priority`, `blockedBy`, `parentId`, `repoPath`, `autoStart?`）；
- `issue.update`：更新状态、指派人、描述或追加进度/阻塞评论；
- `issue.handoff`：显式交接给下一个 Bot（设置 `to`、交接说明，自动进入 `in_review` 或 `in_progress` 并记录 `handoff` 评论）。

---

## 2. 运行中实时纠偏（Live Steering，`core/bot-runtime.ts`）

### 契约
- `runtime.steer(sessionId: string, instruction: string): { ok: boolean; queued: number }`
- `runtime.pendingSteerCount(sessionId: string): number`
- IPC：`chat:steer(sessionId, text)` → `api.chat.steer(sessionId, text)`

### 执行语义
1. 当会话正在流式执行工具循环（`inflight`）时，用户输入纠偏指令不会 `abort` 中断当前模型/工具调用，而是入队 `pendingSteers`。
2. 在每轮工具结果拼装回填下一轮模型前，原子消费 `drainSteers(sessionId)`，以高优先级块 `[用户实时纠偏指令（优先遵循）]` 注入上下文，并向前端推送一条 `steer` 确认块。
3. 若模型本轮刚输出完最终回复（无新工具）但期间收到了纠偏指令，Runtime 自动消耗纠偏再跑一轮，确保用户纠偏必被响应。

---

## 3. Git Worktree 并发隔离（`core/git-worktree.ts`）

### 契约
- `isGitRepo(dir: string): Promise<boolean>`
- `createWorktree(repoPath: string, taskId: string, baseDir?: string): Promise<{ ok: true; worktreePath: string; branch: string } | { ok: false; error: string }>`
- `listWorktrees(repoPath: string): Promise<Array<{ path: string; branch?: string; head?: string }>>`
- `worktreeDiffSummary(worktreePath: string): Promise<{ files: number; summary: string }>`
- `removeWorktree(repoPath: string, worktreePath: string, opts?: { deleteBranch?: boolean; branch?: string }): Promise<{ ok: boolean; error?: string }>`

### 安全与不变量
- Worktree 目录固定创建在 `<HARNESS_HOME>/worktrees/<repoSlug>-<taskId>`（绝不污染源仓库目录）；
- 分支名强制清洗为 `harness/<slug>`，防止命令注入（所有 git 调用均使用 `execFile("git", args)` 参数数组，零 shell 拼接）；
- 路径校验拒绝家目录、根目录及非法路径。

---

## 4. 零配置冷启动自动探测（`core/auto-discover.ts`）

- 探测本机 **Ollama**（`http://127.0.0.1:11434/api/tags`，超时 1500ms）与 **LM Studio**（`http://127.0.0.1:1234/v1/models`，超时 1500ms），列出所有可用本地模型；
- 聚合 `probeCodingAgents()`（Claude Code / Codex / Cursor / Antigravity 等已安装 CLI）；
- 提供一键导入 IPC：`discovery:scan()` 与 `discovery:importProvider(candidate)`，30 秒零手动填表即可对话。

---

## 5. 前端完备度与体验升级（`app/renderer-v2/`）

1. **一级导航新增「任务板（Board · `⌘B`）」**：4 列看板（待办 / 执行中 / 待审阅 / 已完成）+ 一键建单 / 拖放或按钮流转 / 依赖标牌 / 唤醒提示 / 任务详情抽屉（含时间线、一键启停 Worktree、关联 Diff、一键验收/打回）。
2. **ChatWorkspace 升级**：
   - 忙时输入框切换为 **「实时纠偏（Steer）」** 模式（同时保留红色停止按钮）；
   - **群聊室模式**：侧栏新增「协作群组」分组，支持切换到任意群聊、查看成员头像、`@成员` 接力发言与新建群组；
   - **拖拽/选择附件与图片**：输入框支持拖入或选取本地图片/文件随消息发送；
3. **LiveStage 升级**：
   - **Diff 行内批注回喂**：每个 Diff 文件卡片支持写一条审阅批注并点击「按批注让 Bot 返工」，直接把文件路径 + 批注发给当前会话；
   - **活体浏览器 DevTools 闭环**：露出多 Tab 切换/新建/关闭条 + Console/Network 报错计数器 + **「把报错喂给 Bot 修 Bug」**一键按钮；
4. **StudioHub 补完**：
   - 能力中心新增 **MCP 一键商店**（Playwright / GitHub / Chrome DevTools / 飞书 / Obsidian / SQLite 等预设一键安装）；
   - 设置中心新增 **零配置本机模型一键扫描（Ollama / LM Studio / Coding CLI）** + **4 套精选视觉主题预设**（曜石黑 Obsidian / 暖纸 Paper / 苍松 Forest / 午夜靛 Midnight）。

---

## 6. 验收与测试矩阵

| 模块 | 测试文件 | 必须通过的断言 |
|---|---|---|
| Issue Board 核心 & 依赖唤醒 | `tests/issue-board-g17.test.ts` | CRUD 持久化、依赖防环、前置阻塞禁止启动、前置完成后自动唤醒下游、交接与打回流转 |
| Live Steering 实时纠偏 | `tests/issue-board-g17.test.ts` | 流式工具轮次中注入纠偏必被下一轮模型看到；尾轮收到纠偏自动续跑一轮 |
| Git Worktree 隔离 | `tests/git-worktree-g17.test.ts` | 真实临时 git repo 创建独立 worktree + 分支、改动互不污染主工作区、清理回收集 |
| 零配置本机探测 | `tests/auto-discover-g17.test.ts` | mock Ollama / LM Studio 端口成功发现模型，断网/未启动快速降级不阻塞 |
| 全量回归与构建 | `bun run typecheck && bun run build && bun test` | 前后端双端 0 类型错误、Vite + Bun 构建通过、全仓库 800+ 单测 0 失败 |
