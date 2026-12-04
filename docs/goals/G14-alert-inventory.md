# G14 — 主路径 alert 盘点与白名单

> 上游：[G14-spec](./G14-craft-experience-spec.md) §6.2  
> 基线日期：2026-11-12 · 约 **86** 处 `alert(`（renderer）

## 主路径定义（目标 = 0）

冷启动、发送/停止、收件箱决定、Connect 首配 ≤3 步、Host 预览/接管主按钮。

## 白名单（可豁免，须登记）

| 类 | 说明 | Wave |
|----|------|------|
| OS/Electron 授权框 | 麦克风等系统权限失败提示（短期可留；优先改 InlineError） | 1 评估 |
| 破坏性 confirm | 删 bot / 清空等（本表只跟踪 `alert`；`confirm` 另册） | — |
| S41 无窗兜底 | 无主窗时同意 | 3 |

## 按文件盘点（清零归属）

| 文件 | 约计 | 主路径？ | 清零 Wave | 备注 |
|------|------|----------|-----------|------|
| `settings-pages.js` | 29 | **部分是**（模型/Connect 校验） | **1** 首配/模型；**3** 长尾 | J5 |
| `composer.js` | 12 | **是**（发送/语音/附件） | **1** | 主路径 |
| `realm.js` | 19 | 否（灵境） | 3 | S33 |
| `side-panels.js` | 9 | 部分 | 1–2 | 群/导出 |
| `workbench.js` | 5 | 否 | 2 | S22 |
| `chat-blocks.js` | 4 | 部分（同意表单） | 1 | S13 |
| `renderer.js` | 3 | 边缘（Chief/菜单） | 1 | |
| `places-bar.js` | 3 | 边缘 | 1 | S03 |
| `bot-browser.js` | 2 | 否 | 2 | S21 |

## 门禁用法

- Wave 1 完工：上表标 **1** 的主路径行 `alert(` → InlineError/同族；允许白名单残留。  
- Wave 3 完工：长尾 Tab + 灵境触达面清零或登记豁免。  
- 禁止用「全仓 rg 计数归零」假达标（白名单除外）。
