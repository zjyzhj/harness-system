# G12-DESIGN — 聊天即控制台

> Goal：G12 · 上游：[G12-spec](./G12-chat-console-spec.md) · 下游：[G12-tasks](./G12-chat-console-tasks.md)  
> 日期：2026-11-10 · 范围：全量设计；**第一截实现 = A 收件箱 + B 线程**。

## 0. 规格审查结论（已回写 Spec）

| 问题 | 处理 |
|------|------|
| Spec 写「confirm 块」 | 本仓库只有 `choice`（`mode: "confirm"`）；收件箱按 `mode` 区分 |
| A6「重启后未决仍在」 | **未答 choice 持久**；**进程内同意请求不持久**（关应用即作废/拒绝）。Spec 已写清 |
| N1 与 V 混淆 | N1 = 本机 Mac 操控面板抛光；V = Linux/云端桌面会话。独占锁共用，后端分开 |
| 花名册 `section` 与部门 | S 在现有 `Bot.section` 上加 `chiefOfStaff` / `managedSections`，不另造分区表 |
| Design 曾丢失 | 本文件为权威设计；实现以本文件 + Spec 为准 |

## 1. 线程（Session 升级）

用户可见线程 = 现有 `Session`，加字段，不另起表。

```ts
type ThreadRunState = "idle" | "running" | "waiting" | "stopped";

// Session 增补
folderId?: string | null;
modelOverride?: { providerId: string; model: string } | null;
permissionMode?: "ask" | "auto" | "always" | null;
branchOf?: string | null;
branchRootMsgId?: number | null;
userThread?: boolean;  // false=隐藏；缺省按 id 推断
```

识别（`core/user-thread.ts`）：

- id 匹配 `^(plan|sched|wh|b2b|group)-` → 非用户线程（除非 `userThread: true`）
- `archived` → 不进侧栏
- 其余 → 用户线程

并发（`core/thread-gate.ts`）：内存 `Map`；同 bot 最多 3 条 `running|waiting`；`tryBegin` / `end` / `setState`。

文件夹：`thread-folders.json`；删文件夹只清空 `folderId`。

冲突（B5，后做）：`core/resource-lock.ts` 对 `cwd` / `browser` / `host` / `desktop:<id>` 租约。

IPC：`threads:list|create|patch`，`threads:folders:*`；事件 `threads:changed`。

## 2. 收件箱（索引，不复制决定）

```ts
// core/inbox.ts
type InboxTab = "needs" | "info" | "done";
type InboxKind = "consent" | "choice" | "confirm" | "routine-wait" | "routine-result" | "brief" | "notice";
```

| kind | 源 | 持久 |
|------|----|------|
| consent | 主进程 `pendingConsentMeta` | 否（随进程） |
| choice / confirm | 消息里未答的 `choice` 块 | 是 |
| routine-* / brief / notice | 例行结果帖 / 简报（后续截） | 是（消息）+ done 标记 |

`inbox-done.json` 只记「仅通知」已读 id。角标 = `needs.length`（`app.setBadgeCount` + tray title）。

同意决定：收件箱调 `consent:respond(id)`，与原卡同一 `pendingConsent`。choice：调 `messages:answer`。

IPC：`inbox:list`、`inbox:markDone`；事件 `inbox:changed`。

## 3. UI（第一截）

- 侧栏顶：`收件箱` 行 + 角标；面板三页
- bot 行可展开：线程列表、状态点、「＋ 新线程」
- 点线程 → 打开该 `sessionId`（复用 `openSessionById` / `selectBot` 路径）

## 4. 后续块挂钩（接口预留）

| 规格 | 挂钩 |
|------|------|
| C 例行 | 执行 `sched-*`；结果帖延后到当前流式结束 |
| D 搁置 | `Group.settings.heldBotIds` |
| E 委派 | 消息块 + 第二意见 = 新 Session + `modelOverride` |
| F 撤销 | `change` 块 + UndoStack |
| G 反应 | `MessageMeta.reactions` |
| H 分支 | 新 Session `branchOf`；停旧 CLI |
| V 桌面 | `DesktopBackend`：start / frame / input / exclusive |
| Q Composio | 自备 key → Tool Router MCP；事件走 share-bridge |
| R 手机 | companion sidecar + 配对页 |
| S 部门 | `Bot.section` + `chiefOfStaff` + `managedSections` |
| T 地点 | Electron main `places[]` |

## 5. 模块与文件

| 文件 | 职责 |
|------|------|
| `core/user-thread.ts` | id / Session 是否用户线程 |
| `core/thread-gate.ts` | 并发 ≤3 |
| `core/inbox.ts` | 索引合并 |
| `core/inbox-done.ts` | 通知已读 |
| `core/types.ts` | Session / ThreadFolder 字段 |
| `core/store.ts` | list/create/patch 线程与文件夹 |
| `app/main.ts` | gate、pendingConsentMeta、IPC、角标 |
| `app/preload.ts` | `threads` / `inbox` API |
| `app/renderer/inbox-threads.js` | 侧栏 UI |
| `tests/thread-gate.test.ts` 等 | 单测 |

## 6. 风险

- 旧会话全进线程列表 → 靠 id 前缀过滤；可接受
- 同意卡无 sessionId → 绑 `activeSession`；无则收件箱仍列出，打开落到该 bot 最近线程
- 角标与浮层双通道 → 同一 consent id，决定只走一次
