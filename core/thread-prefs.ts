/**
 * G12 I/J/K：线程模型覆盖、权限档、用量汇总。
 */
import type { ChatMessage, Session } from "./types";
import type { PermissionMode } from "./consent-center";

export type ModelOverride = { providerId: string; model: string };

/** 解析本线程要用的 provider/model；override 指向的引擎不可用则回落 bot，并标 fallback */
export function resolveThreadModel(opts: {
  bot: { providerId: string; model?: string };
  session?: Pick<Session, "modelOverride"> | null;
  getProvider: (id: string) => { id: string; model?: string; apiKey?: string; baseUrl?: string; kind?: string } | null | undefined;
}): {
  providerId: string;
  model?: string;
  label: string;
  /** 用的是 bot 默认 */
  usingBot: boolean;
  /** override 失效，应清掉并提示 */
  fallback: boolean;
} {
  const ov = opts.session?.modelOverride;
  if (ov?.providerId) {
    const p = opts.getProvider(ov.providerId);
    const usable = !!p && (p.kind === "cli" || !!(p.apiKey && p.baseUrl) || !!p.model || p.kind === "openai-compat");
    if (p && usable) {
      return {
        providerId: p.id,
        model: ov.model || p.model || opts.bot.model,
        label: ov.model || p.model || p.id,
        usingBot: false,
        fallback: false,
      };
    }
    return {
      providerId: opts.bot.providerId,
      model: opts.bot.model,
      label: "（bot 的模型）",
      usingBot: true,
      fallback: true,
    };
  }
  return {
    providerId: opts.bot.providerId,
    model: opts.bot.model,
    label: "（bot 的模型）",
    usingBot: true,
    fallback: false,
  };
}

export function resolveThreadPermission(
  sessionMode: PermissionMode | null | undefined,
  botMode: PermissionMode,
): PermissionMode {
  return sessionMode ?? botMode;
}

export type ThreadUsageSum = {
  input: number;
  output: number;
  cached: number;
  /** 至少一条消息带了 cached 字段（含 0）才算知道拆分；否则悬停标「未知」 */
  cacheKnown: boolean;
  calls: number;
};

/** 本线程已落盘用量之和（K2） */
export function sumThreadUsage(messages: ChatMessage[]): ThreadUsageSum {
  let input = 0, output = 0, cached = 0, calls = 0;
  let cacheKnown = false;
  for (const m of messages) {
    const u = m.meta?.usage;
    if (!u) {
      if (m.meta?.tokensUsed) {
        // 旧数据只有合计：算进 output 侧不合适，对半分也不准；记入 input 合计展示
        input += m.meta.tokensUsed;
      }
      continue;
    }
    input += u.input ?? 0;
    output += u.output ?? 0;
    calls += u.calls ?? 0;
    if (u.cached != null) {
      cacheKnown = true;
      cached += u.cached;
    }
  }
  return { input, output, cached, cacheKnown, calls };
}

export function formatThreadUsageTip(u: ThreadUsageSum): string {
  const fmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
  const cacheLine = u.cacheKnown ? `缓存输入 ${fmt(u.cached)}` : "缓存输入 未知";
  return `未缓存输入 ${fmt(Math.max(0, u.input - (u.cacheKnown ? u.cached : 0)))} · ${cacheLine} · 输出 ${fmt(u.output)}`;
}
