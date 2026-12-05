/**
 * Wave 3：出站与导出 Secret DLP 脱敏网关（防 Prompt Injection 泄密）
 * - 同时拦截已注册的真实密钥值（精确匹配）与常见高危凭证正则（API Key / GitHub PAT / AWS / PEM 私钥）
 */

const SECRET_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: "PEM_PRIVATE_KEY", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g },
  { name: "OPENAI_OR_ANTHROPIC_KEY", re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g },
  { name: "GITHUB_TOKEN", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{24,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b/g },
  { name: "AWS_ACCESS_KEY", re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: "SLACK_TOKEN", re: /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/g },
  { name: "TELEGRAM_BOT_TOKEN", re: /\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/g },
];

export interface DlpScrubResult {
  text: string;
  redactedCount: number;
  findings: string[];
}

export class DlpGuard {
  private secretValues = new Map<string, string>(); // value -> label

  registerSecret(label: string, value: string): void {
    const clean = (value ?? "").trim();
    if (clean.length < 8) return;
    this.secretValues.set(clean, label || "SECRET");
  }

  clearSecrets(): void {
    this.secretValues.clear();
  }

  scrub(input: string): DlpScrubResult {
    if (!input) return { text: "", redactedCount: 0, findings: [] };
    let text = input;
    let redactedCount = 0;
    const findings: string[] = [];

    // 1) 精确命中钥匙串里注册过的真实密钥值
    for (const [val, label] of this.secretValues.entries()) {
      if (text.includes(val)) {
        const occurrences = text.split(val).length - 1;
        text = text.split(val).join(`[REDACTED:${label}]`);
        redactedCount += occurrences;
        findings.push(`vault:${label}`);
      }
    }

    // 2) 模式命中常见云商/私钥凭证
    for (const { name, re } of SECRET_PATTERNS) {
      re.lastIndex = 0;
      let hit = false;
      text = text.replace(re, () => {
        redactedCount++;
        hit = true;
        return `[REDACTED:${name}]`;
      });
      if (hit) findings.push(`pattern:${name}`);
    }

    return { text, redactedCount, findings: Array.from(new Set(findings)) };
  }

  scrubObject<T>(value: T): { value: T; redactedCount: number; findings: string[] } {
    const findings = new Set<string>();
    let count = 0;
    const walk = (v: unknown): unknown => {
      if (typeof v === "string") {
        const r = this.scrub(v);
        count += r.redactedCount;
        r.findings.forEach((f) => findings.add(f));
        return r.text;
      }
      if (Array.isArray(v)) return v.map(walk);
      if (v && typeof v === "object") {
        const out: Record<string, unknown> = {};
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
          out[k] = walk(val);
        }
        return out;
      }
      return v;
    };
    return { value: walk(value) as T, redactedCount: count, findings: Array.from(findings) };
  }
}
