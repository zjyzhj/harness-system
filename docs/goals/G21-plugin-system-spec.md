# G21 规格书：Cordis 式可逆插件微内核、双态安全沙箱、AI 自进化与四源插件市场

> 日期：2026-12-09 · 对标吸收：DeepSeek Harness (`dsh` / Cordis 可逆微内核 + Capability Seams + Creator Mode) × OpenClaw (`plugin-sdk` 全能力契约) × VS Code (`activationEvents` 懒激活 + Worker 隔离宿主) × Raycast（零挫败引导与交互规范）
>
> 目标：让 Harness Bot 从「固定功能集的多智能体客户端」跃迁为**可无限生长、可自我编程进化的智能体操作系统（Self-Evolving Agent OS）**。

---

## 1. 插件的四大核心作用与「强大飞轮」

1. **手脚延伸（Tools & Services）**：突破内置集成边界，把任意专有 API、数据库、脚本与硬件变成强类型原生 JSON Schema 工具，并通过 `provides / inject` 服务接缝（Capability Seams）供其他插件组合复用。
2. **神经回路塑形（Cognitive & Guardrail Hooks）**：切入 `beforeTurn / beforePrompt / beforeToolCall / afterToolCall / afterTurn`，实现大输出自动折叠压缩（Compaction）、间接提示词投毒拦截（Prompt Shield）、动态参数改写与企业合规审计。
3. **专属实时舞台（Interactive Stage & Hub Panels）**：向右侧 `LiveStage` 与能力中心注入双向 RPC 交互面板（宿主自动同步原生毛玻璃样式 `harness-ui.css` 与亮暗主题），工具执行与可视化界面实时联动，点击面板即可回传决策给智能体。
4. **自我进化飞轮（AI Creator Mode + 零代码二开 + 安全沙箱）**：
   - **零代码可视化拼装 → AI 一句话造插件/连续微调 → 市场插件一键 Fork 二开 → 内置多文件 IDE 与试跑台**；
   - 智能体遇到能力空白可调用 `plugin.search_market / scaffold / reload / test_tool` 现场造出新插件并热挂载；
   - **按需懒激活（0 冷启动拖慢）+ Worker 线程 128MB 内存/1.5s Hook 超时硬熔断 + Keychain 密钥防火墙 + Air-Gap / Dry-Run / DLP 联动**，让用户敢装敢跑任何社区插件。

---

## 2. 核心模块与契约清单

- `core/plugin-types.ts`：`PluginManifest`（`apiVersion: 1`）、`PluginPermission`、`PluginActivationEvent`、`HarnessPluginContext`、静态安全扫描与市场条目契约。
- `core/plugin-sandbox.ts` + `core/plugin-worker-entry.ts`：`PluginFirewall`（权限、密钥前缀、SSRF/Air-Gap 网络校验）、AST/特征静态安全扫描、Worker 线程隔离代理与超时崩溃熔断器。
- `core/plugin-kernel.ts`：`EffectScope`（LIFO 可逆副作用卸载）、`provides / inject` DFS 防环拓扑启动、懒激活代理、命名空间冲突自动消解、`fs.watch` 热重载、`healthcheck()` 诊断与状态迁移双快照回滚。
- `core/builtin-plugins.ts`：8 款真·全栈官方市场插件（`context-guard`、`http-workbench`、`prompt-shield`、`sqlite-studio`、`git-radar`、`webhook-inspector`、`focus-sprint`、`diagram-architect`）及零代码拼装编译器（No-Code Builder Compiler）与脚手架模板。
- `core/plugin-marketplace.ts`：四源联邦插件市场（官方内置精选 + 远程/企业私有 JSON Registry + `github:owner/repo` / `npm:pkg` 直装 + `link:` / `.hplugin.tgz` 离线包导入导出，含 SHA-256 与 Ed25519 签名验证、升级权限 Diff 门控）。
- `app/host/plugins-ipc.ts` + `app/renderer-v2/src/components/PluginMarketplaceHub.tsx` + `app/renderer-v2/src/components/stage/PluginStageTab.tsx`：全息市场与四阶创作者工作台、LiveStage 沙箱插件面板宿主、`⌘K` 命令与单 Bot 插件开关全链路融合。
