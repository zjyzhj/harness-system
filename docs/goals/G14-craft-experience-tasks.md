# G14-TASKS — 全软件质感与使用体验

> 上游：[G14-spec](./G14-craft-experience-spec.md) · alert 盘点：[G14-alert-inventory](./G14-alert-inventory.md)  
> 交付单元 = **Wave**；每任务绑 **Sxx + Jx**。

| ID | Wave | 任务 | Sxx / Jx | 状态 |
|----|------|------|----------|------|
| T0.1 | 0 | `core/status-dict` + IIFE 安装 `statusLabelOf` | 横切 | ✅ |
| T0.2 | 0 | `--st-*` token；侧栏/顶栏/预览色映射 | 横切 | ✅ |
| T0.3 | 0 | 主窗 `prefers-reduced-motion` 装饰动画关闭 | 横切 | ✅ |
| T0.4 | 0 | alert 盘点 + 白名单文档 | §6.2 | ✅ |
| T0.5 | 0 | ROADMAP 登记；本 tasks | — | ✅ |
| T1.1 | 1 | 空态步骤 + setup-banner 同族 | S08–S09 · J1 | ✅ |
| T1.2 | 1 | 收件箱侧栏抽屉；处理时 bot 列表可见 | S04 · J2 | ✅ |
| T1.3 | 1 | 侧栏图标轨翻译（角标/收件箱/线程展开） | S02 | ✅ |
| T1.4 | 1 | BusyLabel → 侧栏/顶栏/composer；去分叉 fallback | S01,S11,S12 · J3骨架 | ✅ |
| T1.5 | 1 | BusyBar 仅 running/waiting | S12 | ✅ |
| T1.6 | 1 | more-menu 分组；Connect 首配 ≤3 | S06,S26–S27 · J5 | ✅ |
| T1.7 | 1 | 主路径 alert → InlineError | S32 | ✅ |
| T1.8 | 1 | 图片灯箱纸感 | S15 | ✅ |
| T1.9 | 1 | 同意卡/反应热区 | S13–S14 | ✅ |
| T2.1 | 2 | 地图转场剧本 + handoff | S16–S17 · J3 | ✅ |
| T2.2 | 2 | Host 主态 + Trust 预览≠接管 | S19 · J4 | ✅ |
| T2.3 | 2 | 检查器/终端/浏览器/工作台 Empty/Error | S18,S20–S22 | ✅ |
| T2.4 | 2 | 群 relay 并入 BusyLabel | S23–S25 | ✅ |
| T3.1 | 3 | 宠物强度 B（态色/去紫/菜单壳） | S34–S35 · J7 | ✅ |
| T3.2 | 3 | 配对内嵌 QR + 手机页触控对称 | S36–S37 · J6 | ✅ |
| T3.3 | 3 | Tray「打开等你」+ 通知标题模板 | S38–S40 · J8 | ✅ |
| T3.4 | 3 | 灵境进高级菜单；Connect 长尾高级 | S28–S31,S33 | ✅ |
| T3.5 | 3 | 宠物 reduce-motion | S34 | ✅ |
| T4.1 | 4 | 触控/键盘/热区（同意/反应/配对） | 全主窗+配对 | ✅ |
| T4.2 | 4 | 文案通扫 + `smoke-g14-journeys` | 全 J | ✅ |

## 验收命令

```bash
bun test tests/status-dict.test.ts
bun run scripts/build-shell.ts
bun run scripts/smoke-g14-journeys.ts
```
