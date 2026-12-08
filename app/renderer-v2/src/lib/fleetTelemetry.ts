/**
 * Harness OS v5 M3 — 活体多屏遥测、工程 Worktree/Diff 透视与同文件冲突检测引擎（纯函数，零外部依赖）
 */

export interface FleetCheckpointInput {
  id: string;
  path: string;
  botId?: string;
  added: number;
  removed: number;
  undone?: boolean;
}

export interface FleetIssueInput {
  id: string;
  title: string;
  status: string;
  assigneeBotId?: string;
  worktreeBranch?: string;
  worktreePath?: string;
}

export interface BotEngineeringOverlay {
  botId: string;
  branch?: string;
  activeIssueTitle?: string;
  added: number;
  removed: number;
  fileCount: number;
  conflictFiles: string[];
}

export interface FleetScreenCardData {
  botId: string;
  kind: "browser" | "terminal" | "stream" | "idle";
  title: string;
  subtitle: string;
  screenshotUrl?: string;
  terminalLines?: string[];
  takeover?: boolean;
  takeoverReason?: string;
  live: boolean;
}

/** 汇总每个 Bot 的 Worktree 分支、净 Diff 统计，并侦测多 Bot 修改同一文件的冲突风险 */
export function computeEngineeringOverlays(
  botIds: string[],
  issues: FleetIssueInput[],
  checkpoints: FleetCheckpointInput[],
): Record<string, BotEngineeringOverlay> {
  const fileEditors = new Map<string, Set<string>>();
  const botFiles = new Map<string, Set<string>>();
  const botDiff = new Map<string, { added: number; removed: number }>();

  for (const cp of checkpoints) {
    if (cp.undone || !cp.botId || !cp.path) continue;
    const editors = fileEditors.get(cp.path) || new Set<string>();
    editors.add(cp.botId);
    fileEditors.set(cp.path, editors);

    const files = botFiles.get(cp.botId) || new Set<string>();
    files.add(cp.path);
    botFiles.set(cp.botId, files);

    const cur = botDiff.get(cp.botId) || { added: 0, removed: 0 };
    cur.added += Math.max(0, Number(cp.added) || 0);
    cur.removed += Math.max(0, Number(cp.removed) || 0);
    botDiff.set(cp.botId, cur);
  }

  const out: Record<string, BotEngineeringOverlay> = {};
  for (const id of botIds) {
    const activeIssue =
      issues.find((i) => i.assigneeBotId === id && (i.status === "in_progress" || i.status === "in_review")) ||
      issues.find((i) => i.assigneeBotId === id && i.worktreeBranch);
    const files = botFiles.get(id) || new Set<string>();
    const conflictFiles: string[] = [];
    for (const f of files) {
      if ((fileEditors.get(f)?.size || 0) > 1) {
        conflictFiles.push(f);
      }
    }
    const diff = botDiff.get(id) || { added: 0, removed: 0 };
    out[id] = {
      botId: id,
      branch: activeIssue?.worktreeBranch,
      activeIssueTitle: activeIssue?.title,
      added: diff.added,
      removed: diff.removed,
      fileCount: files.size,
      conflictFiles,
    };
  }
  return out;
}

/** 将浏览器截屏、终端 PTY 文本、流式输出归一化为统一的活体屏幕卡片数据 */
export function buildFleetScreenData(params: {
  botId: string;
  browser?: { open?: boolean; url?: string; title?: string; takeover?: boolean; takeoverReason?: string; screenshotUrl?: string };
  terminal?: { active?: boolean; cwd?: string; program?: string; text?: string };
  streamPreview?: string;
  running?: boolean;
  currentTask?: string;
}): FleetScreenCardData {
  if (params.browser?.open || params.browser?.screenshotUrl) {
    return {
      botId: params.botId,
      kind: "browser",
      title: params.browser.title || "活体浏览器",
      subtitle: params.browser.url || "about:blank",
      screenshotUrl: params.browser.screenshotUrl,
      takeover: !!params.browser.takeover,
      takeoverReason: params.browser.takeoverReason,
      live: true,
    };
  }
  if (params.terminal?.active || (params.terminal?.text && params.terminal.text.trim())) {
    const lines = (params.terminal?.text || "")
      .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "")
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0)
      .slice(-8);
    return {
      botId: params.botId,
      kind: "terminal",
      title: params.terminal?.program || "Coding CLI 终端",
      subtitle: params.terminal?.cwd || "本地工作区",
      terminalLines: lines.length ? lines : ["$ 等待命令输出…"],
      live: true,
    };
  }
  if (params.running || params.streamPreview) {
    const lines = (params.streamPreview || params.currentTask || "正在执行多轮推理与工具调用…")
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(-6);
    return {
      botId: params.botId,
      kind: "stream",
      title: "实时推理流",
      subtitle: params.currentTask || "执行中",
      terminalLines: lines,
      live: true,
    };
  }
  return {
    botId: params.botId,
    kind: "idle",
    title: "待命画面",
    subtitle: "无活跃浏览器或终端进程",
    live: false,
  };
}
