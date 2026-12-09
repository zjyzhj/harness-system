import { useCallback, useEffect, useState } from "react";
import { getBridge } from "./bridge";

export interface ProviderModelBrief {
  id: string;
  name?: string;
  model?: string;
  isDefault?: boolean;
}

let cachedProviders: ProviderModelBrief[] | null = null;
let inflightProviders: Promise<ProviderModelBrief[]> | null = null;

function loadProvidersOnce(): Promise<ProviderModelBrief[]> {
  if (cachedProviders) return Promise.resolve(cachedProviders);
  if (inflightProviders) return inflightProviders;
  const api = getBridge();
  if (!api?.providers?.list) return Promise.resolve([]);
  inflightProviders = api.providers
    .list()
    .then((list: any) => {
      const parsed: ProviderModelBrief[] = Array.isArray(list)
        ? list.map((p: any) => ({
            id: String(p?.id || ""),
            name: p?.name ? String(p.name) : undefined,
            model: p?.model ? String(p.model) : undefined,
            isDefault: Boolean(p?.isDefault),
          }))
        : [];
      cachedProviders = parsed;
      return parsed;
    })
    .catch(() => [])
    .finally(() => {
      inflightProviders = null;
    });
  return inflightProviders;
}

/**
 * 解析每个智能体的实际生效模型名（优先 bot.model → 绑定 Provider 的模型/名 → 全局默认 Provider），
 * 避免全界面清一色显示毫无信息量的「默认路由模型」。
 */
export function useProviderModels() {
  const [providers, setProviders] = useState<ProviderModelBrief[]>(() => cachedProviders ?? []);

  useEffect(() => {
    let alive = true;
    void loadProvidersOnce().then((list) => {
      if (alive && list.length > 0) setProviders(list);
    });
    return () => {
      alive = false;
    };
  }, []);

  const resolveBotModel = useCallback(
    (
      bot: { model?: string; providerId?: string; agentCli?: string },
      opts?: { compact?: boolean },
    ): string => {
      if (bot.model?.trim()) return bot.model.trim();
      const matched = bot.providerId
        ? providers.find((p) => p.id === bot.providerId)
        : providers.find((p) => p.isDefault) ?? providers[0];
      if (matched) {
        if (opts?.compact) {
          return matched.model?.trim() || matched.name?.trim() || matched.id;
        }
        const parts = [matched.name?.trim(), matched.model?.trim()].filter(Boolean);
        if (parts.length > 0) return parts.join(" · ");
      }
      if (bot.agentCli?.trim()) return `${bot.agentCli.trim()} CLI`;
      if (bot.providerId?.trim()) return bot.providerId.trim();
      return "全局默认模型";
    },
    [providers],
  );

  return { providers, resolveBotModel };
}

/** 轻量时间格式化（如：刚刚 / 3m 前 / 2h 前），供全息微屏与监控墙复用 */
export function formatRelativeActive(ts?: number): string {
  if (!ts || ts <= 0) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return "刚刚活跃";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m 前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h 前`;
  const days = Math.floor(hours / 24);
  return `${days}d 前`;
}

/** 向底部 TeamOmnibar 派发快捷 @ 点名事件 */
export function triggerOmnibarMention(token: string) {
  const clean = token.trim();
  if (!clean) return;
  window.dispatchEvent(
    new CustomEvent("harness:omnibar-mention", {
      detail: { token: clean.startsWith("@") ? clean : `@${clean}` },
    }),
  );
}
