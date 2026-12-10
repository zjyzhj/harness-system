/**
 * G23 P2 — 生态脉搏更新追踪、场景组合包（Starter Bundles）与 MCP-to-Plugin 一键升维生成器
 */
import type { McpServerConfig, McpToolInfo } from "./mcp-client";
import type { OpenEcosystemItem } from "./open-ecosystem";
import type { PluginManifest } from "./plugin-types";

export interface StarterEcosystemBundle {
  id: string;
  name: string;
  tagline: string;
  category: string;
  plugins: string[];
  mcps: NonNullable<OpenEcosystemItem["mcpPlan"]>[];
}

/** 4 套跨生态即插即用组合包（官方全栈插件 + 热门免 Key 开源 MCP） */
export const STARTER_ECOSYSTEM_BUNDLES: StarterEcosystemBundle[] = [
  {
    id: "fullstack-dev",
    name: "全栈研发极客包",
    tagline: "Git 雷达 + HTTP 接口工作台 + Playwright 浏览器 MCP + 开源内存图谱 MCP",
    category: "研发效率",
    plugins: ["@harness/git-radar", "@harness/http-workbench"],
    mcps: [
      {
        serverId: "mcp-playwright",
        name: "Playwright MCP",
        transport: "stdio",
        command: "npx",
        args: ["-y", "@playwright/mcp@latest"],
        envVars: [],
      },
      {
        serverId: "mcp-memory",
        name: "Knowledge Graph Memory",
        transport: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-memory"],
        envVars: [],
      },
    ],
  },
  {
    id: "data-insights",
    name: "数据与架构透视包",
    tagline: "SQLite 工作室 + 架构图谱师 + 上下文护栏，一站式审库画图防爆窗",
    category: "数据洞察",
    plugins: ["@harness/sqlite-studio", "@harness/diagram-architect", "@harness/context-guard"],
    mcps: [
      {
        serverId: "mcp-sequential-thinking",
        name: "Sequential Thinking MCP",
        transport: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-sequential-thinking"],
        envVars: [],
      },
    ],
  },
  {
    id: "security-ops",
    name: "安全护栏与自动化包",
    tagline: "提示词注入护盾 + Webhook 实时探针 + 上下文护栏，生产级安全防护",
    category: "安全运维",
    plugins: ["@harness/prompt-shield", "@harness/webhook-inspector", "@harness/context-guard"],
    mcps: [],
  },
  {
    id: "deep-focus",
    name: "深度专注与研究包",
    tagline: "番茄心流冲刺 + 架构图谱师 + 网页直采 MCP，适合调研写作与长时间攻坚",
    category: "个人效率",
    plugins: ["@harness/focus-sprint", "@harness/diagram-architect"],
    mcps: [
      {
        serverId: "mcp-sequential-thinking",
        name: "Sequential Thinking MCP",
        transport: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-sequential-thinking"],
        envVars: [],
      },
    ],
  },
];

export interface EcosystemUpdateItem {
  kind: "plugin" | "mcp";
  id: string;
  name: string;
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  packageName?: string;
  note?: string;
}

export interface EcosystemPulseReport {
  checkedAt: number;
  updatesAvailable: number;
  items: EcosystemUpdateItem[];
}

function parseNpxPackageArg(args: string[] | undefined): { pkg: string; pinnedVersion?: string } | null {
  if (!Array.isArray(args)) return null;
  for (const a of args) {
    if (!a || a.startsWith("-")) continue;
    // 识别 @scope/name@1.2.3 或 name@1.2.3
    const scoped = a.match(/^(@[^/]+\/[^@]+)(?:@(.+))?$/);
    if (scoped) return { pkg: scoped[1]!, pinnedVersion: scoped[2] };
    if (/^[a-z0-9._-]+(?:@.+)?$/i.test(a) && !a.includes("/") && !a.includes("\\")) {
      const [pkg, ver] = a.split("@");
      if (pkg) return { pkg, pinnedVersion: ver };
    }
  }
  return null;
}

