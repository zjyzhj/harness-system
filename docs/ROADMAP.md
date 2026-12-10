# ROADMAP — Harness Bot 多 Goal 路线图

> 日期：2026-10-27 · 流程：Audit → Goal(s) → Spec → Design → Task → 实现
> 上游：[AUDIT.md](./AUDIT.md) · MVP 已达成（GOAL.md G1–G9 ✅）

## Goal 总览

| Goal | 名称 | 一句话 | 依赖 | 验收锚点 |
|------|------|--------|------|----------|
| **G1** | 会话与上下文工程 | 会话可搜索/归档/分页，上下文按 token 预算自动裁剪，长对话不失控 | — | 10k 消息会话秒开；自动压缩生效 |
| **G2** | 记忆升级（向量+共享） | 语义检索 + MEMORY.md 权威总结常驻 + 跨 bot 共享知识 | G1（上下文治理） | 模糊问题召回正确记忆；跨 bot 共享生效 |
| **G3** | 桌面宠物深度化 | 多形态动画 + 气泡会话入口 + 定时任务结果进宠物 + 任务闹钟 | — | 宠物可看历史、定时任务完成在宠物气泡展示 |
| **G4** | 多 bot 协作 | 群聊广播 + 富内容互发 + bot.ask 交接（~~主控编排器~~ 已退役） | G1（消息体） | 群聊 / @ 接力完成「A 调研→B 总结→C 写作」 |
| **G5** | 系统深度接入 | 授权确认弹窗 + AppleScript/键鼠/屏幕截图 + 命令白名单分组 | — | bot 经授权后能操作本机应用；每次授权留痕 |
| **G6** | 打包·安全·分发 | dmg 打包 + 签名公证 + 自动更新 + Keychain 密钥 + 审计日志 | 全部 | 可分发安装包；key 不落盘；升级静默 |

## 执行顺序与并行

```
G1 ──→ G2 ────────────┐
G3 ───────────────────┼──→ G6（打包前置：G3/G4/G5 功能稳定后）
G4 ──(依赖 G1 消息体)──┤
G5 ───────────────────┘
```

- G1/G3/G5 可并行起步（改动面不重叠）；G2 依赖 G1 的上下文治理；G4 依赖 G1 的富消息体。
- 每个 Goal 独立出 `docs/goals/G{n}-*.md` 三件套，完成即把 ROADMAP 对应行标 ✅。

## Goal 详情入口

- G1 会话上下文工程：`docs/goals/G1-spec.md` · `G1-design.md` · `G1-tasks.md`
- G2 记忆升级：`docs/goals/G2-spec.md` · `G2-design.md` · `G2-tasks.md`
- G3 宠物深度化：`docs/goals/G3-spec.md` · `G3-design.md` · `G3-tasks.md`
- G4 多 bot 协作（群聊；编排已退役）：`docs/goals/G4-spec.md` · `G4-design.md` · `G4-tasks.md`
- G5 系统深度接入：`docs/goals/G5-spec.md` · `G5-design.md` · `G5-tasks.md`
- G6 打包安全分发：`docs/goals/G6-spec.md` · `G6-design.md` · `G6-tasks.md`

## 执行状态（2026-10-27）

已产出：`docs/AUDIT.md` + `docs/ROADMAP.md` + `docs/goals/G{n}-{spec,design,tasks}.md`（G1–G6 共 18 份）。

| Goal | spec | design | tasks | 状态 |
|------|------|--------|-------|------|
| G1 会话与上下文工程 | ✅ | ✅ | ✅ | ✅ 完成（2026-10-27） |
| G2 记忆升级 | ✅ | ✅ | ✅ | ✅ 完成（2026-10-27） |
| G3 宠物深度化 | ✅ | ✅ | ✅ | ✅ 完成（2026-10-27） |
| G4 多 bot 协作（群聊） | ✅ | ✅ | ✅ | ✅ 群聊完成；编排退役（2026-11） |
| G5 系统深度接入 | ✅ | ✅ | ✅ | ✅ 完成（2026-10-27） |
| G6 打包安全分发 | ✅ | ✅ | ✅ | 🟡 进行中（dist/密钥/日志/关于页；公证与 updater 待接） |

> 后续：任选 Goal 进入实现，完成一行标 ✅ 并回填实施记录。

## G12（2026-11-10）

