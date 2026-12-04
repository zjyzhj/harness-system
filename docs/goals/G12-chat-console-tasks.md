# G12-TASKS — 聊天即控制台

> Goal：G12 · 上游：[G12-design](./G12-chat-console-design.md)

## 第一截（A 收件箱 + B 线程）

| ID | 任务 | 验收 | 状态 |
|----|------|------|------|
| T1 | Spec / Design / Tasks + ROADMAP；规格审查回写 | 三件套齐全 | ✅ |
| T2 | Session 线程字段 + `user-thread` + ThreadFolder | 类型已加 | ✅ |
| T3 | `thread-gate` 并发 ≤3 + 测 | 9 测中相关过 | ✅ |
| T4 | `inbox` / `inbox-done` + 测 | 相关过 | ✅ |
| T5 | Store：list/create/patch 线程与文件夹 + 测 | 相关过 | ✅ |
| T6 | main：gate、pendingConsentMeta、IPC、角标 | 已接 | ✅ |
| T7 | preload 事件 `inbox:changed` / `threads:changed` | API 齐 | ✅ |
| T8 | 侧栏：展开 bot → 线程 / 新线程 / 文件夹 | `inbox-threads.js`（建夹·移动·删夹不删史） | ✅ |
| T9 | 侧栏收件箱三页 + 角标刷新 | 同左；仅通知接例行结果；waiting 入 needs | ✅ |

## 第二截（C 例行不插话 + D 搁置 + E 委派）

| ID | 任务 | 验收 | 状态 |
|----|------|------|------|
| T10 | 例行在 `sched-*` 跑；结果延后到目标会话空闲；安静不帖；失败只说一次；「查看这次运行」 | C1–C5 | ✅ |
| T11 | `heldBotIds` + 停/恢复口令；`canSpeak` 跳过；忙了…折叠；没有摘要再要一次 | D1–D5 | ✅ |
| T12 | `bot.ask` 来源会话留痕；群外注明；`opinion.second` 开线程 / 拒绝嵌套与群聊 | E1–E5 | ✅ |

## 后续截

| ID | 任务 | 规格 | 状态 |
|----|------|------|------|
| T13 | 自改配置一行 + 撤销 | F · 不做 | — |
| T14 | 反应即回答（表情 / 👍👎 答 choice 与同意卡） | G | ✅ |
| T15 | 消息分叉（编辑 → 新线程，旧分支保留） | H | ✅ |
| T16 | 对话头模型 / 发送框档位 / 用量标题 | I J K | ✅ |
| T17 | 例行日历与启动补跑 / 记住结论 | L | ✅ |
| T18 | 检查器 / host 面板 / 通话 | M N O | ✅ |
| T19 | 本地 Linux 桌面四步（off/host/desktop） | V | ✅ |
| T20 | 自备 Composio | Q | ✅ |
| T21 | 配对网页 | R | ✅ |
| T22 | 部门与 Chief | S | ✅ |
| T23 | 地点切换 | T · profile 可 relaunch 换 HARNESS_HOME；remote 开 URL | ✅ |
| T24 | resource-lock（B5） | B5 | ✅ |
