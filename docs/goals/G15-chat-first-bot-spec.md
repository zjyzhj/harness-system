# G15-SPEC — Chat-first Bot Computer（对齐 Grok）

> Goal：G15 · 状态：✅ 已实现 · 日期：2026-11-21  
> 上游：[G10](./G10-cli-agent-design.md) · [G11](./G11-grok-parity-spec.md) · [G12](./G12-chat-console-spec.md)  
> 下游：[G15-design](./G15-chat-first-bot-design.md)  
> 参考：[How Grok Bot works](https://docs.x.ai/grok-bot/how-grok-bot-works) · [Computer and apps](https://docs.x.ai/grok-bot/computer-and-apps) · [Approvals](https://docs.x.ai/grok-bot/approvals-security-and-privacy)

## 1. 问题陈述

G10 把「改大仓库」锁成 `cli.agent` + 同屏编码终端；界面还有系统监听台、运行检查器旁栏。Grok Bot 则以聊天为主界面，在共享电脑上直接读写文件/跑命令，同意卡在对话里，可选观摩屏幕；Coding CLI 只是外包。Harness 本地应对齐这一交互模型：**本机 Mac = 共享电脑**，去掉旁路运维面。

## 2. 用户故事

- 作为用户，我在聊天里让 bot 改工程文件；同意后文件落盘，全程无需打开终端面板。
- 作为用户，我看不到「系统监听 / 编码终端 / 检查器」这类运维台；需要时看 Host 电脑面板或浏览器接管。
- 作为 bot，我可用 `fs.*` / `bash.run` / `term.*` 在本机做事；没有 Coding CLI 也能改仓。
- 作为用户，我仍可用 Custom Rules / Always allow 控制写仓与危险动作。

## 3. 功能需求

| # | 需求 | 验收 |
|---|------|------|
| A1 | 移除 `#coding-term` / `#ct-dock` / 终端菜单入口 | DOM 与脚本不再挂载；无自动弹面板 |
| A2 | 移除系统监听运维面（设置「系统能力」重仪表、bot 详情监听、`#watch-chip`） | 入口消失；`sys.*` 工具仍可用 |
| A3 | 移除 `#run-inspector` 旁栏与入口 | 无检查器墙；事件可仍写 audit / 聊天进度 |
| B1 | `fs.write`（及 `fs.edit`）可写用户工程 | 首次写某根强确认；Always allow → ActionRule；工作区免二次确认 |
| B2 | 工程根解析不依赖终端面板选目录 | `cwd` → `PROJECT_ROOT` → Places/最近根 → `ui.ask` |
| B3 | `term.*` 无头；文案改「后台终端 / 回写对话」 | 打开不弹面板 |
| B4 | `cli.agent` 降为可选外包 | 提示词与 grounding 不再强制改仓必走 CLI |
| C1 | 保留 Host 电脑面板、浏览器接管、Consent、Custom Rules | 观摩/同意面仍在 |

## 4. 边界

- **不做**：云电脑 / `desktop-cloud` 接通、合盖续跑、OAuth 市场、Vault Card/支付、拆除 Consent、删除 CodingPresence / `cli.agent` 后端。
- **本机 = 电脑**：与 Grok 云电脑差集写进边界，避免假「无所不能」。

## 5. 验收清单

- [x] A1–A3 UI 入口与面板消失
- [x] B1–B4 有测或可手工验证（`tests/tools.test.ts` · `tests/fs-write-consent.test.ts`）
- [x] C1 观摩/同意面仍可用（Host / 浏览器 / Consent 保留）
- [x] `bun test` 相关套件通过