聊天即控制台，加上电脑、连接应用、手机、部门和地点切换。  
规格 / 设计 / 任务：[G12-spec](goals/G12-chat-console-spec.md) · [G12-design](goals/G12-chat-console-design.md) · [G12-tasks](goals/G12-chat-console-tasks.md)。  
第一截：收件箱 + bot 下线程 ✅。第二截：例行不插话 / 群内搁置 / 委派留痕与第二意见 ✅。第三截：反应即回答 / 消息分叉 ✅（F 自改撤销不做）。第四截：线程模型 / 权限档 / 用量 ✅。第五截：例行日历 / 启动补跑 / 记住结论 ✅。第六截：检查器 / 本机电脑面板 / 半双工通话 ✅。第七截：电脑后端 off/host/desktop-local/desktop-cloud（四步 + 无引擎说明 + 云端未接通说明）✅。  
**G13 UI/UX**：[规格](goals/G13-ui-ux-upgrade-spec.md) ✅ 完成（Cut A–D + §4.2 同步契约 + §6.6 态矩阵）。G12 P2 Q/R/S/T + B5 ✅（Composio / 配对网页 / 部门 Chief / 地点 / resource-lock）；云端/推送/多人为后半截。不调用 OpenMausBot 托管服务。

## G14（2026-11-12）

全软件质感与使用体验（主窗 + 设置 + 宠物 + 配对 + 托盘）。  
规格 / 任务 / alert 盘点：[G14-spec](goals/G14-craft-experience-spec.md) · [G14-tasks](goals/G14-craft-experience-tasks.md) · [alert 盘点](goals/G14-alert-inventory.md)。  
**Wave 0–4 ✅**（词典/`--st-*`/reduce-motion · 主路径 InlineError · 收件箱抽屉 · BusyBar · Connect≤3 · 灯箱纸感 · 地图/Host/窗格 · 宠物 B · 本机 QR · 托盘「打开等你」· `smoke-g14-journeys`）。

## G15（2026-11-21）

Chat-first Bot Computer：对齐 Grok——聊天即控制台，本机 Mac 作共享电脑；去掉编码终端 / 系统监听 / 检查器旁栏；`fs.write` 原生改仓，`cli.agent` 可选外包。  
规格 / 设计 / 任务：[G15-spec](goals/G15-chat-first-bot-spec.md) · [G15-design](goals/G15-chat-first-bot-design.md) · [G15-tasks](goals/G15-chat-first-bot-tasks.md)。  
**✅ 已实现**（UI 拆除 · 无头 term · `fs.write`/`fs.edit` + `requestFsWrite` · prompt/G10 路径表）。**非目标**：云电脑、合盖续跑、OAuth 市场、Vault Card/支付。

## G16（2026-11-21）

本机电脑工具箱深化：`fs.glob` / `fs.search` / `fs.mkdir` / `fs.delete`；写仓同意对齐 Grok 本机「默认先问」（Auto 仍问，Always/目录信任免问）。  
规格 / 任务：[G16-spec](goals/G16-computer-toolkit-spec.md) · [G16-tasks](goals/G16-computer-toolkit-tasks.md)。 **✅**

## G17（2026-12-05）

Multica 式任务看板与全链路升级：Issue 任务单/看板/指派自动派工/依赖唤醒/`issue.*` 工具 + 运行中实时纠偏（Live Steering）+ Git Worktree 并发隔离 + Diff 批注回喂 + 零配置 Ollama/CLI 探测 + 浏览器多 Tab/报错修 Bug + 群聊与主题预设。  
规格：[G17-spec](goals/G17-agent-board-spec.md)。 **✅ 已实现并验绿（805/805）**

## G18（2026-12-05）

系统化视觉语言、数据可视化与交互设计规范：4 级表面层级 + CJK/SF Mono 排版系统 + 全局 Toast 与快捷键表（`⌘/`）+ 可拖拽分栏 Live Stage + 任务看板拖放换列与交互式 SVG 依赖拓扑图（DAG）+ 活跃脉冲折线图 / 分布比例条 / 上下文计量条 + 消息悬浮复制/分叉与骨架屏。  
规格：[G18-spec](goals/G18-design-system-spec.md)。 **✅ 已实现并验绿**

## G21（2026-12-10）

Cordis 式可逆插件微内核、双态安全沙箱与四源开放插件市场：`EffectScope` LIFO 可逆副作用树 + `provides / inject` 服务接缝拓扑 + `activationEvents` 懒激活 + `Worker` 128MB 内存/超时硬熔断沙箱 + 5 大运行时生命周期钩子 + 随仓 8 款真·全栈官方插件 + 四阶零门槛用户创作工坊（零代码可视化拼装 / AI 一句话造插件 / 市场插件一键 Fork 二开 / 内置轻量 IDE 与试跑台）+ LiveStage 沙箱插件舞台与多屏拆窗。  
规格：[G21-spec](goals/G21-plugin-system-spec.md)。 **✅ 已实现并验绿**
