/**
 * 5 段 Cron 表达式人类可读中文翻译 + 下次执行倒计时（零依赖，供定时任务与定时流水线复用）
 */

const DOW_LABELS: Record<number, string> = {
  0: "周日",
  1: "周一",
  2: "周二",
  3: "周三",
  4: "周四",
  5: "周五",
  6: "周六",
  7: "周日",
};

function parseField(expr: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  for (const rawPart of expr.split(",")) {
    const part = rawPart.trim();
    if (!part) return null;
    const [rangePart, stepPart] = part.split("/");
    const step = stepPart ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) return null;
    if (rangePart === "*") {
      for (let v = min; v <= max; v += step) out.add(v);
      continue;
    }
    const [aStr, bStr] = rangePart.split("-");
    const a = Number(aStr);
    const b = bStr !== undefined ? Number(bStr) : a;
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < min || b > max || a > b) return null;
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out.size > 0 ? out : null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatCountdown(ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 60) return `${mins} 分钟后`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins > 0 ? `${hours} 小时 ${remMins} 分钟后` : `${hours} 小时后`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days} 天 ${remHours} 小时后` : `${days} 天后`;
}

export function describeCronHuman(cron: string, now = Date.now()): {
  valid: boolean;
  summary: string;
  nextRunAt?: number;
  nextRunText?: string;
} {
  const parts = String(cron || "").trim().split(/\s+/);
  if (parts.length !== 5) {
    return { valid: false, summary: "需填写 5 段 Cron（分 时 日 月 周）" };
  }
  const [mStr, hStr, domStr, monStr, dowStr] = parts as [string, string, string, string, string];
  const mins = parseField(mStr, 0, 59);
  const hours = parseField(hStr, 0, 23);
  const doms = parseField(domStr, 1, 31);
  const mons = parseField(monStr, 1, 12);
  const rawDows = parseField(dowStr, 0, 7);
  if (!mins || !hours || !doms || !mons || !rawDows) {
    return { valid: false, summary: "Cron 表达式格式有误" };
  }
  const dows = new Set<number>([...rawDows].map((d) => (d === 7 ? 0 : d)));

  // 生成中文自然语言描述
  let summary = "";
  const timeStr =
    hours.size === 1 && mins.size === 1
      ? `${pad2([...hours][0]!)}:${pad2([...mins][0]!)}`
      : null;

  if (mStr.startsWith("*/") && hStr === "*" && domStr === "*" && monStr === "*" && dowStr === "*") {
    summary = `每 ${mStr.slice(2)} 分钟`;
  } else if (mStr === "0" && hStr === "*" && domStr === "*" && monStr === "*" && dowStr === "*") {
    summary = "每小时整点";
  } else if (mStr === "0" && hStr.startsWith("*/") && domStr === "*" && monStr === "*" && dowStr === "*") {
    summary = `每 ${hStr.slice(2)} 小时整点`;
  } else if (timeStr && domStr === "*" && monStr === "*") {
    if (dowStr === "*") summary = `每天 ${timeStr}`;
    else if (dowStr === "1-5") summary = `每个工作日 ${timeStr}`;
    else if (dowStr === "0,6" || dowStr === "6,0" || dowStr === "6-7") summary = `每个周末 ${timeStr}`;
    else {
      const names = [...dows].sort((a, b) => a - b).map((d) => DOW_LABELS[d] || `周${d}`);
      summary = `每${names.join("、")} ${timeStr}`;
    }
  } else if (timeStr && domStr !== "*" && monStr === "*" && dowStr === "*") {
    summary = `每月 ${domStr} 日 ${timeStr}`;
  } else {
    summary = `按周期 ${parts.join(" ")}`;
  }

  // 计算下一次触发时间（向前搜索最多 35 天）
  const d = new Date(now);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  const limit = now + 35 * 24 * 3600_000;
  let nextRunAt: number | undefined;
  while (d.getTime() <= limit) {
    if (
      mons.has(d.getMonth() + 1) &&
      doms.has(d.getDate()) &&
      dows.has(d.getDay()) &&
      hours.has(d.getHours()) &&
      mins.has(d.getMinutes())
    ) {
      nextRunAt = d.getTime();
      break;
    }
    d.setMinutes(d.getMinutes() + 1);
  }

  const nextRunText = nextRunAt
    ? `${new Date(nextRunAt).toLocaleString("zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })}（${formatCountdown(nextRunAt - now)}）`
    : undefined;

  return { valid: true, summary, nextRunAt, nextRunText };
}
