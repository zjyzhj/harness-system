/**
 * G23 主动生态适配引擎 — 外部 AI 工具自动发现、一键脱敏导入、运行环境预检与跨生态包解析器
 *
 * 覆盖：
 * 1. 自动发现本机 Cursor / Claude Desktop / Claude Code / Windsurf / Codex / VS Code / Antigravity 的 MCP 与 Skills/Rules
 * 2. 一键脱敏导入：自动识别敏感 env/headers，抽离写入 macOS 钥匙串并替换为 {{secret:KEY}}
 * 3. MCP 运行环境预检：node / npx / uv / uvx / python3 / docker / bun 探测与缺失修复指引
 * 4. 跨生态插件包原生解析：Claude Code Plugin (.claude-plugin/plugin.json + .mcp.json + skills/)、Cursor Rules (.mdc)、AGENTS.md、DSH/Cordis 源码直跑探测
 * 5. 双向互操作：一键将 Harness Local MCP 安全合并写入 Cursor / Claude Code / Windsurf / Antigravity 配置
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import type { McpServerConfig } from "./mcp-client";

export type ExternalToolSource =
  | "cursor"
  | "claude_desktop"
  | "claude_code"
  | "windsurf"
  | "codex"
  | "vscode"
  | "antigravity";

export interface DiscoveredExternalMcp {
  uid: string;
  source: ExternalToolSource;
  sourceLabel: string;
  configPath: string;
  id: string;
  name: string;
  transport: "stdio" | "http";
  command?: string;
  args?: string[];
  url?: string;
  /** 仅暴露 key 列表与是否敏感，预览绝不泄露明文 */
  envKeys: string[];
  headerKeys: string[];
  secretKeys: string[];
  alreadyImported?: boolean;
  /** 内部导入时使用（IPC 层会先剥离，不直接暴露明文给 UI） */
  _rawEnv?: Record<string, string>;
  _rawHeaders?: Record<string, string>;
}

export interface DiscoveredExternalSkill {
  uid: string;
  source: ExternalToolSource;
  sourceLabel: string;
  filePath: string;
  key: string;
  name: string;
  description: string;
  kind: "skill_md" | "cursor_mdc" | "agents_md";
  alreadyImported?: boolean;
}

export interface LocalEcosystemDiscovery {
  scannedAt: number;
  sources: Array<{
    source: ExternalToolSource;
    label: string;
    found: boolean;
    mcpCount: number;
    skillCount: number;
    paths: string[];
  }>;
  mcps: DiscoveredExternalMcp[];
  skills: DiscoveredExternalSkill[];
}

export interface RuntimeCheckItem {
  bin: "node" | "npx" | "uv" | "uvx" | "python3" | "docker" | "bun";
  label: string;
  available: boolean;
  path?: string;
  version?: string;
  installHint: string;
}

export interface McpPreflightResult {
  ok: boolean;
  missingBin?: string;
  hint?: string;
  installCmd?: string;
  warnings: string[];
}

export interface ParsedExternalPackage {
  kind: "claude_code_plugin" | "cursor_rules" | "dsh_cordis" | "agents_md" | "mcp_bundle" | "unknown";
  name: string;
  description: string;
  version?: string;
  mcps: Array<{
    id: string;
    name: string;
    command?: string;
    args?: string[];
    url?: string;
    headers?: Record<string, string>;
    env?: Record<string, string>;
  }>;
  skills: Array<{ key: string; name: string; markdown: string }>;
  /** 若可直接在 DSH/Cordis Worker 垫片里零转译运行，给出入口代码 */
  dshShimEntry?: {
    filename: string;
    code: string;
    needsNetwork: boolean;
    needsStorage: boolean;
  };
  notes: string[];
}

const SECRET_KEY_RE = /(token|secret|key|password|passwd|auth|bearer|credential|cookie|apikey|api_key)/i;

function slugId(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/^@/, "")
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 44) || "ext"
  );
}

function isSecretKey(k: string, val?: string): boolean {
  if (val && /^\{\{secret:[^}]+\}\}$/.test(val.trim())) return false;
  return SECRET_KEY_RE.test(k);
}

