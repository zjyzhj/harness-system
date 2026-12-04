# G15-DESIGN — Chat-first Bot Computer

> Goal：G15 · 上游：[G15-spec](./G15-chat-first-bot-spec.md) · 下游：[G15-tasks](./G15-chat-first-bot-tasks.md)

## 1. 产品模型

```
Chat + Consent ──► Native tools (fs / bash / term / browser / sys / apple)
                      │
                      ├─► Local Mac（共享电脑）
                      ├─► Optional Host / browser watch
                      └─► Optional cli.agent（外包 Coding CLI）
```

三条路径（全部 **不亮** coding-term）：

| 路径 | 用户看到 | Bot |
|------|----------|-----|
| 看/找文件 | 对话卡片 | `fs.list` / `fs.read` / `file.send` |
| 原生改仓 / 短命令 | 同意卡 + 结果回写 | `fs.write` / `fs.edit` / `bash.run` / `term.*` |
| 可选外包 | 同意卡 + 摘要 | `cli.agent` |

## 2. 写路径与同意

- `fs.write` / `fs.edit`：解析绝对路径；若在 bot 工作区或全局 workspace → 直接写；否则取「写根」（工程根 / 家目录下首层有意义根）做 `fs:write` 强确认（once / always → ActionRule）。
- Always allow 文案与 G11 一致，写入账号级 Allow。
- `bash.run` 仍走现有命令同意；工程根可降路径风险提示。

## 3. 无头终端

- 保留 `CodingPresence` PTY 槽；删除 renderer 同屏 UI。
- `term.open` 成功文案：「后台终端已开，结果会回写对话」。
- cwd：`args.cwd` → `PROJECT_ROOT` → Places/最近 → 缺则返回可读错误并建议 `ui.ask` / `env.set`，**不**提终端面板。

## 4. UI 拆除清单

| 面 | 处理 |
|----|------|
| coding-term / ct-dock / ct-toggle | 删 DOM、脚本引用、CSS 入口；文件可留空壳或删挂载 |
| 系统能力仪表 / 系统监听 / watch-chip | 删入口与区块；`sys.*` 保留 |
| run-inspector 旁栏 | 删 DOM 与 toggle；`RunInspector` 核心可继续缓冲给 audit |

## 5. Prompt / Grounding

- 去掉「改仓库必须 cli.agent」「界面终端面板已亮起」。
- grounding：声称已改文件须有 `fs.write` / `fs.edit` / `cli.agent` / 相关工具结果。
- Presence 行描述后台终端状态，不提面板。
