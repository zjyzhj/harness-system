# G18 规格书：系统化视觉语言、数据可视化与交互设计规范

> 日期：2026-12-05 · 覆盖范围：`app/renderer-v2/` 全工作区
> 目标：告别零散样式与静态数字列表，建立一套统一的 **Design System（排版 / 表面层级 / 动效 / 交互反馈 / 可视化组件）**，达到 macOS 原生专业工具（Linear × Raycast × Arc）的精致度与可读性。

---

## 1. 表面层级与色彩语义（4-Level Elevation）

| 层级 | CSS Token | 用途 | 视觉边界 |
|---|---|---|---|
| **Level 0** | `--bg-canvas` | 底层画布 / 对话区背景 / 代码块内嵌底 | 最深（暗色 `#0A0B0E`）或暖纸底（亮色 `#F6F5F1`） |
| **Level 1** | `--bg-rail` / `--bg-glass` | 主导航轨、顶栏毛玻璃 | `backdrop-filter: blur(18px)` + 1px 细描边 |
| **Level 2** | `--bg-surface` | 侧栏、消息卡、看板卡、设置卡 | 清晰边界 `--border-subtle` + 克制投影 `--shadow-card` |
| **Level 3** | `--bg-popover` | 命令面板、快捷键浮层、全局 Toast | 高对比描边 `--border-strong` + 悬浮阴影 `--shadow-float` |

### 语义色（不靠单一颜色传意，始终配图标 + 文案）
- **Primary / Active**：`--accent`（蓝 / 苍松绿 / 午夜靛，随主题预设切换）
- **Live / Done / Diff+**：Emerald（`#10B981`）
- **Attention / Human-in-the-Loop / Review / Steer**：Amber（`#F59E0B`）
- **Destructive / Blocked / Diff- / Error**：Rose（`#F43F5E`）

---

## 2. 排版与阅读系统（CJK + SF Pro + Tabular Mono）

- **正文字阶**：对话正文固定 `14px / 1.72` 行高，最大阅读行宽 `68ch`（避免超宽屏眼球疲劳）；
- **次级标签与控件**：统一 `12.5px–13px`，淘汰正文中过小的 `10px` 难以辨认字号（仅数字角标/快捷键徽章允许 `10.5px` 等宽）；
- **数字与路径**：全部使用 `font-variant-numeric: tabular-nums` + `SF Mono`，确保 Diff 行数、Token 占比、任务编号（`ISS-12`）垂直对齐无抖动；
- **标题层次**：清晰 `h1 (15px semibold)` → `h2 (13px semibold tracking-tight)` → `section-kicker (11px uppercase tracking-wider muted)`。

---

## 3. 数据可视化组件体系（纯轻量化 SVG，零重图表库）

1. **任务分布比例条（`BoardDistributionBar`）**：堆叠分段条展示 待办 / 执行中 / 待审阅 / 已完成 / 阻塞 的实时占比，配图例与百分比。
2. **活跃度脉冲折线图（`ActivitySparkline`）**：Mission Control 指标卡内嵌平滑 SVG 面积折线，直观呈现近期活跃趋势。
3. **上下文窗口分段计量条（`ContextMeterBar`）**：直观展示当前对话 Token 占用比例（安全绿 → 预警琥珀 → 满载红）及一键 `/compact` 入口。
4. **任务依赖拓扑图（`DependencyDagView`）**：看板一键切换「看板列 / 依赖拓扑图（DAG）」，基于拓扑层级算法（`computeDagLayout`）自动分层排布任务节点并绘制贝塞尔依赖箭头，阻塞边高亮琥珀、已解锁边呈翡翠绿，点击节点直开详情抽屉。

---

## 4. 系统化交互规范

1. **真实拖放（Drag & Drop）**：任务看板支持将卡片直接拖放到目标列（拖入「执行中」自动检查前置依赖并派工；前置未完成则弹出清晰 Toast 说明阻塞原因；拖入「已完成」自动触发下游唤醒）。
2. **可拖动分栏宽度（Resizable Live Stage）**：对话与右侧 Live Stage 间提供 `6px` 感应拖拽手柄，支持 `360px–780px` 自由调节并持久化至 `localStorage`。
3. **全局统一 Toast 反馈（`ToastHost`）**：替代各页面分散的提示条，右下角平滑浮现、自动消退且支持一键操作按钮。
4. **消息级快捷操作与代码块复制**：每条消息悬浮出现精致操作条（复制文本 / 从此处分叉新线程 `Fork`）；Markdown 代码块右上角提供一键复制。
5. **快捷键速查浮层（`⌘/`）与骨架屏加载态**：统一键盘心智模型，切换会话使用流畅骨架屏消除闪白。
6. **无障碍与动效克制**：所有交互元素具备 `:focus-visible` 焦点环与 `cursor-pointer`；动效控制在 `150–220ms`，完整支持 `prefers-reduced-motion`。
