/**
 * G21 四源联邦插件市场（PluginMarketplace）：
 * 1) 官方精选源（离线零延迟秒装 8 款真·全栈插件）+ 远程/企业私有 JSON Registry 订阅缓存
 * 2) GitHub 仓库 / Release 直装（github:owner/repo[#ref]）
 * 3) npm 生态包直装（npm:<pkg>[@version]，自动国内 npmmirror 镜像兜底）
 * 4) 本地目录软链（link:/path）与 .hplugin.tgz 离线签名包导入 / 一键打包分享导出
 *
 * 安全铁律：
 * - SHA-256 摘要校验 + 可选 Ed25519 发布者签名校验
 * - 解压前 tar 归档路径穿越（.. / 绝对路径）预检拦截
 * - 升级前权限增量 Diff 门控（新增高敏权限必须经用户确认）+ 激活失败代码自动原子回滚
 */
import { createHash, verify as cryptoVerify } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  OFFICIAL_PLUGIN_BUNDLES,
  compileNoCodePlugin,
  computeFilesSha256,
} from "./builtin-plugins";
import { PluginKernel, validatePluginManifest } from "./plugin-kernel";
import { readPluginJson, scanPluginDirectory, writePluginJson } from "./plugin-sandbox";
import type {
  InstalledPluginView,
  MarketplacePluginEntry,
  MarketplaceRegistrySource,
  NoCodePluginSpec,
  PluginCategory,
  PluginManifest,
  PluginPermission,
  PluginScanReport,
  PluginTrustTier,
} from "./plugin-types";

export const DEFAULT_REMOTE_REGISTRY_URL =
  "https://raw.githubusercontent.com/zjyzhj/harness-plugins-registry/main/registry.json";

const REGISTRY_CACHE_TTL_MS = 3600_000;

export interface PermissionDiffCheck {
  isUpgrade: boolean;
  previousVersion?: string;
  nextVersion: string;
  addedPermissions: PluginPermission[];
  highRiskAdded: PluginPermission[];
  requiresApproval: boolean;
}

export interface MarketplaceInstallResult {
  ok: boolean;
  requiresPermissionApproval?: boolean;
  permissionDiff?: PermissionDiffCheck;
  scanReport?: PluginScanReport;
  plugin?: InstalledPluginView;
  error?: string;
}

function isHighRiskPermission(p: PluginPermission): boolean {
  return (
    p === "hooks:intercept" ||
    p === "net" ||
    p.startsWith("net:") ||
    p === "fs:workspace" ||
    p.startsWith("secrets:")
  );
}

export function verifyEd25519Signature(
  payloadText: string,
  signatureBase64: string,
  publicKeyPem: string,
): boolean {
  try {
    return cryptoVerify(
      null,
      Buffer.from(payloadText, "utf8"),
      publicKeyPem,
      Buffer.from(signatureBase64, "base64"),
    );
  } catch {
    return false;
  }
}

export function computeBufferSha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

