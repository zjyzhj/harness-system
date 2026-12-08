/**
 * Harness OS v5 M4 — 爆炸半径可解释信任分析引擎（纯函数，零外部依赖）
 * 把冰冷的权限/命令行审批翻译成普通人 1 秒看懂的风险等级、受影响文件/域名与可逆性承诺。
 */

export type BlastRiskLevel = "low" | "medium" | "high" | "critical";

export interface BlastRadiusReport {
  risk: BlastRiskLevel;
  riskLabel: string;
  plainSummary: string;
  affectedPaths: string[];
  externalDomains: string[];
  reversibleBySnapshot: boolean;
  reversibilityNote: string;
}

export function analyzeBlastRadius(cap: string, description: string, reasons?: string[]): BlastRadiusReport {
  const raw = `${cap} ${description} ${(reasons || []).join(" ")}`;
  const lower = raw.toLowerCase();

  // 提取文件路径与外部域名
  const pathMatches = raw.match(/(?:\/[\w.@+-]+(?:\/[\w.@+-]+)+|~\/[\w.@+-/]+)/g) || [];
  const affectedPaths = [...new Set(pathMatches)].slice(0, 4);

  const urlMatches = raw.match(/https?:\/\/([a-zA-Z0-9.-]+)/g) || [];
  const externalDomains = [
    ...new Set(
      urlMatches.map((u) => {
        try {
          return new URL(u).hostname;
        } catch {
          return u;
        }
      }),
    ),
  ].slice(0, 4);

  let risk: BlastRiskLevel = "medium";
  let reversibleBySnapshot = true;

  if (/\b(rm\s+-rf|mkfs|dd\s+if=|sudo|chmod\s+-r\s+777|git\s+push\s+--force|drop\s+table|shutdown|reboot)\b/i.test(lower)) {
    risk = "critical";
    reversibleBySnapshot = false;
  } else if (/\b(delete|remove|kill|uninstall|curl\s+.*\|\s*sh|publish|deploy|send|email|transfer|payment)\b/i.test(lower) || cap.includes("delete") || cap.includes("secret")) {
    risk = "high";
    reversibleBySnapshot = !/(push|publish|send|email|payment|transfer|rm\s+-rf)/i.test(lower);
  } else if (/\b(read|list|search|status|screenshot|observe|inspect|git\s+status|git\s+diff)\b/i.test(lower)) {
    risk = "low";
    reversibleBySnapshot = true;
  }

  const riskLabel =
    risk === "critical"
      ? "极高风险 · 不可逆操作"
      : risk === "high"
        ? "高风险 · 请仔细核对"
        : risk === "medium"
          ? "中风险 · 受控改动"
          : "低风险 · 只读或轻量动作";

  let plainSummary = "智能体请求执行受保护的本机操作。";
  if (cap.includes("bash") || cap.includes("shell") || cap.includes("cli")) {
    plainSummary = "智能体请求在终端运行本地命令，可能读取或修改工作区文件。";
  } else if (cap.includes("fs") || cap.includes("file") || cap.includes("write")) {
    plainSummary = "智能体请求写入或修改本地文件，改动会自动记录快照。";
  } else if (cap.includes("browser") || externalDomains.length > 0) {
    plainSummary = `智能体请求访问外部网页或接口${externalDomains.length ? `（${externalDomains.join("、")}）` : ""}。`;
  } else if (cap.includes("screen") || cap.includes("sys") || cap.includes("apple")) {
    plainSummary = "智能体请求查看屏幕或操控桌面应用窗口。";
  }

  const reversibilityNote = reversibleBySnapshot
    ? "受本地 Diff 快照与 APFS 保护，改动后可一键无损回滚"
    : "涉及外部投递或破坏性命令，执行后无法单靠本地快照撤销";

  return {
    risk,
    riskLabel,
    plainSummary,
    affectedPaths,
    externalDomains,
    reversibleBySnapshot,
    reversibilityNote,
  };
}
