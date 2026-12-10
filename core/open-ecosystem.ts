/**
 * G22 开放开源插件生态统一检索与适配引擎（OpenEcosystemHub）：
 * 实时直连 4 大免登录公网开源生态：
 * 1) MCP 官方开源注册表（https://registry.modelcontextprotocol.io/v0.1/servers）
 *    → 自动解析 npm(npx) / pypi(uvx) / oci(docker) / streamable-http 与必填环境变量，一键直装进 McpClient
 * 2) OpenClaw ClawHub 开放技能市场（https://clawhub.ai/api/v1）
 *    → 实时搜索海量开源 SKILL.md，一键拉取正文装入 SkillRegistry
 * 3) DSH 社区精选库（https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json，7,900+ 插件）
 *    + GitHub 开源仓库检索（topic:dsh-plugin / mcp-server / harness-plugin）
 *    → 兼容 SKILL.md / plugin.json 直接安装；Cordis 专有插件支持一键抓取源码并由 AI 转译为 Harness 原生插件
 * 4) npm 开放注册表检索（https://registry.npmjs.org/-/v1/search）
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { McpServerConfig } from "./mcp-client";
import { readPluginJson, writePluginJson } from "./plugin-sandbox";

export type OpenEcosystemSource = "all" | "mcp_registry" | "clawhub" | "dsh_catalog" | "github" | "npm";

export interface OpenEnvVarSpec {
  name: string;
  description?: string;
  required?: boolean;
  secret?: boolean;
  defaultValue?: string;
}

export interface OpenEcosystemItem {
  uid: string;
  source: Exclude<OpenEcosystemSource, "all">;
  kind: "mcp" | "skill" | "dsh_plugin" | "plugin";
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  category?: string;
  homepage?: string;
  repositoryUrl?: string;
  stars?: number;
  downloads?: number;
  tags: string[];
  /** MCP 专用：预解析好的启动配置与所需环境变量 */
  mcpPlan?: {
    serverId: string;
    name: string;
    transport: "stdio" | "http";
    command?: string;
    args?: string[];
    url?: string;
    headers?: Record<string, string>;
    envVars: OpenEnvVarSpec[];
  };
  /** ClawHub 专用：技能 slug */
  clawhubSlug?: string;
  /** DSH / GitHub 专用：GitHub owner/repo */
  githubRepo?: string;
  /** npm 专用：包名 */
  npmPackage?: string;
  /** 兼容性提示 */
  compatHint: string;
}

export interface OpenSearchResult {
  query: string;
  source: OpenEcosystemSource;
  items: OpenEcosystemItem[];
  sourceStats: Record<string, { count: number; total?: number; error?: string; cached?: boolean }>;
  fetchedAt: number;
}

const MCP_REGISTRY_BASE = "https://registry.modelcontextprotocol.io/v0.1";
const CLAWHUB_BASE = "https://clawhub.ai/api/v1";
const DSH_CATALOG_URLS = [
  "https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json",
  "https://unpkg.com/dsh-plugin-catalog/index.json",
];
const DSH_CACHE_TTL_MS = 6 * 3600_000;

function slugId(raw: string): string {
  return (
    String(raw || "")
      .toLowerCase()
      .replace(/^@/, "")
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || `ext-${Date.now().toString(36)}`
  );
}

function parseGithubSlug(url?: string): string | undefined {
  if (!url) return undefined;
  const m = url.match(/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git|\/|$)/i);
  return m?.[1];
}

