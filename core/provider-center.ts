import { randomUUID } from "node:crypto";
import { contentText, type Provider } from "./types";
import type { Store } from "./store";
import { completeOpenAICompat, testOpenAICompat, type CompletionRequest, type CompletionResult } from "./adapters/openai-compat";
import { completeCli, detectCli, type CliName } from "./adapters/cli";

/**
 * 统一 Provider 中心：管理 openai-compat 与 cli 两类 provider，
 * 提供 complete() 统一入口（cli 失败自动降级到同 provider 的 api 配置）。
 */
export class ProviderCenter {
  private outboundScrubber?: (text: string) => string;
  private allowCrossProviderFallbackFn?: () => boolean;
  constructor(private store: Store) {}

  /** 注入出站 DLP 脱敏函数（对所有发往非本机云端模型的系统/用户/历史文本自动清洗） */
  setOutboundScrubber(fn: (text: string) => string) {
    this.outboundScrubber = fn;
  }

  /** 控制主供应商连续失败后是否允许自动降级到其他已就绪备用供应商 */
  setCrossProviderFallbackPolicy(fn: () => boolean) {
    this.allowCrossProviderFallbackFn = fn;
  }

  private isBackupCandidateUsable(p: Provider): boolean {
    if (p.kind === "cli") return Boolean(p.cliName || p.baseUrl);
    if (this.isLocalEndpoint(p)) return Boolean(p.baseUrl);
    return Boolean(p.baseUrl && p.apiKey && p.apiKey.trim());
  }

  private pickBackupProviders(primaryId: string): Provider[] {
    if (this.allowCrossProviderFallbackFn && !this.allowCrossProviderFallbackFn()) return [];
    const primaryKind = this.get(primaryId)?.kind;
    const all = this.store.listProviders().filter((p) => p.id !== primaryId && this.isBackupCandidateUsable(p));
    // 优先同计费通道（CLI 故障优先切其他已登录 CLI，API 故障优先切其他 API）→ 默认供应商
    return all.sort((a, b) => {
      if (primaryKind && a.kind !== b.kind) return a.kind === primaryKind ? -1 : 1;
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return 0;
    });
  }