function safeSlug(id: string): string {
  return (
    id
      .replace(/^@/, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "plugin"
  );
}

/** 解压 .tgz 前先用 tar -tzf 严格校验所有归档路径，拦截 ../ 与绝对路径防 Zip-Slip 攻击 */
function extractTarGzSafely(tgzPath: string, destDir: string): string {
  const listRes = spawnSync("/usr/bin/tar", ["-tzf", tgzPath], { encoding: "utf8" });
  if (listRes.status !== 0) {
    throw new Error(`无效的 .tgz 插件包: ${listRes.stderr || "无法读取归档目录"}`);
  }
  const entries = (listRes.stdout || "").split("\n").map((l) => l.trim()).filter(Boolean);
  for (const entry of entries) {
    if (entry.startsWith("/") || entry.split("/").includes("..")) {
      throw new Error(`安全拦截：插件包内检测到越界路径 "${entry}"`);
    }
  }
  mkdirSync(destDir, { recursive: true });
  const extRes = spawnSync("/usr/bin/tar", ["-xzf", tgzPath, "-C", destDir], { encoding: "utf8" });
  if (extRes.status !== 0) {
    throw new Error(`解压插件包失败: ${extRes.stderr || "tar exit " + extRes.status}`);
  }

  // 自动识别根目录 plugin.json 或单层包裹目录（如 package/plugin.json、repo-main/plugin.json）
  if (existsSync(join(destDir, "plugin.json"))) return destDir;
  const subDirs = readdirSync(destDir)
    .map((n) => join(destDir, n))
    .filter((p) => statSync(p).isDirectory());
  for (const sub of subDirs) {
    if (existsSync(join(sub, "plugin.json"))) return sub;
  }
  throw new Error("插件包内未找到 plugin.json 清单文件");
}

export class PluginMarketplace {
  private readonly registriesFile: string;
  private readonly cacheDir: string;
  private readonly stagingRoot: string;
  private trustedPublicKeyPem?: string;

  constructor(
    private readonly opts: {
      homeDir: string;
      kernel: PluginKernel;
      fetcher?: typeof fetch;
      trustedPublicKeyPem?: string;
    },
  ) {
    this.registriesFile = join(opts.homeDir, "plugin-registries.json");
    this.cacheDir = join(opts.homeDir, "cache", "plugin-market");
    this.stagingRoot = join(opts.homeDir, "cache", "plugin-staging");
    this.trustedPublicKeyPem = opts.trustedPublicKeyPem;
    mkdirSync(this.cacheDir, { recursive: true });
    mkdirSync(this.stagingRoot, { recursive: true });
  }

  private get fetcher(): typeof fetch {
    return this.opts.fetcher ?? fetch;
  }

  listRegistries(): MarketplaceRegistrySource[] {
    const saved = readPluginJson<MarketplaceRegistrySource[]>(this.registriesFile, []);
    const officialBuiltin: MarketplaceRegistrySource = {
      id: "official",
      name: "Harness 官方精选插件库（内置离线可用）",
      indexUrl: "builtin://official",
      builtin: true,
      enabled: true,
      trusted: true,
      itemCount: OFFICIAL_PLUGIN_BUNDLES.length,
      lastSyncedAt: Date.now(),
    };
    const custom = saved.filter((r) => r.id !== "official");
    return [officialBuiltin, ...custom];
  }

  addRegistry(input: { name: string; indexUrl: string; trusted?: boolean }): MarketplaceRegistrySource {
    const url = String(input.indexUrl || "").trim();
    if (!/^https?:\/\//i.test(url)) {
      throw new Error("远程插件市场源必须为 http:// 或 https:// JSON 索引地址");
    }
    const cur = this.listRegistries().filter((r) => !r.builtin);
    const id = `reg_${createHash("sha1").update(url).digest("hex").slice(0, 8)}`;
    const nextItem: MarketplaceRegistrySource = {
      id,
      name: String(input.name || url).trim(),
      indexUrl: url,
      enabled: true,
      trusted: Boolean(input.trusted),
    };
    const merged = [...cur.filter((r) => r.id !== id && r.indexUrl !== url), nextItem];
    writePluginJson(this.registriesFile, merged);
    return nextItem;
  }

  removeRegistry(id: string): boolean {
    if (id === "official") throw new Error("官方内置插件源不可移除");
    const cur = this.listRegistries().filter((r) => !r.builtin);
    const next = cur.filter((r) => r.id !== id);
    writePluginJson(this.registriesFile, next);
    const cacheFile = join(this.cacheDir, `${id}.json`);
    if (existsSync(cacheFile)) rmSync(cacheFile, { force: true });
    return next.length < cur.length;
  }

  /** 拉取同步所有已启用的远程 JSON Registry 索引（带磁盘缓存，断网自动回退本地缓存 + 官方库） */
  async syncRegistries(force = false): Promise<{ synced: number; errors: Record<string, string> }> {
    const saved = this.listRegistries().filter((r) => !r.builtin);
    let synced = 0;
    const errors: Record<string, string> = {};

    for (const reg of saved) {
      if (!reg.enabled) continue;
      const cacheFile = join(this.cacheDir, `${reg.id}.json`);
      if (!force && existsSync(cacheFile) && Date.now() - statSync(cacheFile).mtimeMs < REGISTRY_CACHE_TTL_MS) {
        continue;
      }
      try {
        const res = await this.fetcher(reg.indexUrl, { signal: AbortSignal.timeout(12_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { plugins?: MarketplacePluginEntry[] } | MarketplacePluginEntry[];
        const items = Array.isArray(data) ? data : Array.isArray(data.plugins) ? data.plugins : [];
        writePluginJson(cacheFile, items);
        reg.lastSyncedAt = Date.now();
        reg.itemCount = items.length;
        reg.lastError = undefined;
        synced += 1;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        reg.lastError = msg;
        errors[reg.id] = msg;
      }
    }
    writePluginJson(this.registriesFile, saved);
    return { synced, errors };
  }

  /** 聚合所有市场条目（官方精选 + 所有已缓存远程源），并与已装版本比对 */
  catalog(): Array<
    MarketplacePluginEntry & {
      installed: boolean;
      installedVersion?: string;
      hasUpdate: boolean;
      enabled?: boolean;
    }
  > {
    const map = new Map<string, MarketplacePluginEntry>();
    for (const b of OFFICIAL_PLUGIN_BUNDLES) {
      map.set(b.entry.id, b.entry);
    }

    for (const reg of this.listRegistries()) {
      if (reg.builtin || !reg.enabled) continue;
      const cacheFile = join(this.cacheDir, `${reg.id}.json`);
      const cached = readPluginJson<MarketplacePluginEntry[]>(cacheFile, []);
      for (const item of cached) {
        if (!item?.id || map.has(item.id)) continue;
        map.set(item.id, {
          ...item,
          registryId: reg.id,
          trustTier: reg.trusted ? item.trustTier || "verified" : "community",
        });
      }
    }

    const installedMap = new Map(this.opts.kernel.list().map((p) => [p.id, p]));
    return [...map.values()].map((entry) => {
      const inst = installedMap.get(entry.id);
      return {
        ...entry,
        installed: Boolean(inst),
        installedVersion: inst?.manifest.version,
        hasUpdate: Boolean(inst && inst.manifest.version !== entry.version && !inst.manifest.forkedFrom),
        enabled: inst?.enabled,
      };
    });
  }

  search(query = "", category?: PluginCategory | "all"): ReturnType<PluginMarketplace["catalog"]> {
    const q = query.trim().toLowerCase();
    return this.catalog().filter((item) => {
      if (category && category !== "all" && !(item.categories ?? []).includes(category)) {
        return false;
      }
      if (!q) return true;
      const blob = [
        item.id,
        item.name,
        item.description,
        item.author,
        ...(item.highlights ?? []),
        ...(item.contributesSummary?.tools ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return blob.includes(q);
    });
  }

  /** 预览官方内置或已装插件源码（透明可审计） */
  previewFiles(pluginId: string): Record<string, string> | null {
    const inst = this.opts.kernel.get(pluginId);
    if (inst) return this.opts.kernel.readPluginFiles(pluginId);
    const official = OFFICIAL_PLUGIN_BUNDLES.find((b) => b.entry.id === pluginId);
    return official ? { ...official.files } : null;
  }

  /** 计算安装或升级时的权限增量 Diff */
  computePermissionDiff(nextManifest: PluginManifest): PermissionDiffCheck {
    const existing = this.opts.kernel.get(nextManifest.id);
    if (!existing) {
      const highRisk = (nextManifest.permissions ?? []).filter(isHighRiskPermission);
      return {
        isUpgrade: false,
        nextVersion: nextManifest.version,
        addedPermissions: nextManifest.permissions ?? [],
        highRiskAdded: highRisk,
        requiresApproval: false,
      };
    }
    const prevSet = new Set<string>(existing.manifest.permissions ?? []);
    const added = (nextManifest.permissions ?? []).filter((p) => !prevSet.has(p));
    const highRiskAdded = added.filter(isHighRiskPermission);
    return {
      isUpgrade: true,
      previousVersion: existing.manifest.version,
      nextVersion: nextManifest.version,
      addedPermissions: added,
      highRiskAdded,
      requiresApproval: added.length > 0,
    };
  }

  /**
   * 统一原子安装入口：支持
   * - 官方/市场 ID（如 "@harness/context-guard" 或 "market:@harness/http-workbench"）
   * - GitHub 仓库（"github:owner/repo" 或 "github:owner/repo#v1.0.0"）
   * - npm 包（"npm:pkg-name" 或 "npm:pkg-name@1.2.0"）
   * - 本地开发软链（"link:/abs/path/to/plugin"）
   * - 离线包（"/path/to/foo.hplugin.tgz"）
   */
  async install(
    specifier: string,
    opts?: {
      approvePermissions?: boolean;
      secrets?: Record<string, string>;
      expectedSha256?: string;
    },
  ): Promise<MarketplaceInstallResult> {
    const raw = String(specifier || "").trim();
    if (!raw) return { ok: false, error: "安装标识符不能为空" };

    try {
      if (raw.startsWith("link:")) {
        return await this.installLocalLink(raw.slice(5).trim());
      }
      if (raw.endsWith(".tgz") || raw.endsWith(".tar.gz") || raw.endsWith(".hplugin")) {
        return await this.installFromTarballFile(raw, {
          source: "bundle",
          trustTier: "local",
          approvePermissions: opts?.approvePermissions,
          expectedSha256: opts?.expectedSha256,
          secrets: opts?.secrets,
        });
      }
      if (raw.startsWith("github:")) {
        return await this.installFromGithub(raw.slice(7).trim(), opts);
      }
      if (raw.startsWith("npm:")) {
        return await this.installFromNpm(raw.slice(4).trim(), opts);
      }

      const marketId = raw.startsWith("market:") ? raw.slice(7).trim() : raw;
      const official = OFFICIAL_PLUGIN_BUNDLES.find((b) => b.entry.id === marketId);
      if (official) {
        return await this.installFilesAtomically({
          files: official.files,
          source: "official",
          sourceRef: `official:${official.entry.id}@${official.entry.version}`,
          trustTier: "official",
          expectedSha256: official.entry.sha256,
          signatureVerified: true,
          approvePermissions: opts?.approvePermissions,
          secrets: opts?.secrets,
        });
      }

      // 远程 Registry 条目安装
      const entry = this.catalog().find((c) => c.id === marketId);
      if (!entry) {
        return { ok: false, error: `插件市场中未找到 "${marketId}"` };
      }
      if (entry.npmPackage) {
        return await this.installFromNpm(entry.npmPackage, {
          ...opts,
          expectedSha256: entry.sha256,
        });
      }
      if (entry.githubRepo) {
        return await this.installFromGithub(entry.githubRepo, {
          ...opts,
          expectedSha256: entry.sha256,
        });
      }
      if (entry.downloadUrl) {
        return await this.installFromRemoteTarballUrl(entry.downloadUrl, {
          source: "registry",
          sourceRef: entry.downloadUrl,
          trustTier: entry.trustTier,
          expectedSha256: opts?.expectedSha256 ?? entry.sha256,
          signature: entry.signature,
          approvePermissions: opts?.approvePermissions,
          secrets: opts?.secrets,
        });
      }
      return { ok: false, error: `市场条目 "${marketId}" 缺少有效的下载地址` };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /** 第 1 阶：从零代码可视化表单一键编译并挂载自定义插件 */
  async createFromNoCode(spec: NoCodePluginSpec, secrets?: Record<string, string>): Promise<MarketplaceInstallResult> {
    const compiled = compileNoCodePlugin(spec);
    return this.installFilesAtomically({
      files: compiled.files,
      source: "created",
      sourceRef: "no-code-builder",
      trustTier: "local",
      approvePermissions: true,
      secrets,
    });
  }

  private async installLocalLink(targetPath: string): Promise<MarketplaceInstallResult> {
    const resolved = resolve(targetPath.replace(/^~(?=\/|$)/, process.env.HOME || ""));
    if (!existsSync(join(resolved, "plugin.json"))) {
      return { ok: false, error: `目录 ${resolved} 下未找到 plugin.json` };
    }
    const manifest = validatePluginManifest(JSON.parse(readFileSync(join(resolved, "plugin.json"), "utf8")));
    const scanReport = scanPluginDirectory(resolved, manifest);
    this.opts.kernel.registerPluginDirectory(resolved, {
      source: "local_link",
      sourceRef: `link:${resolved}`,
      trustTier: "local",
      executionMode: "worker",
      enabled: true,
      devWatch: true,
    });
    const view = await this.opts.kernel.reload(manifest.id);
    return { ok: true, plugin: view, scanReport };
  }

  private async installFromGithub(
    spec: string,
    opts?: { approvePermissions?: boolean; secrets?: Record<string, string>; expectedSha256?: string },
  ): Promise<MarketplaceInstallResult> {
    const [repoPart, refPart] = spec.split("#");
    const cleanRepo = String(repoPart || "").replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/, "").trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(cleanRepo)) {
      throw new Error(`无效的 GitHub 仓库标识 "${spec}"（格式示例: github:owner/repo 或 github:owner/repo#v1.0.0）`);
    }
    const ref = (refPart || "HEAD").trim();
    const url = `https://codeload.github.com/${cleanRepo}/tar.gz/${encodeURIComponent(ref)}`;
    return this.installFromRemoteTarballUrl(url, {
      source: "github",
      sourceRef: `github:${cleanRepo}#${ref}`,
      trustTier: "community",
      expectedSha256: opts?.expectedSha256,
      approvePermissions: opts?.approvePermissions,
      secrets: opts?.secrets,
    });
  }

  private async installFromNpm(
    pkgSpec: string,
    opts?: { approvePermissions?: boolean; secrets?: Record<string, string>; expectedSha256?: string },
  ): Promise<MarketplaceInstallResult> {
    const trimmed = pkgSpec.trim();
    const atIdx = trimmed.lastIndexOf("@");
    const hasVer = atIdx > 0;
    const pkgName = hasVer ? trimmed.slice(0, atIdx) : trimmed;
    const ver = hasVer ? trimmed.slice(atIdx + 1) : "latest";

    const registries = ["https://registry.npmjs.org", "https://registry.npmmirror.com"];
    let tarballUrl = "";
    let lastErr = "";
    for (const base of registries) {
      try {
        const metaRes = await this.fetcher(`${base}/${encodeURIComponent(pkgName).replace("%40", "@")}/${encodeURIComponent(ver)}`, {
          signal: AbortSignal.timeout(10_000),
        });
        if (!metaRes.ok) throw new Error(`HTTP ${metaRes.status}`);
        const meta = (await metaRes.json()) as { dist?: { tarball?: string } };
        if (meta.dist?.tarball) {
          tarballUrl = meta.dist.tarball;
          break;
        }
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
      }
    }
    if (!tarballUrl) {
      throw new Error(`无法从 npm 解析包 "${pkgSpec}": ${lastErr || "未找到 dist.tarball"}`);
    }
    return this.installFromRemoteTarballUrl(tarballUrl, {
      source: "npm",
      sourceRef: `npm:${pkgName}@${ver}`,
      trustTier: "community",
      expectedSha256: opts?.expectedSha256,
      approvePermissions: opts?.approvePermissions,
      secrets: opts?.secrets,
    });
  }

  private async installFromRemoteTarballUrl(
    url: string,
    meta: {
      source: InstalledPluginView["source"];
      sourceRef: string;
      trustTier: PluginTrustTier;
      expectedSha256?: string;
      signature?: string;
      approvePermissions?: boolean;
      secrets?: Record<string, string>;
    },
  ): Promise<MarketplaceInstallResult> {
    const res = await this.fetcher(url, { signal: AbortSignal.timeout(25_000) });
    if (!res.ok) throw new Error(`下载插件包失败 (${url}) → HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const actualSha = computeBufferSha256(buf);
    if (meta.expectedSha256 && actualSha.toLowerCase() !== meta.expectedSha256.toLowerCase()) {
      throw new Error(`供应链完整性校验失败：SHA-256 不匹配（期望 ${meta.expectedSha256.slice(0, 12)}…，实际 ${actualSha.slice(0, 12)}…）`);
    }
    let signatureVerified = false;
    if (meta.signature && this.trustedPublicKeyPem) {
      signatureVerified = verifyEd25519Signature(actualSha, meta.signature, this.trustedPublicKeyPem);
      if (!signatureVerified) {
        throw new Error("供应链签名校验失败：Ed25519 数字签名与受信任公钥不匹配");
      }
    }

    const tmpTgz = join(this.stagingRoot, `dl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tgz`);
    writeFileSync(tmpTgz, buf);
    try {
      return await this.installFromTarballFile(tmpTgz, {
        ...meta,
        expectedSha256: actualSha,
        signatureVerified,
      });
    } finally {
      rmSync(tmpTgz, { force: true });
    }
  }

  private async installFromTarballFile(
    tgzPath: string,
    meta: {
      source: InstalledPluginView["source"];
      sourceRef?: string;
      trustTier: PluginTrustTier;
      expectedSha256?: string;
      signatureVerified?: boolean;
      approvePermissions?: boolean;
      secrets?: Record<string, string>;
    },
  ): Promise<MarketplaceInstallResult> {
    const fullTgz = resolve(tgzPath);
    if (!existsSync(fullTgz)) throw new Error(`找不到插件包文件：${fullTgz}`);
    const buf = readFileSync(fullTgz);
    const sha256 = computeBufferSha256(buf);
    if (meta.expectedSha256 && sha256.toLowerCase() !== meta.expectedSha256.toLowerCase()) {
      throw new Error(`插件包 SHA-256 摘要不匹配`);
    }

    const extractDir = join(this.stagingRoot, `ext-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    try {
      const pluginRoot = extractTarGzSafely(fullTgz, extractDir);
      return await this.commitStagedDirectory(pluginRoot, {
        source: meta.source,
        sourceRef: meta.sourceRef ?? basename(fullTgz),
        trustTier: meta.trustTier,
        sha256,
        signatureVerified: meta.signatureVerified,
        approvePermissions: meta.approvePermissions,
        secrets: meta.secrets,
      });
    } finally {
      rmSync(extractDir, { recursive: true, force: true });
    }
  }

  private async installFilesAtomically(opts: {
    files: Record<string, string>;
    source: InstalledPluginView["source"];
    sourceRef?: string;
    trustTier: PluginTrustTier;
    expectedSha256?: string;
    signatureVerified?: boolean;
    approvePermissions?: boolean;
    secrets?: Record<string, string>;
  }): Promise<MarketplaceInstallResult> {
    const actualSha = computeFilesSha256(opts.files);
    if (opts.expectedSha256 && actualSha !== opts.expectedSha256) {
      throw new Error(`官方插件包完整性校验失败（SHA-256 mismatch）`);
    }
    const stageDir = join(this.stagingRoot, `files-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    mkdirSync(stageDir, { recursive: true });
    try {
      for (const [rel, content] of Object.entries(opts.files)) {
        const target = resolve(stageDir, rel);
        if (!target.startsWith(resolve(stageDir))) {
          throw new Error(`非法插件文件路径: ${rel}`);
        }
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content, "utf8");
      }
      return await this.commitStagedDirectory(stageDir, {
        source: opts.source,
        sourceRef: opts.sourceRef,
        trustTier: opts.trustTier,
        sha256: actualSha,
        signatureVerified: opts.signatureVerified,
        approvePermissions: opts.approvePermissions,
        secrets: opts.secrets,
      });
    } finally {
      rmSync(stageDir, { recursive: true, force: true });
    }
  }

  /**
   * 暂存目录校验 → 升级权限 Diff 门控 → 旧版本原子备份 → 切换并热挂载 → 失败自动双回滚
   */
  private async commitStagedDirectory(
    stagedPluginRoot: string,
    meta: {
      source: InstalledPluginView["source"];
      sourceRef?: string;
      trustTier: PluginTrustTier;
      sha256?: string;
      signatureVerified?: boolean;
      approvePermissions?: boolean;
      secrets?: Record<string, string>;
    },
  ): Promise<MarketplaceInstallResult> {
    const rawManifest = JSON.parse(readFileSync(join(stagedPluginRoot, "plugin.json"), "utf8"));
    const manifest = validatePluginManifest(rawManifest);
    const scanReport = scanPluginDirectory(stagedPluginRoot, manifest);

    // 升级权限增量门控：防止新版本悄悄新增高危权限
    const diff = this.computePermissionDiff(manifest);
    if (diff.isUpgrade && diff.requiresApproval && !meta.approvePermissions) {
      return {
        ok: false,
        requiresPermissionApproval: true,
        permissionDiff: diff,
        scanReport,
        error: `新版本 v${manifest.version} 申请新增权限 [${diff.addedPermissions.join(", ")}]，请确认授权后再继续升级`,
      };
    }

    const folderName = safeSlug(manifest.id);
    const finalDir = join(this.opts.kernel.pluginsDir, folderName);
    const backupDir = join(this.stagingRoot, `bak-${folderName}-${Date.now()}`);
    const hadPrevious = existsSync(finalDir);

    if (hadPrevious) {
      cpSync(finalDir, backupDir, { recursive: true });
      rmSync(finalDir, { recursive: true, force: true });
    }

    try {
      cpSync(stagedPluginRoot, finalDir, { recursive: true });
      const execMode =
        meta.trustTier === "official" && manifest.execution === "in-process"
          ? "in-process"
          : "worker";

      this.opts.kernel.registerPluginDirectory(finalDir, {
        source: meta.source,
        sourceRef: meta.sourceRef,
        trustTier: meta.trustTier,
        executionMode: execMode,
        signatureVerified: meta.signatureVerified,
        sha256: meta.sha256,
        enabled: true,
      });

      if (meta.secrets && Object.keys(meta.secrets).length > 0) {
        await this.opts.kernel.updateConfig(manifest.id, {}, meta.secrets);
      }

      const view = await this.opts.kernel.reload(manifest.id);
      if (view.status === "error" || view.status === "crashed") {
        throw new Error(view.diagnostic?.summary || "插件激活自检未通过");
      }
      if (hadPrevious && existsSync(backupDir)) {
        rmSync(backupDir, { recursive: true, force: true });
      }
      return { ok: true, plugin: view, scanReport, permissionDiff: diff };
    } catch (e) {
      // 激活失败自动回滚到升级前可用版本！
      rmSync(finalDir, { recursive: true, force: true });
      if (hadPrevious && existsSync(backupDir)) {
        cpSync(backupDir, finalDir, { recursive: true });
        rmSync(backupDir, { recursive: true, force: true });
        await this.opts.kernel.reload(manifest.id).catch(() => {});
      } else {
        await this.opts.kernel.uninstall(manifest.id, { deleteFiles: true }).catch(() => {});
      }
      return {
        ok: false,
        scanReport,
        error: `安装激活失败（已安全回滚）：${e instanceof Error ? e.message : String(e)}`,
      };
    }
  }

  /** 一键打包导出任意已装/自定义插件为 .hplugin.tgz 离线分享包 */
  exportBundle(pluginId: string, outDir?: string): { path: string; sha256: string; sizeBytes: number } {
    const view = this.opts.kernel.get(pluginId);
    if (!view) throw new Error(`未找到插件：${pluginId}`);
    const targetDir = outDir || join(this.opts.homeDir, "exports");
    mkdirSync(targetDir, { recursive: true });
    let diskVersion = view.manifest.version;
    try {
      const diskRaw = JSON.parse(readFileSync(join(view.dir, "plugin.json"), "utf8"));
      if (diskRaw?.version) diskVersion = String(diskRaw.version);
    } catch {
      /* fallback to in-memory version */
    }
    const fileName = `${safeSlug(view.id)}-${diskVersion}.hplugin.tgz`;
    const outPath = join(targetDir, fileName);

    const res = spawnSync(
      "/usr/bin/tar",
      ["-czf", outPath, "--exclude=node_modules", "--exclude=.git", "-C", view.dir, "."],
      { encoding: "utf8" },
    );
    if (res.status !== 0) {
      throw new Error(`打包导出失败: ${res.stderr || "tar exit " + res.status}`);
    }
    const buf = readFileSync(outPath);
    return {
      path: outPath,
      sha256: computeBufferSha256(buf),
      sizeBytes: buf.byteLength,
    };
  }

  /**
   * 启动时幂等平滑同步内置官方插件：
   * 仅对 source==="official" 且磁盘源码未被用户手工修改过、且内置版本/摘要已升级的插件原地刷新，
   * 绝不覆盖用户二开或手动改过的代码，并严格保留原启用/停用状态与本地配置/存储。
   */
  async syncOfficialBuiltins(): Promise<string[]> {
    const updated: string[] = [];
    const byId = new Map(OFFICIAL_PLUGIN_BUNDLES.map((b) => [b.manifest.id, b]));
    for (const installed of this.opts.kernel.list()) {
      if (installed.source !== "official") continue;
      const bundle = byId.get(installed.id);
      if (!bundle) continue;
      if (installed.sha256 === bundle.entry.sha256 && installed.manifest.version === bundle.manifest.version) {
        continue;
      }
      // 仅当磁盘源码仍与上次官方安装摘要一致时自动平滑升级，避免覆盖用户手工改动
      try {
        if (installed.sha256) {
          const diskFiles = this.opts.kernel.readPluginFiles(installed.id);
          if (computeFilesSha256(diskFiles) !== installed.sha256) continue;
        }
      } catch {
        continue;
      }
      const wasEnabled = installed.enabled;
      const res = await this.install(bundle.manifest.id, { approvePermissions: true }).catch(() => ({ ok: false }));
      if (res.ok) {
        if (!wasEnabled) {
          await this.opts.kernel.setEnabled(installed.id, false).catch(() => {});
        }
        updated.push(installed.id);
      }
    }
    return updated;
  }
}