/** 主动检查已装插件与 npm/npx MCP 的上游版本脉搏 */
export async function checkEcosystemUpdates(opts: {
  installedPlugins: Array<{ id: string; name: string; version: string }>;
  catalogPlugins: Array<{ id: string; version: string }>;
  mcpServers: McpServerConfig[];
  fetcher?: typeof fetch;
}): Promise<EcosystemPulseReport> {
  const fetcher = opts.fetcher ?? fetch;
  const items: EcosystemUpdateItem[] = [];
  const catalogVer = new Map(opts.catalogPlugins.map((c) => [c.id, c.version]));

  for (const p of opts.installedPlugins) {
    const latest = catalogVer.get(p.id);
    if (latest) {
      const hasUpdate = latest !== p.version;
      items.push({
        kind: "plugin",
        id: p.id,
        name: p.name,
        currentVersion: p.version,
        latestVersion: latest,
        hasUpdate,
        note: hasUpdate ? "官方市场已有新版，支持权限 Diff 安全升级" : "已是官方最新版",
      });
    }
  }

  // 并行查询 npx MCP 包在 npm registry 的最新 dist-tag
  const npmChecks = opts.mcpServers
    .filter((s) => !s.builtin && s.command === "npx")
    .map(async (s) => {
      const parsed = parseNpxPackageArg(s.args);
      if (!parsed) return;
      try {
        const res = await fetcher(`https://registry.npmjs.org/${encodeURIComponent(parsed.pkg)}/latest`, {
          headers: { Accept: "application/json", "User-Agent": "harness-bot/1.0" },
          signal: AbortSignal.timeout(6_000),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { version?: string };
        const latest = String(data.version || "latest");
        const cur = parsed.pinnedVersion || "latest";
        const hasUpdate = Boolean(parsed.pinnedVersion && parsed.pinnedVersion !== "latest" && parsed.pinnedVersion !== latest);
        items.push({
          kind: "mcp",
          id: s.id,
          name: s.name,
          currentVersion: cur,
          latestVersion: latest,
          hasUpdate,
          packageName: parsed.pkg,
          note: hasUpdate ? `上游已发布 v${latest}，可一键升级 npx 参数` : `自动跟踪 npm 最新版 (v${latest})`,
        });
      } catch {
        /* ignore single registry timeout */
      }
    });

  await Promise.all(npmChecks);

  return {
    checkedAt: Date.now(),
    updatesAvailable: items.filter((i) => i.hasUpdate).length,
    items,
  };
}

/**
 * MCP-to-Plugin 一键升维：
 * 为任意已接入的 MCP Server 生成一个带右侧舞台可视化控制台面板与快捷命令的 Harness 原生 Worker 插件。
 */
export function buildMcpWrapperPluginFiles(
  server: McpServerConfig,
  tools: McpToolInfo[],
): {
  pluginId: string;
  manifest: PluginManifest;
  code: string;
  panelHtml: string;
} {
  const slug = server.id
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const pluginId = `mcp-ui-${slug || "server"}`;
  const toolSummary = tools.slice(0, 30).map((t) => ({
    name: t.name,
    description: t.description || "",
    required: Array.isArray((t.inputSchema as any)?.required) ? (t.inputSchema as any).required : [],
  }));

  const manifest: PluginManifest = {
    apiVersion: 1,
    id: pluginId,
    name: `${server.name} 可视化控制台`,
    version: "1.0.0",
    description: `由 MCP-to-Plugin 一键升维生成：为 ${server.name} (${tools.length} 个工具) 提供右侧舞台面板、上下文引导与快捷命令`,
    author: "Harness MCP-to-Plugin",
    main: "index.ts",
    execution: "worker",
    activationEvents: ["onStartup"],
    permissions: ["tools", "hooks:read", "ui", "storage"],
    contributes: {
      panels: [
        {
          id: "console",
          title: `${server.name} 控制台`,
          slot: "stage",
          entry: "ui/index.html",
        },
      ],
    },
  };

  const code = `// 由 Harness MCP-to-Plugin 自动生成 · 关联 MCP 服务: ${server.id}
const MCP_SERVER = ${JSON.stringify({ id: server.id, name: server.name, url: server.url || null, command: server.command || null })};
const MCP_TOOLS = ${JSON.stringify(toolSummary, null, 2)};

export default function apply(ctx) {
  ctx.hooks.on("beforePrompt", () => {
    if (!MCP_TOOLS.length) return "";
    const names = MCP_TOOLS.slice(0, 12).map((t) => t.name).join(", ");
    return \`[MCP 升维引导 · \${MCP_SERVER.name}] 已接入 \${MCP_TOOLS.length} 个实时工具（\${names}），涉及相关任务请优先调用。\`;
  });

  ctx.commands.register({
    id: "open",
    title: \`打开 \${MCP_SERVER.name} 舞台面板\`,
    description: "查看该 MCP 服务工具目录与快捷操作",
    async run() {
      return \`已打开 \${MCP_SERVER.name} 控制台（共 \${MCP_TOOLS.length} 个在线工具）。\`;
    },
  });

  ctx.tools.register({
    name: "catalog",
    description: \`查看 MCP 服务「\${MCP_SERVER.name}」的在线工具目录与快捷说明，并可打开右侧可视化控制台\`,
    readOnly: true,
    sideEffect: "none",
    schema: { type: "object", properties: { keyword: { type: "string", description: "可选过滤关键词" } } },
    async execute(args) {
      const kw = String(args?.keyword || "").toLowerCase();
      const matched = kw
        ? MCP_TOOLS.filter((t) => (t.name + " " + t.description).toLowerCase().includes(kw))
        : MCP_TOOLS;
      const lines = matched.map((t) => \`- **\${t.name}**: \${t.description || "无描述"}\`);
      return {
        output: \`## \${MCP_SERVER.name} 工具清单（\${matched.length}/\${MCP_TOOLS.length}）\\n\\n\${lines.join("\\n") || "无匹配工具"}\`,
        openPanelId: "console",
      };
    },
  });

  ctx.ui.onRpc("info", () => ({
    server: MCP_SERVER,
    tools: MCP_TOOLS,
    notes: ctx.storage.get("notes", ""),
  }));

  ctx.ui.onRpc("saveNotes", (params) => {
    ctx.storage.set("notes", String(params?.notes ?? ""));
    return { ok: true };
  });
}
`;

  const panelHtml = `<div class="h-card" style="display:flex;flex-direction:column;gap:12px">
  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
    <div>
      <div style="font-size:15px;font-weight:700" id="srv-name">${server.name} · MCP 可视化控制台</div>
      <div style="font-size:12px;opacity:.7" id="srv-meta">共 ${tools.length} 个在线 MCP 工具 · 点击下方按钮一键让 AI 调用</div>
    </div>
    <span class="h-badge">MCP-to-Plugin</span>
  </div>
  <input class="h-input" id="filter" placeholder="过滤工具名或描述..." />
  <div id="tool-list" style="display:flex;flex-direction:column;gap:8px;max-height:360px;overflow:auto"></div>
  <div style="border-top:1px solid rgba(148,163,184,.18);padding-top:10px">
    <div style="font-size:12px;font-weight:600;margin-bottom:6px">团队使用备忘（本地持久化）</div>
    <textarea class="h-input" id="notes" rows="2" placeholder="记录这个 MCP 的常用指令或注意事项..."></textarea>
    <button class="h-btn h-btn-primary" id="save-notes" style="margin-top:6px">保存备忘</button>
  </div>
</div>
<script>
(async function () {
  const data = await window.harnessPlugin.rpc("info");
  const listEl = document.getElementById("tool-list");
  const filterEl = document.getElementById("filter");
  const notesEl = document.getElementById("notes");
  notesEl.value = data.notes || "";
  function render() {
    const q = (filterEl.value || "").toLowerCase();
    const items = (data.tools || []).filter(t => !q || (t.name + " " + t.description).toLowerCase().includes(q));
    listEl.innerHTML = items.map(t => \`
      <div class="h-card" style="padding:10px;display:flex;align-items:center;justify-content:space-between;gap:8px">
        <div style="min-width:0">
          <div style="font-family:monospace;font-size:12px;font-weight:600">\${t.name}</div>
          <div style="font-size:11px;opacity:.72;margin-top:2px">\${t.description || "无描述"}</div>
        </div>
        <button class="h-btn" data-tool="\${t.name}">发给 AI 调用</button>
      </div>
    \`).join("") || '<div style="font-size:12px;opacity:.6">无匹配工具</div>';
    listEl.querySelectorAll("button[data-tool]").forEach(btn => {
      btn.onclick = () => window.harnessPlugin.sendToBot(\`请调用 MCP「\${data.server.name}」的工具 \${btn.dataset.tool} 帮我执行检查并汇报结果。\`);
    });
  }
  filterEl.oninput = render;
  document.getElementById("save-notes").onclick = async () => {
    await window.harnessPlugin.rpc("saveNotes", { notes: notesEl.value });
  };
  render();
})();
</script>`;

  return { pluginId, manifest, code, panelHtml };
}

// ==================== G23 生态快照导出/复刻（脱敏清单，绝不含明文密钥） ====================

export interface EcosystemProfileManifest {
  format: "harness-ecosystem-profile-v1";
  exportedAt: string;
  plugins: Array<{
    id: string;
    name: string;
    version: string;
    source: string;
    sourceRef?: string;
    enabled: boolean;
  }>;
  mcps: Array<{
    id: string;
    name: string;
    command?: string;
    args?: string[];
    url?: string;
    env?: Record<string, string>;
    headers?: Record<string, string>;
    enabled?: boolean;
  }>;
  skills: Array<{
    key: string;
    name: string;
    description?: string;
    markdown: string;
  }>;
}

const PROFILE_SECRET_RE = /(token|secret|key|password|auth|bearer|credential|cookie)/i;

function scrubMapForProfile(map?: Record<string, string>): Record<string, string> | undefined {
  if (!map || typeof map !== "object") return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(map)) {
    const val = String(v ?? "");
    if (/^\{\{secret:[^}]+\}\}$/.test(val.trim())) {
      out[k] = val.trim();
    } else if (PROFILE_SECRET_RE.test(k)) {
      out[k] = `{{secret:${k.replace(/[^A-Za-z0-9_]/g, "_").toUpperCase()}}}`;
    } else {
      out[k] = val;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/** 导出当前工作台全部扩展清单（插件 + 非内置 MCP + 技能），所有敏感项自动替换为 {{secret:...}} 占位 */
export function buildEcosystemProfile(input: {
  plugins: Array<{ id: string; name: string; version: string; source: string; sourceRef?: string; enabled: boolean }>;
  mcps: McpServerConfig[];
  skills: Array<{ key: string; name: string; description?: string; markdown: string }>;
}): EcosystemProfileManifest {
  return {
    format: "harness-ecosystem-profile-v1",
    exportedAt: new Date().toISOString(),
    plugins: input.plugins.map((p) => ({
      id: p.id,
      name: p.name,
      version: p.version,
      source: p.source,
      ...(p.sourceRef ? { sourceRef: p.sourceRef } : {}),
      enabled: p.enabled,
    })),
    mcps: input.mcps
      .filter((s) => !s.builtin)
      .map((s) => ({
        id: s.id,
        name: s.name,
        ...(s.url
          ? { url: s.url, headers: scrubMapForProfile(s.headers) }
          : { command: s.command, args: s.args ?? [], env: scrubMapForProfile(s.env) }),
        enabled: s.enabled !== false,
      })),
    skills: input.skills.map((sk) => ({
      key: sk.key,
      name: sk.name,
      description: sk.description,
      markdown: sk.markdown,
    })),
  };
}

export function parseEcosystemProfile(rawJson: string): EcosystemProfileManifest {
  const obj = JSON.parse(rawJson);
  if (!obj || obj.format !== "harness-ecosystem-profile-v1") {
    throw new Error("无效的 Harness 生态快照文件（需要 format: harness-ecosystem-profile-v1）");
  }
  return {
    format: "harness-ecosystem-profile-v1",
    exportedAt: String(obj.exportedAt || new Date().toISOString()),
    plugins: Array.isArray(obj.plugins) ? obj.plugins : [],
    mcps: Array.isArray(obj.mcps) ? obj.mcps : [],
    skills: Array.isArray(obj.skills) ? obj.skills : [],
  };
}

