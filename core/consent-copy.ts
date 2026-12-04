/**
 * 无主窗系统框与对话决策卡共用的句子和按钮。
 * `$()` 是解析失败占位，不能写成永久命令规则。
 * renderer 经 IIFE 安装到 globalThis。
 */

export type ConsentChoice = "allow" | "allow-once" | "allow-command" | "deny";

export interface ConsentCopyReq {
  command?: string;
  onceOnly?: boolean;
  rememberPath?: string;
  suggestAllowRule?: string;
  cap?: string;
}

export function consentHeadline(req: ConsentCopyReq): string {
  const command = String(req.command || "").trim();
  const opaque = !command || command === "$()";
  if (req.cap === "term:open") return "想在工程目录打开终端";
  if (req.cap === "cli:agent" || req.rememberPath) return "想派 Coding CLI 改工程";
  if (!opaque) return `想执行 ${command}`;
  return "想执行一条命令";
}

export function consentDecisionChoices(req: ConsentCopyReq): { label: string; decision: ConsentChoice }[] {
  const raw = String(req.command || "");
  const command = raw.trim();
  const opaque = !command || command === "$()";
  const choices: { label: string; decision: ConsentChoice }[] = [
    { label: "允许一次", decision: "allow-once" },
  ];
  if (req.rememberPath) choices.push({ label: "总是允许此目录", decision: "allow-command" });
  else if (!req.onceOnly && raw && !opaque) choices.push({ label: `总是允许 ${command}`, decision: "allow-command" });
  else if (req.suggestAllowRule) choices.push({ label: "总是允许（写入规则）", decision: "allow-command" });
  if (!raw && !req.rememberPath && !req.onceOnly && req.cap !== "bash:other") {
    choices.push({ label: "以后不再问", decision: "allow" });
  }
  choices.push({ label: "拒绝", decision: "deny" });
  return choices;
}

export function installConsentCopy(g: Record<string, unknown> = globalThis as unknown as Record<string, unknown>): void {
  g.consentHeadline = consentHeadline;
  g.consentDecisionChoices = consentDecisionChoices;
}

installConsentCopy();