function readJsonSafe(filePath: string): any | null {
  try {
    if (!existsSync(filePath)) return null;
    const raw = readFileSync(filePath, "utf8");
    // 轻量兼容带 // 注释与尾逗号的 JSONC（VS Code / Cursor 常用）
    const cleaned = raw
      .replace(/^\uFEFF/, "")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:\\])\/\/.*$/gm, "$1")
      .replace(/,\s*([}\]])/g, "$1");
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

/** 轻量解析 Codex ~/.codex/config.toml 里的 [mcp_servers.<name>] 段 */
export function parseCodexTomlMcps(tomlText: string): Record<string, any> {
  const result: Record<string, any> = {};
  let current: string | null = null;
  let inEnv = false;

  for (const rawLine of tomlText.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const secMatch = line.match(/^\[mcp_servers\.([^\].]+)(?:\.(env|headers))?\]$/);
    if (secMatch) {
      current = secMatch[1]!.replace(/^["']|["']$/g, "").trim();
      inEnv = secMatch[2] === "env";
      if (!result[current]) result[current] = {};
      if (inEnv && !result[current].env) result[current].env = {};
      if (secMatch[2] === "headers" && !result[current].headers) result[current].headers = {};
      continue;
    }
    if (line.startsWith("[")) {
      current = null;
      inEnv = false;
      continue;
    }
    if (!current) continue;
    const kv = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/);
    if (!kv) continue;
    const key = kv[1]!;
    const rawVal = kv[2]!.trim();

    let parsed: any = rawVal;
    if ((rawVal.startsWith('"') && rawVal.endsWith('"')) || (rawVal.startsWith("'") && rawVal.endsWith("'"))) {
      parsed = rawVal.slice(1, -1);
    } else if (rawVal.startsWith("[") && rawVal.endsWith("]")) {
      try {
        parsed = JSON.parse(rawVal.replace(/'/g, '"'));
      } catch {
        parsed = rawVal
          .slice(1, -1)
          .split(",")
          .map((s) => s.trim().replace(/^["']|["']$/g, ""))
          .filter(Boolean);
      }
    } else if (rawVal === "true") parsed = true;
    else if (rawVal === "false") parsed = false;

    if (inEnv) {
      result[current].env[key] = String(parsed);
    } else {
      result[current][key] = parsed;
    }
  }
  return result;
}

function extractMcpMap(
  mapObj: Record<string, any> | undefined,
  source: ExternalToolSource,
  sourceLabel: string,
  configPath: string,
): DiscoveredExternalMcp[] {
  if (!mapObj || typeof mapObj !== "object") return [];
  const out: DiscoveredExternalMcp[] = [];
  for (const [rawName, cfg] of Object.entries(mapObj)) {
    if (!cfg || typeof cfg !== "object") continue;
    // 跳过 Harness 自己反向注册进去的本地服务，避免循环自连
    if (/harness[-_]?bot/i.test(rawName)) continue;
    const url = typeof cfg.url === "string" ? cfg.url : typeof cfg.serverUrl === "string" ? cfg.serverUrl : undefined;
    const command = typeof cfg.command === "string" ? cfg.command : undefined;
    if (!url && !command) continue;

    const envObj: Record<string, string> = {};
    if (cfg.env && typeof cfg.env === "object") {
      for (const [k, v] of Object.entries(cfg.env)) {
        if (v !== undefined && v !== null) envObj[k] = String(v);
      }
    }
    const headersObj: Record<string, string> = {};
    if (cfg.headers && typeof cfg.headers === "object") {
      for (const [k, v] of Object.entries(cfg.headers)) {
        if (v !== undefined && v !== null) headersObj[k] = String(v);
      }
    }
    const secretKeys = [
      ...Object.entries(envObj)
        .filter(([k, v]) => isSecretKey(k, v))
        .map(([k]) => k),
      ...Object.entries(headersObj)
        .filter(([k, v]) => isSecretKey(k, v))
        .map(([k]) => k),
    ];

    const id = `ext-${slugId(rawName)}`;
    out.push({
      uid: `${source}:${rawName}`,
      source,
      sourceLabel,
      configPath,
      id,
      name: rawName,
      transport: url ? "http" : "stdio",
      command,
      args: Array.isArray(cfg.args) ? cfg.args.map(String) : undefined,
      url,
      envKeys: Object.keys(envObj),
      headerKeys: Object.keys(headersObj),
      secretKeys: [...new Set(secretKeys)],
      _rawEnv: Object.keys(envObj).length ? envObj : undefined,
      _rawHeaders: Object.keys(headersObj).length ? headersObj : undefined,
    });
  }
  return out;
}

function scanSkillMarkdownDir(
  dirPath: string,
  source: ExternalToolSource,
  sourceLabel: string,
): DiscoveredExternalSkill[] {
  if (!existsSync(dirPath)) return [];
  const out: DiscoveredExternalSkill[] = [];
  let entries: string[] = [];
  try {
    entries = readdirSync(dirPath);
  } catch {
    return [];
  }
  for (const name of entries.slice(0, 80)) {
    const full = join(dirPath, name);
    try {
      const st = statSync(full);
      if (st.isDirectory()) {
        const skillFile = join(full, "SKILL.md");
        if (existsSync(skillFile)) {
          const text = readFileSync(skillFile, "utf8");
          const desc =
            text.match(/^description:\s*["']?(.+?)["']?\s*$/m)?.[1]?.trim() ||
            text.replace(/^---[\s\S]*?---/, "").trim().split("\n")[0]?.slice(0, 120) ||
            `${sourceLabel} 技能`;
          const key = slugId(name);
          out.push({
            uid: `${source}:skill:${key}`,
            source,
            sourceLabel,
            filePath: skillFile,
            key,
            name,
            description: desc,
            kind: "skill_md",
          });
        }
      } else if (name.endsWith(".mdc") || name.endsWith(".md")) {
        const text = readFileSync(full, "utf8");
        const base = name.replace(/\.(mdc|md)$/i, "");
        const desc =
          text.match(/^description:\s*["']?(.+?)["']?\s*$/m)?.[1]?.trim() ||
          `${sourceLabel} 规则 (${name})`;
        const key = slugId(`${source}-${base}`);
        out.push({
          uid: `${source}:rule:${key}`,
          source,
          sourceLabel,
          filePath: full,
          key,
          name: base,
          description: desc,
          kind: name.endsWith(".mdc") ? "cursor_mdc" : "skill_md",
        });
      }
    } catch {
      /* ignore unreadable item */
    }
  }
  return out;
}

/** 扫描本机主流外部 AI 工具配置，发现可一键导入的 MCP & Skills/Rules */
export function discoverLocalEcosystem(opts?: {
  userHome?: string;
  installedMcpIds?: Set<string>;
  installedSkillKeys?: Set<string>;
  stripRawSecrets?: boolean;
}): LocalEcosystemDiscovery {
  const h = opts?.userHome ?? homedir();
  const existingMcp = opts?.installedMcpIds ?? new Set<string>();
  const existingSkill = opts?.installedSkillKeys ?? new Set<string>();

  const definitions: Array<{
    source: ExternalToolSource;
    label: string;
    mcpFiles: string[];
    skillDirs: string[];
  }> = [
    {
      source: "cursor",
      label: "Cursor",
      mcpFiles: [join(h, ".cursor", "mcp.json")],
      skillDirs: [join(h, ".cursor", "rules"), join(h, ".cursor", "skills")],
    },
    {
      source: "claude_desktop",
      label: "Claude Desktop",
      mcpFiles: [join(h, "Library", "Application Support", "Claude", "claude_desktop_config.json")],
      skillDirs: [],
    },
    {
      source: "claude_code",
      label: "Claude Code",
      mcpFiles: [join(h, ".claude.json"), join(h, ".claude", "settings.json")],
      skillDirs: [join(h, ".claude", "skills")],
    },
    {
      source: "windsurf",
      label: "Windsurf",
      mcpFiles: [join(h, ".codeium", "windsurf", "mcp_config.json")],
      skillDirs: [join(h, ".codeium", "windsurf", "memories")],
    },
    {
      source: "codex",
      label: "Codex CLI",
      mcpFiles: [join(h, ".codex", "config.toml")],
      skillDirs: [join(h, ".codex", "skills")],
    },
    {
      source: "vscode",
      label: "VS Code",
      mcpFiles: [join(h, "Library", "Application Support", "Code", "User", "mcp.json")],
      skillDirs: [],
    },
    {
      source: "antigravity",
      label: "Antigravity / Gemini",
      mcpFiles: [join(h, ".gemini", "antigravity", "mcp_config.json"), join(h, ".gemini", "settings.json")],
      skillDirs: [join(h, ".agents", "skills")],
    },
  ];

  const allMcps: DiscoveredExternalMcp[] = [];
  const allSkills: DiscoveredExternalSkill[] = [];
  const sources: LocalEcosystemDiscovery["sources"] = [];

  for (const def of definitions) {
    const foundPaths: string[] = [];
    const srcMcps: DiscoveredExternalMcp[] = [];
    const srcSkills: DiscoveredExternalSkill[] = [];

    for (const file of def.mcpFiles) {
      if (!existsSync(file)) continue;
      foundPaths.push(file);
      if (file.endsWith(".toml")) {
        try {
          const parsed = parseCodexTomlMcps(readFileSync(file, "utf8"));
          srcMcps.push(...extractMcpMap(parsed, def.source, def.label, file));
        } catch {
          /* ignore */
        }
      } else {
        const json = readJsonSafe(file);
        if (!json) continue;
        // 支持 mcpServers / servers（VS Code）/ projects.*.mcpServers（Claude Code）
        srcMcps.push(...extractMcpMap(json.mcpServers ?? json.servers, def.source, def.label, file));
        if (json.projects && typeof json.projects === "object") {
          for (const proj of Object.values(json.projects) as any[]) {
            if (proj?.mcpServers) {
              srcMcps.push(...extractMcpMap(proj.mcpServers, def.source, def.label, file));
            }
          }
        }
      }
    }

    for (const dir of def.skillDirs) {
      if (!existsSync(dir)) continue;
      foundPaths.push(dir);
      srcSkills.push(...scanSkillMarkdownDir(dir, def.source, def.label));
    }

    // 单源内按 name 去重
    const seenM = new Set<string>();
    const dedupMcps = srcMcps.filter((m) => {
      if (seenM.has(m.name)) return false;
      seenM.add(m.name);
      return true;
    });
    const seenS = new Set<string>();
    const dedupSkills = srcSkills.filter((s) => {
      if (seenS.has(s.key)) return false;
      seenS.add(s.key);
      return true;
    });

    for (const m of dedupMcps) {
      m.alreadyImported = existingMcp.has(m.id) || existingMcp.has(m.name);
      if (opts?.stripRawSecrets) {
        delete m._rawEnv;
        delete m._rawHeaders;
      }
      allMcps.push(m);
    }
    for (const sk of dedupSkills) {
      sk.alreadyImported = existingSkill.has(sk.key);
      allSkills.push(sk);
    }

    sources.push({
      source: def.source,
      label: def.label,
      found: foundPaths.length > 0,
      mcpCount: dedupMcps.length,
      skillCount: dedupSkills.length,
      paths: foundPaths,
    });
  }

  return {
    scannedAt: Date.now(),
    sources,
    mcps: allMcps,
    skills: allSkills,
  };
}

/** 将外部 MCP 配置安全脱敏为 Harness McpServerConfig + Keychain 待保存密钥列表 */
export function sanitizeExternalMcpForImport(item: DiscoveredExternalMcp): {
  config: McpServerConfig;
  secretsToSave: Array<{ key: string; value: string; label: string }>;
} {
  const secretsToSave: Array<{ key: string; value: string; label: string }> = [];
  const env: Record<string, string> = {};
  const headers: Record<string, string> = {};

  if (item._rawEnv) {
    for (const [k, v] of Object.entries(item._rawEnv)) {
      const trimmed = String(v ?? "").trim();
      if (!trimmed) continue;
      if (isSecretKey(k, trimmed)) {
        const secKey = `MCP_${slugId(item.name).toUpperCase().replace(/-/g, "_")}_${k.replace(/[^A-Za-z0-9_]/g, "_")}`;
        secretsToSave.push({ key: secKey, value: trimmed, label: `${item.name} · ${k}` });
        env[k] = `{{secret:${secKey}}}`;
      } else {
        env[k] = trimmed;
      }
    }
  }

  if (item._rawHeaders) {
    for (const [k, v] of Object.entries(item._rawHeaders)) {
      const trimmed = String(v ?? "").trim();
      if (!trimmed) continue;
      if (isSecretKey(k, trimmed)) {
        const secKey = `MCP_${slugId(item.name).toUpperCase().replace(/-/g, "_")}_${k.replace(/[^A-Za-z0-9_]/g, "_").toUpperCase()}`;
        secretsToSave.push({ key: secKey, value: trimmed, label: `${item.name} · ${k}` });
        headers[k] = `{{secret:${secKey}}}`;
      } else {
        headers[k] = trimmed;
      }
    }
  }

  const config: McpServerConfig = {
    id: item.id,
    name: item.name,
    enabled: true,
    ...(item.url
      ? {
          url: item.url,
          ...(Object.keys(headers).length ? { headers } : {}),
        }
      : {
          command: item.command,
          args: item.args ?? [],
          ...(Object.keys(env).length ? { env } : {}),
        }),
  };

  return { config, secretsToSave };
}

/** 将外部 SKILL.md / Cursor .mdc / AGENTS.md 转换为标准 Harness SKILL.md 正文 */
export function convertExternalSkillFileToMarkdown(filePath: string, fallbackName: string): string {
  const raw = readFileSync(filePath, "utf8").trim();
  if (raw.startsWith("---")) return raw;
  const desc = raw.split(/\r?\n/).find((l) => l.trim() && !l.startsWith("#"))?.trim().slice(0, 120) || `从 ${basename(filePath)} 导入的规则与技能`;
  return `---\nname: ${fallbackName}\ndescription: ${desc.replace(/:/g, "：")}\n---\n\n${raw}`;
}

// ==================== MCP 运行环境预检 ====================

function findBinaryInPath(bin: string): string | undefined {
  const h = homedir();
  const dirs = [
    join(h, ".local", "bin"),
    join(h, ".bun", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    ...(process.env.PATH ?? "").split(delimiter),
  ];
  for (const d of dirs) {
    if (!d) continue;
    const candidate = join(d, bin);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

function readBinVersion(binPath: string): string | undefined {
  try {
    const out = execFileSync(binPath, ["--version"], {
      timeout: 2500,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });
    return out.trim().split(/\r?\n/)[0]?.slice(0, 48);
  } catch {
    return undefined;
  }
}

export function detectMcpRuntimes(): RuntimeCheckItem[] {
  const specs: Array<{ bin: RuntimeCheckItem["bin"]; label: string; installHint: string }> = [
    { bin: "node", label: "Node.js", installHint: "brew install node" },
    { bin: "npx", label: "npx (npm MCP 必备)", installHint: "brew install node" },
    { bin: "uvx", label: "uvx (Python MCP 必备)", installHint: "brew install uv" },
    { bin: "uv", label: "uv", installHint: "brew install uv" },
    { bin: "python3", label: "Python 3", installHint: "brew install python" },
    { bin: "docker", label: "Docker (OCI MCP)", installHint: "brew install --cask docker" },
    { bin: "bun", label: "Bun", installHint: "curl -fsSL https://bun.sh/install | bash" },
  ];

  return specs.map((s) => {
    const binPath = findBinaryInPath(s.bin);
    return {
      bin: s.bin,
      label: s.label,
      available: Boolean(binPath),
      path: binPath,
      version: binPath ? readBinVersion(binPath) : undefined,
      installHint: s.installHint,
    };
  });
}

export function preflightMcpServer(
  input: { command?: string; args?: string[]; url?: string; env?: Record<string, string> },
  runtimes?: RuntimeCheckItem[],
): McpPreflightResult {
  const warnings: string[] = [];
  if (input.url) {
    try {
      const u = new URL(input.url);
      if (!/^https?:$/.test(u.protocol)) {
        return { ok: false, hint: `远程 MCP URL 必须以 http:// 或 https:// 开头`, warnings };
      }
    } catch {
      return { ok: false, hint: `远程 MCP URL 格式无效: ${input.url}`, warnings };
    }
    return { ok: true, warnings };
  }

  const cmd = String(input.command || "").trim();
  if (!cmd) return { ok: false, hint: "缺少 stdio 启动命令 (command)", warnings };

  const checks = runtimes ?? detectMcpRuntimes();
  const baseBin = basename(cmd);
  const known = checks.find((c) => c.bin === baseBin);
  if (known) {
    if (!known.available) {
      return {
        ok: false,
        missingBin: known.bin,
        hint: `本机未检测到 ${known.label}（${known.bin}），请先安装后再连接该 MCP`,
        installCmd: known.installHint,
        warnings,
      };
    }
    return { ok: true, warnings };
  }

  if (!cmd.startsWith("/") && !findBinaryInPath(cmd)) {
    return {
      ok: false,
      missingBin: cmd,
      hint: `本机 PATH 中未找到命令「${cmd}」`,
      warnings,
    };
  }
  if (cmd.startsWith("/") && !existsSync(cmd)) {
    return {
      ok: false,
      missingBin: cmd,
      hint: `指定的可执行文件不存在：${cmd}`,
      warnings,
    };
  }
  return { ok: true, warnings };
}

// ==================== 跨生态插件包原生解析器（Claude Code / Cursor / DSH / AGENTS.md） ====================

/** 判断源码是否符合标准 DSH / Cordis 垫片直跑特征（可零转译直接运行在 Harness Worker 沙箱内） */
export function detectDshCordisShimCandidate(files: Record<string, string>): ParsedExternalPackage["dshShimEntry"] | undefined {
  const entryCandidates = ["src/index.ts", "index.ts", "src/index.mjs", "index.mjs", "src/index.js", "index.js"];
  for (const rel of entryCandidates) {
    const code = files[rel];
    if (!code) continue;
    // 排除依赖原生 C++ / child_process / 外部未安装第三方 npm 包的复杂源码（仅允许无外部 import 或仅 import node:* / cordis / @deepseek-ai/*）
    const imports = [...code.matchAll(/^\s*import\s+[\s\S]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]!);
    const hasUnsupportedImport = imports.some(
      (spec) =>
        !spec.startsWith("node:") &&
        !spec.startsWith(".") &&
        !/^(cordis|@deepseek-ai\/|koishi|schemastery)/.test(spec),
    );
    if (hasUnsupportedImport) continue;
    if (/\b(child_process|fs|node:fs|eval|Function)\b/.test(code)) continue;

    const looksCordis =
      /export\s+(?:async\s+)?function\s+apply\s*\(/.test(code) ||
      /export\s+default\s+(?:async\s+)?function\s*(?:apply)?\s*\(/.test(code) ||
      /\bctx\.(tool|command|on|inject|effect)\s*\(/.test(code);
    if (!looksCordis) continue;

    // 自动改写 cordis / @deepseek-ai/* / schemastery 的顶层 import 为 Worker 全局注入的 __harnessCordisShim
    const rewritten = code
      .replace(/^\s*import\s+type\s+[\s\S]*?;\s*$/gm, "")
      .replace(
        /^\s*import\s+\{([^}]+)\}\s+from\s+["'](?:cordis|@deepseek-ai\/[^"']+|koishi|schemastery)["'];?\s*$/gm,
        "const {$1} = globalThis.__harnessCordisShim;",
      )
      .replace(
        /^\s*import\s+(\w+)\s+from\s+["'](?:cordis|@deepseek-ai\/[^"']+|koishi|schemastery)["'];?\s*$/gm,
        "const $1 = globalThis.__harnessCordisShim.default;",
      );

    return {
      filename: rel,
      code: rewritten,
      needsNetwork: /\b(ctx\.http|fetch\s*\()/.test(code),
      needsStorage: /\b(ctx\.storage|ctx\.database|ctx\.model)/.test(code),
    };
  }
  return undefined;
}

/** 解析本地目录或远程文件集中的跨生态插件包（Claude Code Plugin / Cursor Rules / AGENTS.md / DSH Cordis） */
export function parseExternalPluginFiles(
  files: Record<string, string>,
  fallbackName = "external-package",
): ParsedExternalPackage {
  const mcps: ParsedExternalPackage["mcps"] = [];
  const skills: ParsedExternalPackage["skills"] = [];
  const notes: string[] = [];

  let kind: ParsedExternalPackage["kind"] = "unknown";
  let name = fallbackName;
  let description = "";
  let version: string | undefined;

  // 1. Claude Code Plugin (.claude-plugin/plugin.json or marketplace.json)
  const claudeManifestRaw = files[".claude-plugin/plugin.json"] || files["claude-plugin.json"];
  if (claudeManifestRaw) {
    try {
      const m = JSON.parse(claudeManifestRaw);
      kind = "claude_code_plugin";
      name = String(m.name || fallbackName);
      description = String(m.description || "Claude Code 生态插件包");
      version = m.version ? String(m.version) : undefined;
      notes.push("识别为 Claude Code 插件包（自动挂载内嵌 MCP 与 Skills）");
      if (m.mcpServers && typeof m.mcpServers === "object") {
        for (const [k, v] of Object.entries(m.mcpServers as Record<string, any>)) {
          if (v?.command || v?.url) {
            mcps.push({ id: `cc-${slugId(k)}`, name: k, command: v.command, args: v.args, url: v.url, env: v.env, headers: v.headers });
          }
        }
      }
    } catch {
      /* ignore invalid json */
    }
  }

  // 2. 内嵌 .mcp.json / mcp.json
  const mcpJsonRaw = files[".mcp.json"] || files["mcp.json"];
  if (mcpJsonRaw) {
    try {
      const m = JSON.parse(mcpJsonRaw);
      const map = m.mcpServers ?? m.servers ?? m;
      if (map && typeof map === "object") {
        for (const [k, v] of Object.entries(map as Record<string, any>)) {
          if (v && typeof v === "object" && (v.command || v.url)) {
            if (!mcps.some((x) => x.name === k)) {
              mcps.push({ id: `pkg-${slugId(k)}`, name: k, command: v.command, args: v.args, url: v.url, env: v.env, headers: v.headers });
            }
          }
        }
        if (kind === "unknown" && mcps.length) {
          kind = "mcp_bundle";
          notes.push(`识别为 MCP 组合配置（含 ${mcps.length} 个服务）`);
        }
      }
    } catch {
      /* ignore */
    }
  }

  // 3. Skills / Cursor .mdc / AGENTS.md
  for (const [relPath, content] of Object.entries(files)) {
    const norm = relPath.replace(/\\/g, "/");
    if (norm === "SKILL.md" || norm.endsWith("/SKILL.md")) {
      const folder = norm === "SKILL.md" ? fallbackName : basename(dirname(norm));
      const key = slugId(folder);
      const md = content.trim().startsWith("---")
        ? content
        : `---\nname: ${folder}\ndescription: 从 ${fallbackName} 导入的技能\n---\n\n${content}`;
      skills.push({ key, name: folder, markdown: md });
    } else if (norm.endsWith(".mdc") || norm === ".cursorrules") {
      if (kind === "unknown") kind = "cursor_rules";
      const base = basename(norm).replace(/\.mdc$/i, "") || fallbackName;
      const key = slugId(`cursor-${base}`);
      const md = content.trim().startsWith("---")
        ? content
        : `---\nname: ${base}\ndescription: Cursor 规则导入 (${norm})\n---\n\n${content}`;
      skills.push({ key, name: base, markdown: md });
    } else if (norm === "AGENTS.md" || norm === "CLAUDE.md") {
      if (kind === "unknown") kind = "agents_md";
      const key = slugId(`${fallbackName}-${norm.replace(/\.md$/i, "").toLowerCase()}`);
      skills.push({
        key,
        name: `${fallbackName} (${norm})`,
        markdown: `---\nname: ${fallbackName}\ndescription: 从 ${norm} 导入的智能体协作规范\n---\n\n${content}`,
      });
    }
  }

  // 4. DSH / Cordis 运行时垫片直跑检测
  const dshShimEntry = detectDshCordisShimCandidate(files);
  if (dshShimEntry) {
    if (kind === "unknown") kind = "dsh_cordis";
    notes.push(`检测到标准 DSH/Cordis 入口（${dshShimEntry.filename}），可免 AI 转译直接在 Worker 沙箱垫片中零改代码运行`);
  }

  if (!description) {
    if (files["package.json"]) {
      try {
        const pj = JSON.parse(files["package.json"]);
        if (pj.description) description = String(pj.description);
        if (pj.name && name === fallbackName) name = String(pj.name);
        if (pj.version && !version) version = String(pj.version);
      } catch {
        /* ignore */
      }
    }
    if (!description) description = notes[0] || `从外部生态导入的扩展包 (${name})`;
  }

  return { kind, name, description, version, mcps, skills, dshShimEntry, notes };
}

/** 读取本地目录中的跨生态插件包文件（安全深度 3 层，单文件上限 32KB） */
export function readLocalExternalPackageDir(dirPath: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (cur: string, relBase: string, depth: number) => {
    if (depth > 3) return;
    let items: string[] = [];
    try {
      items = readdirSync(cur);
    } catch {
      return;
    }
    for (const item of items) {
      if (item === "node_modules" || item === ".git" || item === "dist") continue;
      const full = join(cur, item);
      const rel = relBase ? `${relBase}/${item}` : item;
      try {
        const st = statSync(full);
        if (st.isDirectory()) {
          walk(full, rel, depth + 1);
        } else if (st.size <= 64_000 && /\.(json|md|mdc|ts|js|mjs|yaml|yml|cursorrules)$/i.test(item)) {
          files[rel] = readFileSync(full, "utf8").slice(0, 32_000);
        }
      } catch {
        /* ignore */
      }
    }
  };
  walk(dirPath, "", 0);
  return files;
}

// ==================== 双向互操作：一键把 Harness Local MCP 写入外部 AI 工具 ====================

export type ExternalMcpWriteTarget = "cursor" | "claude_code" | "claude_desktop" | "windsurf" | "antigravity" | "vscode";

export function writeHarnessMcpToExternalClient(opts: {
  target: ExternalMcpWriteTarget;
  endpointUrl: string;
  token: string;
  userHome?: string;
}): { ok: boolean; path: string; backupPath?: string; message: string } {
  const h = opts.userHome ?? homedir();
  const pathMap: Record<ExternalMcpWriteTarget, { file: string; rootKey: "mcpServers" | "servers"; label: string }> = {
    cursor: { file: join(h, ".cursor", "mcp.json"), rootKey: "mcpServers", label: "Cursor" },
    claude_code: { file: join(h, ".claude.json"), rootKey: "mcpServers", label: "Claude Code" },
    claude_desktop: {
      file: join(h, "Library", "Application Support", "Claude", "claude_desktop_config.json"),
      rootKey: "mcpServers",
      label: "Claude Desktop",
    },
    windsurf: { file: join(h, ".codeium", "windsurf", "mcp_config.json"), rootKey: "mcpServers", label: "Windsurf" },
    antigravity: { file: join(h, ".gemini", "antigravity", "mcp_config.json"), rootKey: "mcpServers", label: "Antigravity" },
    vscode: { file: join(h, "Library", "Application Support", "Code", "User", "mcp.json"), rootKey: "servers", label: "VS Code" },
  };

  const info = pathMap[opts.target];
  mkdirSync(dirname(info.file), { recursive: true });

  let backupPath: string | undefined;
  let existing: Record<string, any> = {};
  if (existsSync(info.file)) {
    const parsed = readJsonSafe(info.file);
    if (!parsed || typeof parsed !== "object") {
      throw new Error(`${info.label} 配置文件格式损坏，为避免覆盖已取消写入：${info.file}`);
    }
    existing = parsed;
    backupPath = `${info.file}.harness-bak`;
    try {
      copyFileSync(info.file, backupPath);
    } catch {
      backupPath = undefined;
    }
  }

  const servers = { ...(existing[info.rootKey] ?? {}) };
  servers["harness-bot"] =
    info.rootKey === "servers"
      ? {
          type: "http",
          url: opts.endpointUrl,
          headers: { Authorization: `Bearer ${opts.token}` },
        }
      : {
          url: opts.endpointUrl,
          headers: { Authorization: `Bearer ${opts.token}` },
        };

  const next = { ...existing, [info.rootKey]: servers };
  writeFileSync(info.file, JSON.stringify(next, null, 2) + "\n", "utf8");
  return {
    ok: true,
    path: info.file,
    backupPath,
    message: `已安全写入 ${info.label} 配置（保留全部原有 MCP，备份于 .harness-bak）`,
  };
}