/** 将 MCP Official Registry 的单个 server.json 解析为可直接写入 Harness Bot 的 McpServerConfig 方案 */
export function buildMcpPlanFromRegistryServer(
  serverObj: Record<string, any>,
): OpenEcosystemItem["mcpPlan"] | undefined {
  const name = String(serverObj?.name || "").trim();
  if (!name) return undefined;
  const serverId = `mcp-${slugId(name)}`;
  const shortTitle = String(serverObj?.title || name.split("/").pop() || name).trim();

  const pkgs: any[] = Array.isArray(serverObj.packages) ? serverObj.packages : [];
  const remotes: any[] = Array.isArray(serverObj.remotes) ? serverObj.remotes : [];

  // 优先挑 npm(npx) 或 pypi(uvx)，次选远程 streamable-http，最后 oci(docker)
  const npmPkg = pkgs.find((p) => p?.registryType === "npm" && p?.identifier);
  const pypiPkg = pkgs.find((p) => p?.registryType === "pypi" && p?.identifier);
  const ociPkg = pkgs.find((p) => p?.registryType === "oci" && p?.identifier);
  const httpRemote = remotes.find(
    (r) => (r?.type === "streamable-http" || r?.type === "sse" || !r?.type) && typeof r?.url === "string" && r.url.startsWith("http"),
  );

  const mapEnvVars = (rawList: any[]): OpenEnvVarSpec[] =>
    (Array.isArray(rawList) ? rawList : [])
      .filter((e) => e?.name)
      .map((e) => ({
        name: String(e.name).trim(),
        description: e.description ? String(e.description) : undefined,
        required: Boolean(e.isRequired),
        secret: Boolean(e.isSecret || /key|token|secret|pass|auth|cred/i.test(String(e.name))),
        defaultValue: e.default !== undefined ? String(e.default) : undefined,
      }));

  if (npmPkg) {
    const runtime = String(npmPkg.runtimeHint || "npx").trim() || "npx";
    const rtArgs = Array.isArray(npmPkg.runtimeArguments)
      ? npmPkg.runtimeArguments
          .map((a: any) => (typeof a === "string" ? a : a?.value ? String(a.value) : ""))
          .filter(Boolean)
      : [];
    const args = runtime === "npx" && !rtArgs.includes("-y") ? ["-y", ...rtArgs, String(npmPkg.identifier)] : [...rtArgs, String(npmPkg.identifier)];
    return {
      serverId,
      name: shortTitle,
      transport: "stdio",
      command: runtime,
      args,
      envVars: mapEnvVars(npmPkg.environmentVariables),
    };
  }

  if (pypiPkg) {
    const runtime = String(pypiPkg.runtimeHint || "uvx").trim() || "uvx";
    return {
      serverId,
      name: shortTitle,
      transport: "stdio",
      command: runtime,
      args: [String(pypiPkg.identifier)],
      envVars: mapEnvVars(pypiPkg.environmentVariables),
    };
  }

  if (httpRemote) {
    const headers: Record<string, string> = {};
    const envVars: OpenEnvVarSpec[] = [];
    if (Array.isArray(httpRemote.headers)) {
      for (const h of httpRemote.headers) {
        if (!h?.name) continue;
        const hName = String(h.name);
        if (h.isSecret || h.isRequired) {
          const secKey = `${slugId(shortTitle).toUpperCase().replace(/-/g, "_")}_${hName.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
          headers[hName] = hName.toLowerCase() === "authorization" ? `Bearer {{secret:${secKey}}}` : `{{secret:${secKey}}}`;
          envVars.push({
            name: secKey,
            description: h.description || `HTTP Header ${hName}`,
            required: Boolean(h.isRequired),
            secret: true,
          });
        } else if (h.value) {
          headers[hName] = String(h.value);
        }
      }
    }
    return {
      serverId,
      name: shortTitle,
      transport: "http",
      url: String(httpRemote.url),
      headers: Object.keys(headers).length ? headers : undefined,
      envVars,
    };
  }

  if (ociPkg) {
    return {
      serverId,
      name: shortTitle,
      transport: "stdio",
      command: "docker",
      args: ["run", "-i", "--rm", String(ociPkg.identifier)],
      envVars: mapEnvVars(ociPkg.environmentVariables),
    };
  }

  return undefined;
}

/** 根据安装计划 + 用户填写的环境变量生成最终 McpServerConfig（敏感值自动走 {{secret:KEY}} 引用） */
export function materializeMcpServerConfig(
  plan: NonNullable<OpenEcosystemItem["mcpPlan"]>,
  providedValues: Record<string, string> = {},
): { config: McpServerConfig; secretsToSave: Array<{ key: string; value: string; label: string }> } {
  const env: Record<string, string> = {};
  const secretsToSave: Array<{ key: string; value: string; label: string }> = [];

  for (const ev of plan.envVars) {
    const rawVal = String(providedValues[ev.name] ?? "").trim();
    if (ev.secret) {
      env[ev.name] = `{{secret:${ev.name}}}`;
      if (rawVal) {
        secretsToSave.push({
          key: ev.name,
          value: rawVal,
          label: `${plan.name} · ${ev.name}`,
        });
      }
    } else if (rawVal || ev.defaultValue !== undefined) {
      env[ev.name] = rawVal || ev.defaultValue || "";
    }
  }

  // 用户手动补充的额外 env
  for (const [k, v] of Object.entries(providedValues)) {
    if (!k || env[k] !== undefined) continue;
    const val = String(v ?? "").trim();
    if (!val) continue;
    if (/key|token|secret|pass|auth/i.test(k)) {
      env[k] = `{{secret:${k}}}`;
      secretsToSave.push({ key: k, value: val, label: `${plan.name} · ${k}` });
    } else {
      env[k] = val;
    }
  }

  const config: McpServerConfig = {
    id: plan.serverId,
    name: plan.name,
    enabled: true,
    ...(plan.transport === "http"
      ? { url: plan.url, ...(plan.headers ? { headers: plan.headers } : {}) }
      : { command: plan.command, args: plan.args ?? [] }),
    ...(Object.keys(env).length ? { env } : {}),
  };

  return { config, secretsToSave };
}

interface RawDshCatalogFile {
  plugins?: Array<{
    name: string;
    title?: string;
    description?: string | { zh?: string; en?: string };
    homepage?: string;
    repository?: { url?: string };
    metadata?: { category?: string; keywords?: string[]; labels?: string[] };
    versions?: Array<{ version?: string; source?: { type?: string } }>;
  }>;
}

export class OpenEcosystemClient {
  private readonly cacheDir: string;
  private dshMemCache: RawDshCatalogFile["plugins"] | null = null;

  constructor(
    private readonly opts: {
      homeDir: string;
      fetcher?: typeof fetch;
    },
  ) {
    this.cacheDir = join(opts.homeDir, "cache", "open-ecosystem");
    mkdirSync(this.cacheDir, { recursive: true });
  }

  private get fetcher(): typeof fetch {
    return this.opts.fetcher ?? fetch;
  }

  /** 聚合检索四大公网开源生态（并行拉取 + 容错隔离，单源慢或失败不拖垮其他源） */
  async search(
    query: string,
    opts?: { source?: OpenEcosystemSource; limit?: number },
  ): Promise<OpenSearchResult> {
    const q = String(query || "").trim();
    const source: OpenEcosystemSource = opts?.source ?? "all";
    const perLimit = Math.min(40, Math.max(4, opts?.limit ?? (source === "all" ? 12 : 24)));
    const sourceStats: OpenSearchResult["sourceStats"] = {};
    const buckets: OpenEcosystemItem[][] = [];

    const tasks: Array<Promise<void>> = [];

    if (source === "all" || source === "mcp_registry") {
      tasks.push(
        this.searchMcpRegistry(q, perLimit)
          .then((items) => {
            sourceStats.mcp_registry = { count: items.length };
            buckets.push(items);
          })
          .catch((e) => {
            sourceStats.mcp_registry = { count: 0, error: e instanceof Error ? e.message : String(e) };
          }),
      );
    }

    if (source === "all" || source === "clawhub") {
      tasks.push(
        this.searchClawHub(q, perLimit)
          .then((items) => {
            sourceStats.clawhub = { count: items.length };
            buckets.push(items);
          })
          .catch((e) => {
            sourceStats.clawhub = { count: 0, error: e instanceof Error ? e.message : String(e) };
          }),
      );
    }

    if (source === "all" || source === "dsh_catalog") {
      tasks.push(
        this.searchDshCatalog(q, perLimit)
          .then(({ items, total, cached }) => {
            sourceStats.dsh_catalog = { count: items.length, total, cached };
            buckets.push(items);
          })
          .catch((e) => {
            sourceStats.dsh_catalog = { count: 0, error: e instanceof Error ? e.message : String(e) };
          }),
      );
    }

    if (source === "github" || (source === "all" && q.length >= 2)) {
      tasks.push(
        this.searchGithub(q, Math.min(perLimit, 12))
          .then(({ items, total }) => {
            sourceStats.github = { count: items.length, total };
            buckets.push(items);
          })
          .catch((e) => {
            sourceStats.github = { count: 0, error: e instanceof Error ? e.message : String(e) };
          }),
      );
    }

    if (source === "npm") {
      tasks.push(
        this.searchNpm(q || "mcp-server", perLimit)
          .then((items) => {
            sourceStats.npm = { count: items.length };
            buckets.push(items);
          })
          .catch((e) => {
            sourceStats.npm = { count: 0, error: e instanceof Error ? e.message : String(e) };
          }),
      );
    }

    await Promise.all(tasks);

    return {
      query: q,
      source,
      items: buckets.flat(),
      sourceStats,
      fetchedAt: Date.now(),
    };
  }

  /** 1. MCP 官方开源注册表（registry.modelcontextprotocol.io/v0.1/servers） */
  async searchMcpRegistry(query: string, limit = 20): Promise<OpenEcosystemItem[]> {
    const params = new URLSearchParams({ limit: String(Math.min(50, limit * 2)) });
    if (query.trim().length >= 2) params.set("search", query.trim());
    const url = `${MCP_REGISTRY_BASE}/servers?${params.toString()}`;
    const res = await this.fetcher(url, {
      headers: { Accept: "application/json", "User-Agent": "harness-bot/1.0" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`MCP Registry HTTP ${res.status}`);
    const data = (await res.json()) as { servers?: Array<{ server?: Record<string, any> }> };
    const seen = new Set<string>();
    const out: OpenEcosystemItem[] = [];

    for (const row of data.servers ?? []) {
      const srv = row?.server ?? (row as any);
      const name = String(srv?.name || "").trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const plan = buildMcpPlanFromRegistryServer(srv);
      if (!plan) continue;
      const repoUrl = typeof srv.repository?.url === "string" ? srv.repository.url : undefined;
      out.push({
        uid: `mcp_registry:${name}`,
        source: "mcp_registry",
        kind: "mcp",
        id: name,
        name: plan.name,
        version: String(srv.version || "latest"),
        description: String(srv.description || "官方 MCP Registry 收录开源服务"),
        author: name.includes("/") ? name.split("/")[0]! : "MCP Community",
        category: plan.transport === "http" ? "远程 HTTP MCP" : `本地 ${plan.command || "stdio"} MCP`,
        homepage: srv.websiteUrl || repoUrl,
        repositoryUrl: repoUrl,
        tags: [
          "MCP 官方注册表",
          plan.transport === "http" ? "Streamable HTTP" : plan.command || "stdio",
          ...(plan.envVars.some((e) => e.required) ? ["需配密钥/参数"] : ["免密钥直连"]),
        ],
        mcpPlan: plan,
        compatHint: "100% 原生直装到 Harness MCP 客户端，立即向全部智能体开放工具",
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  /** 2. OpenClaw ClawHub 开放技能市场（clawhub.ai/api/v1） */
  async searchClawHub(query: string, limit = 16): Promise<OpenEcosystemItem[]> {
    const q = query.trim() || "git";
    const url = `${CLAWHUB_BASE}/search?q=${encodeURIComponent(q)}`;
    const res = await this.fetcher(url, {
      headers: { Accept: "application/json", "User-Agent": "harness-bot/1.0" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`ClawHub HTTP ${res.status}`);
    const data = (await res.json()) as { results?: Array<Record<string, any>> };
    const out: OpenEcosystemItem[] = [];

    for (const r of (data.results ?? []).slice(0, limit)) {
      const ref = String(r?.install?.reference || r?.canonicalUrl || r?.slug || "").trim();
      const slug = ref.split("/").filter(Boolean).pop() || slugId(r?.displayName || "skill");
      const owner = r?.native?.owner?.displayName || r?.native?.owner?.handle || ref.split("/")[0] || "OpenClaw";
      out.push({
        uid: `clawhub:${slug}`,
        source: "clawhub",
        kind: "skill",
        id: `clawhub:${slug}`,
        name: String(r?.displayName || slug),
        version: String(r?.latestVersion || "latest"),
        description: String(r?.summary || r?.description || "OpenClaw ClawHub 开源 SKILL.md 技能包"),
        author: String(owner),
        category: Array.isArray(r?.categories) && r.categories[0] ? String(r.categories[0]) : "SKILL.md",
        homepage: r?.canonicalUrl ? `https://clawhub.ai${r.canonicalUrl}` : "https://clawhub.ai",
        downloads: typeof r?.downloads === "number" ? r.downloads : undefined,
        tags: ["ClawHub 开放技能", ...(Array.isArray(r?.categories) ? r.categories.slice(0, 2).map(String) : [])],
        clawhubSlug: slug,
        compatHint: "100% 原生兼容 SKILL.md 规范，一键下载直装进技能库立即生效",
      });
    }
    return out;
  }

  /** 拉取 ClawHub 单个技能的完整 SKILL.md 内容 */
  async fetchClawHubSkillMarkdown(slug: string): Promise<{ slug: string; displayName: string; markdown: string }> {
    const clean = encodeURIComponent(String(slug || "").trim());
    const res = await this.fetcher(`${CLAWHUB_BASE}/skills/${clean}`, {
      headers: { Accept: "application/json", "User-Agent": "harness-bot/1.0" },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error(`拉取 ClawHub 技能 ${slug} 失败：HTTP ${res.status}`);
    const data = (await res.json()) as { skill?: { slug?: string; displayName?: string; summary?: string; description?: string } };
    const sk = data.skill;
    if (!sk?.description) {
      throw new Error(`ClawHub 技能 ${slug} 未返回有效的 SKILL.md 正文`);
    }
    let md = String(sk.description).trim();
    if (!md.startsWith("---")) {
      md = `---\nname: ${sk.displayName || slug}\ndescription: ${(sk.summary || sk.displayName || slug).replace(/\s+/g, " ")}\n---\n\n${md}`;
    }
    return {
      slug: sk.slug || slug,
      displayName: sk.displayName || slug,
      markdown: md,
    };
  }

  /** 3. DSH 社区精选插件目录（7,900+ 插件，本地 6h 磁盘缓存实现 <5ms 瞬时检索） */
  async loadDshCatalog(force = false): Promise<{ plugins: NonNullable<RawDshCatalogFile["plugins"]>; cached: boolean }> {
    const cacheFile = join(this.cacheDir, "dsh-catalog.json");
    if (!force && this.dshMemCache) {
      return { plugins: this.dshMemCache, cached: true };
    }
    if (!force && existsSync(cacheFile) && Date.now() - statSync(cacheFile).mtimeMs < DSH_CACHE_TTL_MS) {
      const saved = readPluginJson<RawDshCatalogFile>(cacheFile, {});
      if (Array.isArray(saved.plugins) && saved.plugins.length > 0) {
        this.dshMemCache = saved.plugins;
        return { plugins: saved.plugins, cached: true };
      }
    }

    let lastErr = "";
    for (const url of DSH_CATALOG_URLS) {
      try {
        const res = await this.fetcher(url, {
          headers: { Accept: "application/json", "User-Agent": "harness-bot/1.0" },
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as RawDshCatalogFile;
        const plugins = Array.isArray(json.plugins) ? json.plugins : [];
        writePluginJson(cacheFile, { plugins });
        this.dshMemCache = plugins;
        return { plugins, cached: false };
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
      }
    }
    // 断网兜底：回退过期磁盘缓存
    if (existsSync(cacheFile)) {
      const stale = readPluginJson<RawDshCatalogFile>(cacheFile, {});
      if (Array.isArray(stale.plugins)) {
        this.dshMemCache = stale.plugins;
        return { plugins: stale.plugins, cached: true };
      }
    }
    throw new Error(`拉取 DSH 插件目录失败: ${lastErr}`);
  }

  async searchDshCatalog(
    query: string,
    limit = 20,
  ): Promise<{ items: OpenEcosystemItem[]; total: number; cached: boolean }> {
    const { plugins, cached } = await this.loadDshCatalog();
    const q = query.trim().toLowerCase();

    const scored: Array<{ p: NonNullable<RawDshCatalogFile["plugins"]>[number]; score: number }> = [];
    for (const p of plugins) {
      const zhDesc = typeof p.description === "object" ? p.description?.zh || "" : String(p.description || "");
      const enDesc = typeof p.description === "object" ? p.description?.en || "" : "";
      const cat = p.metadata?.category || "";
      const kw = (p.metadata?.keywords ?? []).join(" ");
      if (!q) {
        // 默认优先展示有中文描述且带 GitHub 仓库的精选插件
        const score = (zhDesc ? 20 : 0) + (p.repository?.url ? 10 : 0) + ((p.versions?.length ?? 0) > 1 ? 5 : 0);
        scored.push({ p, score });
        continue;
      }
      const nameL = (p.name || "").toLowerCase();
      const titleL = (p.title || "").toLowerCase();
      const blob = `${nameL} ${titleL} ${zhDesc.toLowerCase()} ${enDesc.toLowerCase()} ${cat.toLowerCase()} ${kw.toLowerCase()}`;
      if (!blob.includes(q)) continue;
      let score = 10;
      if (nameL === q || titleL.endsWith(`/${q}`)) score = 100;
      else if (nameL.includes(q)) score = 60;
      else if (zhDesc.toLowerCase().includes(q)) score = 40;
      scored.push({ p, score });
    }

    scored.sort((a, b) => b.score - a.score);
    const items: OpenEcosystemItem[] = scored.slice(0, limit).map(({ p }) => {
      const desc =
        typeof p.description === "object"
          ? p.description?.zh || p.description?.en || "DSH 社区开源插件"
          : String(p.description || "DSH 社区开源插件");
      const latestVer = p.versions?.[0]?.version || "latest";
      const repoUrl = p.repository?.url;
      const ghSlug = parseGithubSlug(repoUrl);
      const author = ghSlug ? ghSlug.split("/")[0]! : p.title?.includes("/") ? p.title.split("/")[0]! : "DSH Community";
      const isNpm = p.versions?.[0]?.source?.type === "npm";
      return {
        uid: `dsh:${p.name}`,
        source: "dsh_catalog",
        kind: "dsh_plugin",
        id: p.name,
        name: p.name,
        version: latestVer,
        description: desc,
        author,
        category: p.metadata?.category || "DSH 生态",
        homepage: p.homepage || repoUrl,
        repositoryUrl: repoUrl,
        tags: ["DSH 社区精选", ...(p.metadata?.category ? [p.metadata.category] : []), ...(isNpm ? ["npm"] : ["GitHub"])],
        githubRepo: ghSlug,
        npmPackage: isNpm ? p.name : undefined,
        compatHint: "支持探测 SKILL.md 原生安装，或一键抓取源码由 AI 转译为 Harness 原生 Worker 沙箱插件",
      };
    });

    return { items, total: plugins.length, cached };
  }

  /** 4. GitHub 全网开源检索（dsh-plugin / mcp-server / harness-plugin） */
  async searchGithub(
    query: string,
    limit = 12,
  ): Promise<{ items: OpenEcosystemItem[]; total: number }> {
    const q = query.trim();
    // 注意：GitHub REST /search/repositories 不支持括号包裹多个 topic: OR，必须用简洁 qualifier 才不会误判为 0 结果
    const searchExpr = !q
      ? `topic:mcp-server`
      : /\bdsh\b|deepseek|koishi|cordis/i.test(q)
        ? `${q} topic:dsh-plugin`
        : /\bmcp\b/i.test(q)
          ? `${q} in:name,description,topics`
          : `${q} mcp in:name,description,topics`;
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(searchExpr)}&sort=stars&order=desc&per_page=${Math.min(25, limit)}`;
    const res = await this.fetcher(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "harness-bot/1.0",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`GitHub Search HTTP ${res.status}`);
    const data = (await res.json()) as { total_count?: number; items?: Array<Record<string, any>> };

    const items: OpenEcosystemItem[] = (data.items ?? []).slice(0, limit).map((repo) => {
      const topics: string[] = Array.isArray(repo.topics) ? repo.topics : [];
      const isMcp = topics.includes("mcp-server") || /mcp/i.test(`${repo.name} ${repo.description || ""}`);
      const fullName = String(repo.full_name || repo.name);
      return {
        uid: `github:${fullName}`,
        source: "github",
        kind: isMcp ? "dsh_plugin" : "dsh_plugin",
        id: `github:${fullName}`,
        name: String(repo.name || fullName),
        version: repo.default_branch || "main",
        description: String(repo.description || "GitHub 开源 Agent 插件仓库"),
        author: String(repo.owner?.login || "GitHub"),
        category: isMcp ? "GitHub MCP/插件" : "GitHub DSH 插件",
        homepage: repo.homepage || repo.html_url,
        repositoryUrl: repo.html_url,
        stars: typeof repo.stargazers_count === "number" ? repo.stargazers_count : undefined,
        tags: ["GitHub 开源", ...topics.slice(0, 3)],
        githubRepo: fullName,
        compatHint: "支持一键拉取仓库（含 plugin.json / SKILL.md 直接安装，否则一键 AI 转译适配）",
      };
    });

    return { items, total: data.total_count ?? items.length };
  }

  /** 5. npm 注册表实时搜索（MCP 服务包 & 社区插件包） */
  async searchNpm(query: string, limit = 16): Promise<OpenEcosystemItem[]> {
    const q = query.trim() || "mcp-server";
    const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(q)}&size=${Math.min(25, limit)}`;
    const res = await this.fetcher(url, {
      headers: { Accept: "application/json", "User-Agent": "harness-bot/1.0" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`npm Search HTTP ${res.status}`);
    const data = (await res.json()) as { objects?: Array<{ package?: Record<string, any> }> };

    return (data.objects ?? []).slice(0, limit).map(({ package: pkg }) => {
      const pkgName = String(pkg?.name || "");
      const keywords: string[] = Array.isArray(pkg?.keywords) ? pkg.keywords.map(String) : [];
      const isMcp =
        /mcp/i.test(pkgName) || keywords.some((k) => /mcp|model-context-protocol/i.test(k));
      const repoUrl = typeof pkg?.links?.repository === "string" ? pkg.links.repository : undefined;
      return {
        uid: `npm:${pkgName}`,
        source: "npm",
        kind: isMcp ? "mcp" : "dsh_plugin",
        id: `npm:${pkgName}`,
        name: pkgName,
        version: String(pkg?.version || "latest"),
        description: String(pkg?.description || "npm 开源扩展包"),
        author: String(pkg?.publisher?.username || pkg?.author?.name || "npm"),
        category: isMcp ? "npm MCP Server" : "npm 插件包",
        homepage: pkg?.links?.homepage || pkg?.links?.npm,
        repositoryUrl: repoUrl,
        tags: ["npm 生态", ...(isMcp ? ["npx 一键接入 MCP"] : ["npm 包"]), ...keywords.slice(0, 2)],
        npmPackage: pkgName,
        githubRepo: parseGithubSlug(repoUrl),
        ...(isMcp
          ? {
              mcpPlan: {
                serverId: `mcp-${slugId(pkgName)}`,
                name: pkgName.split("/").pop() || pkgName,
                transport: "stdio" as const,
                command: "npx",
                args: ["-y", pkgName],
                envVars: [],
              },
            }
          : {}),
        compatHint: isMcp
          ? "检测到 MCP 特征，可直接通过 npx -y 一键接入 Harness MCP 客户端"
          : "支持通过 npm 包拉取或一键 AI 转译适配为 Harness 插件",
      };
    });
  }

  /**
   * 抓取 GitHub 开源仓库的关键源码（README.md / plugin.json / SKILL.md / package.json / src/index.ts）
   * 供直装检测或一键 AI 转译 DSH 插件使用
   */
  async fetchGithubRepoBundle(repoSlug: string): Promise<{
    repo: string;
    branch: string;
    files: Record<string, string>;
  }> {
    const clean = String(repoSlug || "")
      .replace(/^https?:\/\/github\.com\//i, "")
      .replace(/\.git$/, "")
      .trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(clean)) {
      throw new Error(`无效的 GitHub 仓库标识: ${repoSlug}`);
    }

    let branch = "main";
    try {
      const metaRes = await this.fetcher(`https://api.github.com/repos/${clean}`, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "harness-bot/1.0" },
        signal: AbortSignal.timeout(8_000),
      });
      if (metaRes.ok) {
        const meta = (await metaRes.json()) as { default_branch?: string };
        if (meta.default_branch) branch = meta.default_branch;
      }
    } catch {
      /* fallback to main */
    }

    const candidates = [
      "plugin.json",
      "SKILL.md",
      "package.json",
      "README.md",
      "README_ZH.md",
      "src/index.ts",
      "index.ts",
      "lib/index.js",
      "lib/index.mjs",
      "src/index.js",
      "index.js",
    ];
    const files: Record<string, string> = {};
    const fetchRel = async (rel: string) => {
      try {
        const r = await this.fetcher(
          `https://raw.githubusercontent.com/${clean}/${encodeURIComponent(branch)}/${rel.replace(/^\.\//, "")}`,
          { signal: AbortSignal.timeout(6_000) },
        );
        if (r.ok) {
          const text = await r.text();
          if (text.trim()) files[rel] = text.slice(0, 24_000);
        }
      } catch {
        /* ignore missing file */
      }
    };
    await Promise.all(candidates.map(fetchRel));

    // 若 package.json 指定了额外 main 入口且尚未抓取，补充拉取一次
    if (files["package.json"]) {
      try {
        const pj = JSON.parse(files["package.json"]) as { main?: string };
        const mainPath = typeof pj.main === "string" ? pj.main.replace(/^\.\//, "") : "";
        if (mainPath && !files[mainPath] && /\.(js|mjs|cjs|ts)$/i.test(mainPath)) {
          await fetchRel(mainPath);
        }
      } catch {
        /* ignore */
      }
    }

    return { repo: clean, branch, files };
  }

  /** 为离线/调试生成稳定的本地标识 */
  static shortHash(input: string): string {
    return createHash("sha1").update(input).digest("hex").slice(0, 8);
  }
}