  private shouldFailoverError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err);
    return /返回为空|只写了开头就去调工具|429|500|502|503|504|529|quota|usage limit|Spend Limit|额度|rate.?limit|overloaded|timeout|timed out|ETIMEDOUT|ECONNRESET|连接中断|未安装|未登录/i.test(
      msg,
    );
  }

  private isLocalEndpoint(p: Provider): boolean {
    if (p.kind === "cli" && !p.baseUrl) return true;
    const url = (p.baseUrl || "").toLowerCase();
    return /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:\/|$)/.test(url);
  }

  private scrubContent<T extends string | import("./types").ContentBlock[] | undefined>(content: T): T {
    if (!this.outboundScrubber || content === undefined) return content;
    if (typeof content === "string") return this.outboundScrubber(content) as T;
    if (Array.isArray(content)) {
      return content.map((b) =>
        b.type === "text" && typeof b.text === "string"
          ? { ...b, text: this.outboundScrubber!(b.text) }
          : b,
      ) as T;
    }
    return content;
  }

  private scrubRequest<T extends CompletionRequest>(p: Provider, req: T): T {
    if (!this.outboundScrubber || this.isLocalEndpoint(p)) return req;
    return {
      ...req,
      system: typeof req.system === "string" ? this.outboundScrubber(req.system) : req.system,
      user: this.scrubContent(req.user),
      history: Array.isArray(req.history)
        ? req.history.map((m) => ({ ...m, content: this.scrubContent(m.content) }))
        : req.history,
    };
  }

  addProvider(input: {
    kind: "openai-compat" | "cli";
    name: string;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    cliName?: CliName;
    wireApi?: "chat" | "responses";
    toolMode?: "native" | "text";
    isDefault?: boolean;
  }): Provider {
    const p: Provider = {
      id: input.kind === "cli" ? `cli-${input.cliName ?? "x"}` : randomUUID(),
      kind: input.kind,
      name: input.name,
      baseUrl: input.baseUrl,
      apiKey: input.apiKey,
      model: input.model,
      cliName: input.cliName,
      wireApi: input.wireApi,
      ...(input.toolMode ? { toolMode: input.toolMode } : {}),
      isDefault: input.isDefault ?? false,
      createdAt: Date.now(),
    };
    this.store.saveProvider(p);
    return p;
  }

  list(): Provider[] {
    return this.store.listProviders();
  }

  get(id: string): Provider | null {
    return this.store.getProvider(id);
  }

  getDefault(): Provider | null {
    return this.store.getDefaultProvider();
  }

  delete(id: string) {
    this.store.deleteProvider(id);
  }

  /** 改已有 provider；apiKey 传空表示不改 */
  update(id: string, patch: Partial<Omit<Provider, "id" | "createdAt">>): Provider {
    const p = this.store.getProvider(id);
    if (!p) throw new Error("provider 不存在");
    const next: Provider = { ...p, ...patch, id, createdAt: p.createdAt };
    if (!patch.apiKey) next.apiKey = p.apiKey;
    this.store.saveProvider(next);
    return next;
  }

  async test(id: string): Promise<{ ok: boolean; detail?: string }> {
    const p = this.store.getProvider(id);
    if (!p) return { ok: false, detail: "provider 不存在" };
    return this.testConfig(p);
  }

  /** 测一份还没保存的配置（不落盘） */
  async testConfig(input: Partial<Provider> & Pick<Provider, "kind">): Promise<{ ok: boolean; detail?: string }> {
    const p: Provider = { id: "__test__", name: "test", isDefault: false, createdAt: 0, ...input };
    if (p.kind === "openai-compat") return testOpenAICompat(p);
    // CLI provider：若配了 base url + key，真测 API 连通性（模拟 codex 会用的端点）
    if (p.baseUrl && p.apiKey) {
      return testOpenAICompat(p);
    }
    const { testSingleCodingAgent } = await import("./coding-agents");
    const r = await testSingleCodingAgent(p.cliName ?? "claude");
    return { ok: r.ok, detail: r.detail };
  }

  private async runSingleStreamComplete(
    p: Provider,
    req: CompletionRequest & { _onChunk: (b: import("./types").ContentBlock) => void },
  ): Promise<CompletionResult> {
    const safeReq = this.scrubRequest(p, req);
    if (p.kind === "cli") {
      try {
        const r = await completeCli(
          p,
          contentText(safeReq.user ?? ""),
          safeReq.system,
          safeReq.history,
          (t) => safeReq._onChunk({ type: "text", text: t }),
          safeReq.signal,
          (t) => safeReq._onChunk({ type: "thinking", text: t }),
          {
            resumeId: safeReq.cliResumeId,
            onSessionId: safeReq._onCliSessionId,
          },
        );
        return { text: r, content: [{ type: "text", text: r }] };
      } catch (e) {
        if (p.baseUrl && p.apiKey && !safeReq.signal?.aborted) {
          return completeOpenAICompat({ ...p, kind: "openai-compat" }, { ...safeReq, stream: true });
        }
        throw e;
      }
    }
    return completeOpenAICompat(p, { ...safeReq, stream: true });
  }

  async streamComplete(p: Provider, req: CompletionRequest & { _onChunk: (b: import("./types").ContentBlock) => void }): Promise<CompletionResult> {
    let emittedVisibleText = false;
    const wrappedReq = {
      ...req,
      _onChunk: (b: import("./types").ContentBlock) => {
        if (b.type === "text" && b.text) emittedVisibleText = true;
        req._onChunk(b);
      },
    };
    try {
      return await this.runSingleStreamComplete(p, wrappedReq);
    } catch (primaryErr) {
      if (req.signal?.aborted || emittedVisibleText || !this.shouldFailoverError(primaryErr)) {
        throw primaryErr;
      }
      const backups = this.pickBackupProviders(p.id);
      for (const backup of backups) {
        if (req.signal?.aborted) break;
        try {
          return await this.runSingleStreamComplete(backup, req);
        } catch {
          /* 继续尝试下一个可用备用供应商 */
        }
      }
      throw primaryErr;
    }
  }

  private async runSingleComplete(p: Provider, req: CompletionRequest): Promise<CompletionResult> {
    const safeReq = this.scrubRequest(p, req);
    if (p.kind === "openai-compat") {
      return completeOpenAICompat(p, safeReq);
    }
    try {
      const text = await completeCli(p, contentText(safeReq.user ?? ""), safeReq.system, safeReq.history, undefined, safeReq.signal);
      return { text };
    } catch (e) {
      if (p.baseUrl && p.apiKey && !safeReq.signal?.aborted) {
        const fallback: Provider = { ...p, kind: "openai-compat" };
        return completeOpenAICompat(fallback, safeReq);
      }
      throw e;
    }
  }

  async complete(p: Provider, req: CompletionRequest): Promise<CompletionResult> {
    try {
      return await this.runSingleComplete(p, req);
    } catch (primaryErr) {
      if (req.signal?.aborted || !this.shouldFailoverError(primaryErr)) {
        throw primaryErr;
      }
      const backups = this.pickBackupProviders(p.id);
      for (const backup of backups) {
        if (req.signal?.aborted) break;
        try {
          return await this.runSingleComplete(backup, req);
        } catch {
          /* 继续尝试下一个可用备用供应商 */
        }
      }
      throw primaryErr;
    }
  }

  async capabilities(force = false): Promise<Record<string, { installed: boolean; version?: string; chat: boolean; agent?: boolean; ready?: boolean; bin?: string; label?: string; account?: string }>> {
    const { probeCodingAgents } = await import("./coding-agents");
    const items = await probeCodingAgents(force ? { force: true } : undefined);
    const out: Record<string, { installed: boolean; version?: string; chat: boolean; agent?: boolean; ready?: boolean; bin?: string; label?: string; account?: string }> = {};
    for (const x of items) {
      out[x.id] = {
        installed: x.installed,
        version: x.version,
        chat: x.chat,
        agent: x.agent,
        ready: x.ready,
        bin: x.bin,
        label: x.label,
        account: x.account,
      };
    }
    // 兼容旧 UI：保证内置四家键始终存在
    for (const name of ["codex", "cursor", "claude", "agy"] as CliName[]) {
      if (!out[name]) out[name] = { installed: false, chat: false, agent: false, ready: false };
    }
    return out;
  }
}



