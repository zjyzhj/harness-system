# G16-SPEC — 本机电脑工具箱深化（对齐 Grok）

> Goal：G16 · 状态：✅ 已实现 · 日期：2026-11-21  
> 上游：[G15](./G15-chat-first-bot-spec.md) · 参考：[Computer and apps](https://docs.x.ai/grok-bot/computer-and-apps) · [Security · Local execution](https://docs.x.ai/grok-bot/security)

## 1. 问题陈述

G15 拆掉运维面板并把 `fs.write` 放开后，Bot 仍缺「改仓前定位」工具（glob/search），缺 mkdir/delete；且 Auto 权限档对写仓免问，偏松于 Grok 本机执行默认「每次问」。

## 2. 需求

| # | 需求 | 验收 |
|---|------|------|
| A1 | `fs.glob` / `fs.search` 只读定位 | 测例 |
| A2 | `fs.mkdir` / `fs.delete`（目录需 recursive） | 测例 + 写根同意 |
| B1 | `requestFsWrite`：仅 Always 或目录信任免问；Auto 仍问第一次 | 测例 |
| B2 | prompt / codingAgents 文案：原生电脑工具优先，CLI 可选外包 | 文案 |

## 3. 边界

- 仍不做云电脑 / Never 档 UI（Never ≈ 用户不给同意即可）
- 不做独立 Auto Review 评审模型（继续 Consent + Custom Rules）
