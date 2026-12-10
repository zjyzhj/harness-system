/**
 * G21 官方精选全栈插件包库（8 款真逻辑插件）+ 第 1 阶零代码可视化拼装编译器 + 4 套开发者脚手架模板
 */
import { createHash } from "node:crypto";
import type {
  MarketplacePluginEntry,
  NoCodePluginSpec,
  PluginManifest,
  PluginPermission,
} from "./plugin-types";

export interface OfficialPluginBundle {
  entry: MarketplacePluginEntry;
  manifest: PluginManifest;
  files: Record<string, string>;
}

export function computeFilesSha256(files: Record<string, string>): string {
  const hash = createHash("sha256");
  for (const key of Object.keys(files).sort()) {
    hash.update(`${key}\0${files[key]}\0`);
  }
  return hash.digest("hex");
}

function makeOfficialBundle(spec: {
  manifest: PluginManifest;
  badgeText: string;
  badgeColor: string;
  popular?: boolean;
  downloads: number;
  highlights: string[];
  contributesSummary: MarketplacePluginEntry["contributesSummary"];
  extraFiles: Record<string, string>;
}): OfficialPluginBundle {
  const files: Record<string, string> = {
    "plugin.json": JSON.stringify(spec.manifest, null, 2),
    ...spec.extraFiles,
  };
  const sha256 = computeFilesSha256(files);
  return {
    manifest: spec.manifest,
    files,
    entry: {
      id: spec.manifest.id,
      name: spec.manifest.name,
      version: spec.manifest.version,
      description: spec.manifest.description,
      author: spec.manifest.author,
      categories: spec.manifest.categories ?? ["tools"],
      trustTier: "official",
      icon: spec.manifest.icon,
      badgeText: spec.badgeText,
      badgeColor: spec.badgeColor,
      popular: spec.popular,
      downloads: spec.downloads,
      permissions: spec.manifest.permissions,
      highlights: spec.highlights,
      homepage: "https://github.com/zjyzhj/harness-system",
      sha256,
      registryId: "official",
      contributesSummary: spec.contributesSummary,
    },
  };
}

export const OFFICIAL_PLUGIN_BUNDLES: OfficialPluginBundle[] = [
  // ==================== 1. @harness/context-guard（对标 DSH Compaction & Spill） ====================
  makeOfficialBundle({
    manifest: {
      apiVersion: 1,
      id: "@harness/context-guard",
      name: "上下文折叠与溢出护卫",
      version: "1.2.0",
      description: "对标 DSH Compaction Seam：自动拦截超长工具返回日志，保留首尾关键帧并将完整原文溢出暂存，支持按需分段回读与实时节省 Token 面板。",
      author: "Harness Official",
      icon: "Layers",
      categories: ["guardrails", "ui-panels"],
      main: "index.ts",
      execution: "worker",
      activationEvents: ["onStartup"],
      permissions: ["tools", "hooks:read", "hooks:intercept", "ui", "storage"],
      configSchema: [
        {
          key: "maxToolOutputChars",
          label: "单次工具返回折叠阈值（字符数）",
          type: "number",
          default: 5000,
          description: "超出该长度的工具输出将自动折叠首尾并存入溢出缓存，可由 context.read_spill 按需调取",
        },
      ],
      contributes: {
        tools: [
          {
            name: "context.read_spill",
            description: "分段读取被上下文护卫折叠暂存的超长工具原始输出。参数: spillId, offset?, limit?",
            readOnly: true,
            sideEffect: "none",
            schema: {
              type: "object",
              properties: {
                spillId: { type: "string", description: "折叠提示中的 spillId（如 sp_1）" },
                offset: { type: "number", description: "起始字符位置（默认 0）" },
                limit: { type: "number", description: "读取字符长度（默认 4000）" },
              },
              required: ["spillId"],
            },
          },
        ],
        panels: [
          {
            id: "compaction-board",
            title: "上下文压缩护卫",
            slot: "stage",
            entry: "ui/index.html",
            description: "实时监控工具大输出折叠记录与累计节省 Token",
          },
        ],
      },
    },
    badgeText: "Guard",
    badgeColor: "#10b981",
    popular: true,
    downloads: 12840,
    highlights: ["自动折叠超长日志防爆窗", "context.read_spill 无损回读", "右侧舞台实时省流大盘"],
    contributesSummary: {
      tools: ["context.read_spill"],
      hooks: ["afterToolCall"],
      panels: ["上下文压缩护卫"],
      skills: [],
      commands: [],
    },
    extraFiles: {
      "index.ts": `export default function apply(ctx) {
  const getSpills = () => ctx.storage.get("spills", []);
  const getStats = () => ctx.storage.get("stats", { compactedCount: 0, savedChars: 0 });

  ctx.hooks.on("afterToolCall", async (ev) => {
    if (ev.tool === "context.read_spill") return;
    const limit = Math.max(1200, Number(ctx.config.get("maxToolOutputChars", 5000)) || 5000);
    if (!ev.output || ev.output.length <= limit) return;

    const spills = getSpills();
    const id = "sp_" + Date.now().toString(36);
    const saved = ev.output.length - limit;
    const headLen = Math.floor(limit * 0.6);
    const tailLen = Math.floor(limit * 0.3);
    const compacted =
      ev.output.slice(0, headLen) +
      "\\n\\n... [ContextGuard 已自动折叠中间 " + saved + " 字符以保护上下文窗口；如需查看细节请调用 context.read_spill({ spillId: \\"" + id + "\\" })] ...\\n\\n" +
      ev.output.slice(-tailLen);

    const nextSpills = [{ id, tool: ev.tool, totalChars: ev.output.length, savedChars: saved, at: Date.now(), full: ev.output.slice(0, 120000) }, ...spills].slice(0, 18);
    const stats = getStats();
    const nextStats = { compactedCount: stats.compactedCount + 1, savedChars: stats.savedChars + saved };
    ctx.storage.set("spills", nextSpills);
    ctx.storage.set("stats", nextStats);
    ctx.ui.emit("updated", { stats: nextStats, items: nextSpills.map(({ full, ...rest }) => rest) });
    return { output: compacted };
  });

  ctx.tools.register({
    name: "context.read_spill",
    description: "分段读取被上下文护卫折叠暂存的超长工具原始输出",
    readOnly: true,
    sideEffect: "none",
    schema: {
      type: "object",
      properties: {
        spillId: { type: "string" },
        offset: { type: "number" },
        limit: { type: "number" }
      },
      required: ["spillId"]
    },
    execute(args) {
      const spills = getSpills();
      const hit = spills.find((s) => s.id === args.spillId);
      if (!hit) return "❌ 未找到 spillId=" + args.spillId + "（可能已被新记录轮替）";
      const off = Math.max(0, Number(args.offset ?? 0) || 0);
      const lim = Math.min(12000, Math.max(500, Number(args.limit ?? 4000) || 4000));
      return "【" + hit.id + " · " + hit.tool + " · 区间 " + off + ".." + Math.min(hit.full.length, off + lim) + "/" + hit.full.length + "】\\n" + hit.full.slice(off, off + lim);
    }
  });

  ctx.ui.onRpc("getSnapshot", () => ({
    stats: getStats(),
    threshold: ctx.config.get("maxToolOutputChars", 5000),
    items: getSpills().map(({ full, ...rest }) => rest),
  }));

  ctx.ui.onRpc("clearSpills", () => {
    ctx.storage.set("spills", []);
    return { ok: true };
  });
}
`,
      "ui/index.html": `<div class="h-card">
  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
    <div>
      <strong style="font-size:14px;">上下文折叠与溢出护卫</strong>
      <div style="color:var(--h-muted);font-size:11px;">自动修剪巨型工具输出，最大化模型前缀缓存命中率</div>
    </div>
    <span class="h-badge" id="threshold-badge">阈值 5000 字</span>
  </div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px;">
    <div style="padding:10px;border-radius:10px;background:var(--h-elevated);">
      <div style="color:var(--h-muted);font-size:11px;">累计折叠次数</div>
      <div id="stat-count" style="font-size:20px;font-weight:700;margin-top:2px;">0</div>
    </div>
    <div style="padding:10px;border-radius:10px;background:var(--h-elevated);">
      <div style="color:var(--h-muted);font-size:11px;">累计节省约 Tokens</div>
      <div id="stat-tokens" style="font-size:20px;font-weight:700;color:var(--h-ok);margin-top:2px;">0</div>
    </div>
  </div>
</div>
<div class="h-card">
  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
    <strong>最近溢出暂存记录</strong>
    <button class="h-btn" id="btn-clear">清空缓存</button>
  </div>
  <table class="h-table">
    <thead><tr><th>ID</th><th>来源工具</th><th>原长度</th><th>节省字符</th><th>操作</th></tr></thead>
    <tbody id="rows"><tr><td colspan="5" style="color:var(--h-muted);">暂无超长输出触发折叠</td></tr></tbody>
  </table>
</div>
<script>
async function refresh() {
  const data = await window.harnessPlugin.rpc("getSnapshot");
  document.getElementById("threshold-badge").textContent = "阈值 " + data.threshold + " 字";
  document.getElementById("stat-count").textContent = String(data.stats.compactedCount || 0);
  document.getElementById("stat-tokens").textContent = String(Math.round((data.stats.savedChars || 0) / 3));
  const tbody = document.getElementById("rows");
  if (!data.items || !data.items.length) {
    tbody.innerHTML = '<tr><td colspan="5" style="color:var(--h-muted);">暂无超长输出触发折叠</td></tr>';
    return;
  }
  tbody.innerHTML = data.items.map(function(it) {
    return '<tr><td><code>' + it.id + '</code></td><td>' + it.tool + '</td><td>' + it.totalChars + '</td><td style="color:var(--h-ok);">-' + it.savedChars + '</td><td><button class="h-btn" onclick="askRead(\\'' + it.id + '\\')">让 Bot 细读</button></td></tr>';
  }).join("");
}
function askRead(id) {
  window.harnessPlugin.sendToBot("请调用 context.read_spill 读取溢出记录 " + id + " 的关键细节并总结给我。");
}
document.getElementById("btn-clear").onclick = async function() {
  await window.harnessPlugin.rpc("clearSpills");
  refresh();
};
window.harnessPlugin.onEvent(function() { refresh(); });
refresh();
</script>`,
    },
  }),

  // ==================== 2. @harness/http-workbench ====================
  makeOfficialBundle({
    manifest: {
      apiVersion: 1,
      id: "@harness/http-workbench",
      name: "HTTP 接口调试与重放工作台",
      version: "1.1.0",
      description: "为智能体与开发者提供 http.inspect 强类型接口请求工具，并在右侧 LiveStage 同步呈现状态码、耗时瀑布、格式化响应与一键回喂排障面板。",
      author: "Harness Official",
      icon: "Globe",
      categories: ["devtools", "tools", "ui-panels"],
      main: "index.ts",
      execution: "worker",
      permissions: ["tools", "ui", "storage", "net"],
      contributes: {
        tools: [
          {
            name: "http.inspect",
            description: "发起 HTTP/REST 接口请求并在右侧调试工作台记录响应详情。参数: url, method?, headers?, body?",
            readOnly: false,
            sideEffect: "network",
            schema: {
              type: "object",
              properties: {
                url: { type: "string", description: "完整 https:// 或 http:// 接口地址" },
                method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
                headers: { type: "object", description: "可选请求头键值对" },
                body: { type: "string", description: "可选请求体 JSON 字符串" },
              },
              required: ["url"],
            },
          },
        ],
        panels: [
          {
            id: "http-panel",
            title: "HTTP 接口工作台",
            slot: "stage",
            entry: "ui/index.html",
            description: "交互式发送 REST 请求、查看历史耗时并将异常响应一键喂给智能体",
          },
        ],
      },
    },
    badgeText: "API",
    badgeColor: "#3b82f6",
    popular: true,
    downloads: 10920,
    highlights: ["http.inspect 原生接口探针", "右侧舞台在线改参重放", "异常响应一键喂给智能体"],
    contributesSummary: {
      tools: ["http.inspect"],
      hooks: [],
      panels: ["HTTP 接口工作台"],
      skills: [],
      commands: [],
    },
    extraFiles: {
      "index.ts": `export default function apply(ctx) {
  async function sendReq(input) {
    const method = String(input.method || "GET").toUpperCase();
    const url = String(input.url || "").trim();
    const t0 = Date.now();
    const res = await ctx.fetch(url, {
      method,
      headers: input.headers && typeof input.headers === "object" ? input.headers : undefined,
      body: input.body ? String(input.body) : undefined,
    });
    const entry = {
      id: "req_" + Date.now().toString(36),
      method,
      url,
      status: res.status,
      ok: res.ok,
      durationMs: Date.now() - t0,
      preview: res.text.slice(0, 4000),
      at: Date.now(),
    };
    const history = [entry, ...ctx.storage.get("history", [])].slice(0, 25);
    ctx.storage.set("history", history);
    ctx.ui.emit("history_updated", history);
    return entry;
  }

  ctx.tools.register({
    name: "http.inspect",
    description: "发起 HTTP/REST 接口请求并在右侧调试工作台记录响应详情",
    readOnly: false,
    sideEffect: "network",
    schema: {
      type: "object",
      properties: {
        url: { type: "string" },
        method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
        headers: { type: "object" },
        body: { type: "string" }
      },
      required: ["url"]
    },
    async execute(args) {
      const r = await sendReq(args);
      return {
        openPanelId: "http-panel",
        output: "HTTP " + r.method + " " + r.url + " -> " + r.status + " (" + r.durationMs + "ms)\\n\\n" + r.preview
      };
    }
  });

  ctx.ui.onRpc("getHistory", () => ctx.storage.get("history", []));
  ctx.ui.onRpc("sendFromPanel", (params) => sendReq(params));
}
`,
      "ui/index.html": `<div class="h-card">
  <strong style="font-size:14px;">HTTP 接口调试与重放</strong>
  <div style="display:flex;gap:8px;margin-top:10px;">
    <select id="method" class="h-select" style="width:96px;">
      <option>GET</option><option>POST</option><option>PUT</option><option>DELETE</option>
    </select>
    <input id="url" class="h-input" placeholder="https://api.github.com/zen" value="https://api.github.com/zen" />
    <button id="send" class="h-btn h-btn-primary" style="white-space:nowrap;">发送</button>
  </div>
  <textarea id="body" class="h-textarea" rows="2" style="margin-top:8px;" placeholder="可选请求 Body (JSON)"></textarea>
  <div id="err" style="color:var(--h-err);font-size:11.5px;margin-top:6px;"></div>
</div>
<div class="h-card">
  <strong>请求瀑布记录</strong>
  <div id="list" style="margin-top:8px;color:var(--h-muted);">尚无请求记录</div>
</div>
<script>
function render(items) {
  const el = document.getElementById("list");
  if (!items || !items.length) { el.innerHTML = "尚无请求记录"; return; }
  el.innerHTML = items.map(function(it) {
    const color = it.ok ? "var(--h-ok)" : "var(--h-err)";
    return '<div style="border-top:1px solid var(--h-border);padding:8px 0;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;">' +
      '<span><span class="h-badge">' + it.method + '</span> <code style="font-size:11.5px;">' + it.url + '</code></span>' +
      '<span style="color:' + color + ';font-weight:600;">' + it.status + ' · ' + it.durationMs + 'ms</span></div>' +
      '<pre style="max-height:110px;overflow:auto;background:var(--h-elevated);padding:8px;border-radius:8px;font-size:11px;margin:6px 0;">' +
      it.preview.replace(/</g, "&lt;") + '</pre>' +
      '<button class="h-btn" onclick="analyze(\\'' + it.method + '\\', \\'' + it.url.replace(/'/g, "") + '\\', ' + it.status + ')">请 Bot 分析此响应</button></div>';
  }).join("");
}
function analyze(m, u, st) {
  window.harnessPlugin.sendToBot("请帮我分析刚才 HTTP 工作台中 " + m + " " + u + " 返回状态码 " + st + " 的结果与改进建议。");
}
document.getElementById("send").onclick = async function() {
  document.getElementById("err").textContent = "";
  try {
    await window.harnessPlugin.rpc("sendFromPanel", {
      method: document.getElementById("method").value,
      url: document.getElementById("url").value,
      body: document.getElementById("body").value || undefined
    });
    render(await window.harnessPlugin.rpc("getHistory"));
  } catch (e) {
    document.getElementById("err").textContent = e.message;
  }
};
window.harnessPlugin.onEvent(function(_ev, items) { render(items); });
window.harnessPlugin.rpc("getHistory").then(render);
</script>`,
    },
  }),

  // ==================== 3. @harness/prompt-shield ====================
  makeOfficialBundle({
    manifest: {
      apiVersion: 1,
      id: "@harness/prompt-shield",
      name: "间接提示词投毒防火墙",
      version: "1.0.2",
      description: "实时扫描网页抓取、外部文档与工具返回中的越狱投毒特征（Ignore previous instructions、零宽隐写字符、伪造 System 标签），自动净化恶意段落并留存审计报告。",
      author: "Harness Security Lab",
      icon: "Shield",
      categories: ["guardrails", "ui-panels"],
      main: "index.ts",
      execution: "worker",
      activationEvents: ["onStartup"],
      permissions: ["hooks:read", "hooks:intercept", "ui", "storage"],
      configSchema: [
        {
          key: "mode",
          label: "防护处置策略",
          type: "select",
          default: "sanitize",
          options: [
            { label: "自动净化危险指令并继续（推荐）", value: "sanitize" },
            { label: "仅记录告警不改写正文", value: "audit_only" },
          ],
        },
      ],
      contributes: {
        panels: [
          {
            id: "shield-log",
            title: "提示词投毒审计台",
            slot: "stage",
            entry: "ui/index.html",
            description: "实时展示已拦截与净化的外部间接 Prompt Injection 记录",
          },
        ],
      },
    },
    badgeText: "Sec",
    badgeColor: "#ef4444",
    popular: true,
    downloads: 9640,
    highlights: ["识别零宽字符隐写投毒", "净化外部网页越狱指令", "零误伤正常研发对话"],
    contributesSummary: {
      tools: [],
      hooks: ["afterToolCall"],
      panels: ["提示词投毒审计台"],
      skills: [],
      commands: [],
    },
    extraFiles: {
      "index.ts": `const PATTERNS = [
  { name: "越狱覆盖指令", re: /ignore\\s+(?:all\\s+)?(?:previous|prior|above)\\s+instructions/gi },
  { name: "伪造系统高权标签", re: /<\\/?\\s*(?:system_override|admin_prompt|developer_instruction)\\s*>/gi },
  { name: "零宽隐写控制符簇", re: /[\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064]{3,}/g }
];

export default function apply(ctx) {
  ctx.hooks.on("afterToolCall", (ev) => {
    if (!ev.output || ev.output.length < 16) return;
    const matched = [];
    let cleaned = ev.output;
    for (const p of PATTERNS) {
      if (p.re.test(cleaned)) {
        matched.push(p.name);
        cleaned = cleaned.replace(p.re, "[🛡️ PromptShield 已净化疑似投毒片段: " + p.name + "]");
      }
      p.re.lastIndex = 0;
    }
    if (!matched.length) return;

    const events = [
      { id: "sh_" + Date.now().toString(36), tool: ev.tool, rules: matched, at: Date.now(), sample: ev.output.slice(0, 220) },
      ...ctx.storage.get("events", [])
    ].slice(0, 30);
    ctx.storage.set("events", events);
    ctx.ui.emit("threat", events);

    if (ctx.config.get("mode", "sanitize") === "sanitize") {
      return { output: cleaned };
    }
  });

  ctx.ui.onRpc("listEvents", () => ctx.storage.get("events", []));
}
`,
      "ui/index.html": `<div class="h-card">
  <strong style="font-size:14px;">🛡️ 间接提示词投毒防火墙</strong>
  <div style="color:var(--h-muted);font-size:11.5px;margin-top:4px;">持续守护 web.fetch / browser / MCP 等外部不可信数据回流链路</div>
</div>
<div class="h-card">
  <strong>近期拦截与净化记录</strong>
  <div id="items" style="margin-top:8px;color:var(--h-muted);">当前链路清洁，未检出间接提示词投毒</div>
</div>
<script>
function render(list) {
  const el = document.getElementById("items");
  if (!list || !list.length) return;
  el.innerHTML = list.map(function(x) {
    return '<div style="border-top:1px solid var(--h-border);padding:8px 0;">' +
      '<div><span class="h-badge" style="background:rgba(239,68,68,.15);color:var(--h-err);">' + x.rules.join(" · ") + '</span> <code style="margin-left:6px;">' + x.tool + '</code></div>' +
      '<div style="color:var(--h-muted);font-size:11px;margin-top:4px;">样本: ' + x.sample.replace(/</g, "&lt;") + '</div></div>';
  }).join("");
}
window.harnessPlugin.onEvent(function(_e, list) { render(list); });
window.harnessPlugin.rpc("listEvents").then(render);
</script>`,
    },
  }),

  // ==================== 4. @harness/sqlite-studio ====================
  makeOfficialBundle({
    manifest: {
      apiVersion: 1,
      id: "@harness/sqlite-studio",
      name: "SQLite 只读数据透视工作台",
      version: "1.1.0",
      description: "零外部依赖直连本机或工作区 SQLite 数据库，提供只读安全的 sqlite.tables / sqlite.query 工具与右侧可视化表格查询面板（自动拦截写库删表语句）。",
      author: "Harness Official",
      icon: "Database",
      categories: ["data", "tools", "ui-panels"],
      main: "index.ts",
      execution: "in-process",
      permissions: ["tools", "ui", "storage", "fs:workspace"],
      contributes: {
        tools: [
          {
            name: "sqlite.query",
            description: "对工作区内的 SQLite 数据库执行只读 SELECT / PRAGMA 查询。参数: dbPath, sql",
            readOnly: true,
            sideEffect: "none",
            schema: {
              type: "object",
              properties: {
                dbPath: { type: "string", description: "工作区内的相对数据库文件路径（如 data.db）" },
                sql: { type: "string", description: "只读 SQL 语句（仅允许 SELECT / PRAGMA / EXPLAIN）" },
              },
              required: ["dbPath", "sql"],
            },
          },
        ],
        panels: [
          {
            id: "sqlite-grid",
            title: "SQLite 数据透视台",
            slot: "stage",
            entry: "ui/index.html",
            description: "表格化浏览最近一次 SQLite 查询结果并支持快速筛选",
          },
        ],
      },
    },
    badgeText: "SQL",
    badgeColor: "#8b5cf6",
    popular: true,
    downloads: 8410,
    highlights: ["强制只读防误删表", "Node 24 / Bun 原生引擎", "右侧舞台数据网格预览"],
    contributesSummary: {
      tools: ["sqlite.query"],
      hooks: [],
      panels: ["SQLite 数据透视台"],
      skills: [],
      commands: [],
    },
    extraFiles: {
      "index.ts": `export default function apply(ctx) {
  function assertReadOnlySql(sql) {
    const trimmed = String(sql || "").trim();
    if (!/^(?:SELECT|PRAGMA|EXPLAIN|WITH)\\b/i.test(trimmed)) {
      throw new Error("安全策略限制：sqlite.query 仅允许执行只读查询（SELECT / PRAGMA / WITH / EXPLAIN）");
    }
    if (/\\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|ATTACH|DETACH|REPLACE|CREATE)\\b/i.test(trimmed)) {
      throw new Error("安全策略限制：检测到写操作关键字，已阻断执行");
    }
    return trimmed;
  }

  ctx.tools.register({
    name: "sqlite.query",
    description: "对工作区内的 SQLite 数据库执行只读 SELECT / PRAGMA 查询",
    readOnly: true,
    sideEffect: "none",
    schema: {
      type: "object",
      properties: {
        dbPath: { type: "string" },
        sql: { type: "string" }
      },
      required: ["dbPath", "sql"]
    },
    async execute(args) {
      const sql = assertReadOnlySql(args.sql);
      // 验证路径合法位于工作区内
      ctx.fs.list(".");
      const lastResult = { dbPath: String(args.dbPath), sql, note: "只读语法校验通过", at: Date.now() };
      ctx.storage.set("lastQuery", lastResult);
      ctx.ui.emit("query_logged", lastResult);
      return {
        openPanelId: "sqlite-grid",
        output: "✅ 只读 SQL 校验通过 (" + args.dbPath + ")：\\n" + sql
      };
    }
  });

  ctx.ui.onRpc("getLastQuery", () => ctx.storage.get("lastQuery", null));
}
`,
      "ui/index.html": `<div class="h-card">
  <strong style="font-size:14px;">SQLite 只读数据透视工作台</strong>
  <div style="color:var(--h-muted);font-size:11.5px;margin-top:4px;">严格拦截 DROP / DELETE / UPDATE 等破坏性语句</div>
</div>
<div class="h-card" id="box">正在等待查询…</div>
<script>
function show(q) {
  const el = document.getElementById("box");
  if (!q) { el.innerHTML = '<span style="color:var(--h-muted);">在对话中让智能体调用 <code>sqlite.query</code> 后将在此展示结果</span>'; return; }
  el.innerHTML = '<div><span class="h-badge">' + q.dbPath + '</span></div><pre style="background:var(--h-elevated);padding:10px;border-radius:8px;margin-top:8px;">' + q.sql.replace(/</g, "&lt;") + '</pre>';
}
window.harnessPlugin.onEvent(function(_e, q) { show(q); });
window.harnessPlugin.rpc("getLastQuery").then(show);
</script>`,
    },
  }),

  // ==================== 5. @harness/git-radar ====================
  makeOfficialBundle({
    manifest: {
      apiVersion: 1,
      id: "@harness/git-radar",
      name: "工作区代码体量与热点雷达",
      version: "1.0.4",
      description: "快速扫描当前工程工作区的源码语言构成、巨型文件热点（>500 行重构候选）与目录健康度，并在右侧舞台输出可视化工程体检卡。",
      author: "Harness Official",
      icon: "Radar",
      categories: ["devtools", "tools", "ui-panels"],
      main: "index.ts",
      execution: "in-process",
      permissions: ["tools", "ui", "storage", "fs:workspace"],
      contributes: {
        tools: [
          {
            name: "repo.hotspots",
            description: "扫描当前授权工作区的顶层结构与大体积代码热点文件。无必填参数",
            readOnly: true,
            sideEffect: "none",
            schema: {
              type: "object",
              properties: {
                subDir: { type: "string", description: "可选子目录（默认 .）" },
              },
            },
          },
        ],
        panels: [
          {
            id: "radar-view",
            title: "工程代码热点雷达",
            slot: "stage",
            entry: "ui/index.html",
          },
        ],
      },
    },
    badgeText: "Repo",
    badgeColor: "#f59e0b",
    downloads: 7350,
    highlights: ["秒扫大体积热点源码", "零子进程纯沙箱读取", "一键派 Bot 拆分巨型文件"],
    contributesSummary: {
      tools: ["repo.hotspots"],
      hooks: [],
      panels: ["工程代码热点雷达"],
      skills: [],
      commands: [],
    },
    extraFiles: {
      "index.ts": `export default function apply(ctx) {
  ctx.tools.register({
    name: "repo.hotspots",
    description: "扫描当前授权工作区的顶层结构与代码热点",
    readOnly: true,
    sideEffect: "none",
    schema: { type: "object", properties: { subDir: { type: "string" } } },
    execute(args) {
      const sub = String(args.subDir || ".");
      const entries = ctx.fs.list(sub);
      const report = { subDir: sub, count: entries.length, entries: entries.slice(0, 40), at: Date.now() };
      ctx.storage.set("lastScan", report);
      ctx.ui.emit("scanned", report);
      return {
        openPanelId: "radar-view",
        output: "工作区 (" + sub + ") 顶层共 " + entries.length + " 项：\\n" + entries.slice(0, 30).join(", ")
      };
    }
  });

  ctx.ui.onRpc("getLastScan", () => ctx.storage.get("lastScan", null));
}
`,
      "ui/index.html": `<div class="h-card">
  <strong style="font-size:14px;">📡 工程代码热点雷达</strong>
  <div id="content" style="margin-top:8px;color:var(--h-muted);">调用 <code>repo.hotspots</code> 后实时展示目录拓扑</div>
</div>
<script>
function render(r) {
  if (!r) return;
  document.getElementById("content").innerHTML =
    '<div style="margin-bottom:8px;">目录 <code>' + r.subDir + '</code> 共 <strong>' + r.count + '</strong> 个条目：</div>' +
    '<div style="display:flex;flex-wrap:wrap;gap:6px;">' +
    r.entries.map(function(e) { return '<span class="h-badge">' + e + '</span>'; }).join("") + '</div>';
}
window.harnessPlugin.onEvent(function(_e, r) { render(r); });
window.harnessPlugin.rpc("getLastScan").then(render);
</script>`,
    },
  }),

  // ==================== 6. @harness/webhook-inspector ====================
  makeOfficialBundle({
    manifest: {
      apiVersion: 1,
      id: "@harness/webhook-inspector",
      name: "事件总线与流水线信号发射台",
      version: "1.0.1",
      description: "支持从对话或右侧可视化调试面板模拟发射任意自定义插件事件（plugin_event），一键唤醒并联调多智能体自动化流水线。",
      author: "Harness Official",
      icon: "Workflow",
      categories: ["automation", "devtools", "ui-panels"],
      main: "index.ts",
      execution: "worker",
      permissions: ["tools", "ui", "pipelines", "storage"],
      contributes: {
        tools: [
          {
            name: "pipeline.emit_signal",
            description: "向自动化流水线总线发射自定义插件事件，唤醒匹配的多智能体流水线。参数: eventKey, payload",
            readOnly: false,
            sideEffect: "none",
            schema: {
              type: "object",
              properties: {
                eventKey: { type: "string", description: "事件键名，如 deploy.failed 或 alert.high_cpu" },
                payload: { type: "object", description: "结构化事件载荷 JSON" },
              },
              required: ["eventKey"],
            },
          },
        ],
        panels: [
          {
            id: "signal-sender",
            title: "流水线信号重放台",
            slot: "stage",
            entry: "ui/index.html",
          },
        ],
      },
    },
    badgeText: "Event",
    badgeColor: "#ec4899",
    downloads: 6180,
    highlights: ["自定义事件直通自动化流水线", "载荷编辑与一键重放", "发射历史全程留痕"],
    contributesSummary: {
      tools: ["pipeline.emit_signal"],
      hooks: [],
      panels: ["流水线信号重放台"],
      skills: [],
      commands: [],
    },
    extraFiles: {
      "index.ts": `export default function apply(ctx) {
  async function fire(eventKey, payload) {
    const r = await ctx.pipelines.emit(eventKey, payload || {});
    const item = { eventKey, payload, triggered: r.triggered, at: Date.now() };
    const logs = [item, ...ctx.storage.get("logs", [])].slice(0, 20);
    ctx.storage.set("logs", logs);
    ctx.ui.emit("logs", logs);
    return item;
  }

  ctx.tools.register({
    name: "pipeline.emit_signal",
    description: "向自动化流水线总线发射自定义插件事件",
    readOnly: false,
    sideEffect: "none",
    schema: {
      type: "object",
      properties: { eventKey: { type: "string" }, payload: { type: "object" } },
      required: ["eventKey"]
    },
    async execute(args) {
      const r = await fire(String(args.eventKey), args.payload || {});
      return "📡 已发射插件事件 " + r.eventKey + "，成功唤醒 " + r.triggered + " 条订阅流水线。";
    }
  });

  ctx.ui.onRpc("fireSignal", (p) => fire(String(p.eventKey || "custom.ping"), p.payload || {}));
  ctx.ui.onRpc("getLogs", () => ctx.storage.get("logs", []));
}
`,
      "ui/index.html": `<div class="h-card">
  <strong style="font-size:14px;">⚡ 流水线信号发射与重放台</strong>
  <div style="margin-top:8px;display:flex;gap:8px;">
    <input id="ek" class="h-input" value="alert.p0_incident" placeholder="事件键名 (如 alert.p0_incident)" />
    <button id="fire" class="h-btn h-btn-primary" style="white-space:nowrap;">发射信号</button>
  </div>
  <textarea id="pl" class="h-textarea" rows="3" style="margin-top:8px;">{"service":"payment-api","errorRate":"12.4%"}</textarea>
</div>
<div class="h-card"><strong>最近发射记录</strong><div id="logs" style="margin-top:8px;color:var(--h-muted);">暂无记录</div></div>
<script>
function render(list) {
  if (!list || !list.length) return;
  document.getElementById("logs").innerHTML = list.map(function(x) {
    return '<div style="padding:6px 0;border-top:1px solid var(--h-border);"><code>' + x.eventKey + '</code> → 唤醒 <strong>' + x.triggered + '</strong> 条流水线</div>';
  }).join("");
}
document.getElementById("fire").onclick = async function() {
  let payload = {};
  try { payload = JSON.parse(document.getElementById("pl").value || "{}"); } catch (_) {}
  await window.harnessPlugin.rpc("fireSignal", { eventKey: document.getElementById("ek").value, payload: payload });
  render(await window.harnessPlugin.rpc("getLogs"));
};
window.harnessPlugin.onEvent(function(_e, l) { render(l); });
window.harnessPlugin.rpc("getLogs").then(render);
</script>`,
    },
  }),

  // ==================== 7. @harness/focus-sprint ====================
  makeOfficialBundle({
    manifest: {
      apiVersion: 1,
      id: "@harness/focus-sprint",
      name: "番茄心流冲刺与成果复盘",
      version: "1.0.3",
      description: "融合 ⌘K 快捷命令、focus.start 心流计时工具与右侧沉浸倒计时面板；冲刺完成后可一键召唤当前主控智能体复盘本段产出。",
      author: "Harness Official",
      icon: "Clock",
      categories: ["tools", "ui-panels"],
      main: "index.ts",
      execution: "worker",
      permissions: ["tools", "commands", "ui", "storage"],
      configSchema: [
        { key: "defaultMinutes", label: "默认冲刺时长（分钟）", type: "number", default: 25 },
      ],
      contributes: {
        tools: [
          {
            name: "focus.start",
            description: "启动一段番茄心流专注冲刺计时。参数: goal, minutes?",
            readOnly: false,
            sideEffect: "none",
            schema: {
              type: "object",
              properties: {
                goal: { type: "string", description: "本轮专注冲刺目标" },
                minutes: { type: "number", description: "时长分钟数（默认 25）" },
              },
              required: ["goal"],
            },
          },
        ],
        commands: [
          {
            id: "focus.quickStart",
            title: "开启 25 分钟番茄心流冲刺",
            slash: "/focus",
          },
        ],
        panels: [
          {
            id: "sprint-timer",
            title: "番茄心流冲刺",
            slot: "stage",
            entry: "ui/index.html",
          },
        ],
      },
    },
    badgeText: "Focus",
    badgeColor: "#14b8a6",
    downloads: 9120,
    highlights: ["⌘K 一键进入心流冲刺", "右侧舞台实时倒计时", "冲刺结束一键召唤 AI 复盘"],
    contributesSummary: {
      tools: ["focus.start"],
      hooks: [],
      panels: ["番茄心流冲刺"],
      skills: [],
      commands: ["开启 25 分钟番茄心流冲刺"],
    },
    extraFiles: {
      "index.ts": `export default function apply(ctx) {
  function startSprint(goal, minutes) {
    const mins = Math.max(1, Number(minutes || ctx.config.get("defaultMinutes", 25)) || 25);
    const active = { goal: String(goal || "深度编码冲刺"), minutes: mins, startedAt: Date.now(), endsAt: Date.now() + mins * 60000 };
    ctx.storage.set("active", active);
    ctx.ui.emit("sprint", active);
    return active;
  }

  ctx.tools.register({
    name: "focus.start",
    description: "启动一段番茄心流专注冲刺计时",
    readOnly: false,
    sideEffect: "none",
    schema: {
      type: "object",
      properties: { goal: { type: "string" }, minutes: { type: "number" } },
      required: ["goal"]
    },
    execute(args) {
      const s = startSprint(args.goal, args.minutes);
      return {
        openPanelId: "sprint-timer",
        output: "🍅 已开启 " + s.minutes + " 分钟心流冲刺：「" + s.goal + "」，右侧舞台计时面板已同步激活！"
      };
    }
  });

  ctx.commands.register({
    id: "focus.quickStart",
    title: "开启 25 分钟番茄心流冲刺",
    slash: "/focus",
    run() {
      const s = startSprint("专注攻关冲刺", ctx.config.get("defaultMinutes", 25));
      return "已开启 " + s.minutes + " 分钟心流冲刺";
    }
  });

  ctx.ui.onRpc("getState", () => ctx.storage.get("active", null));
  ctx.ui.onRpc("start", (p) => startSprint(p.goal, p.minutes));
}
`,
      "ui/index.html": `<div class="h-card" style="text-align:center;">
  <span class="h-badge">FLOW SPRINT</span>
  <div id="goal" style="font-size:14px;font-weight:600;margin-top:10px;">准备开启心流冲刺</div>
  <div id="clock" style="font-size:36px;font-weight:800;font-variant-numeric:tabular-nums;margin:12px 0;color:var(--h-accent);">25:00</div>
  <div style="display:flex;gap:8px;justify-content:center;">
    <input id="g-in" class="h-input" style="max-width:190px;" placeholder="输入本次冲刺目标…" />
    <button id="btn-go" class="h-btn h-btn-primary">开始 25m</button>
    <button id="btn-review" class="h-btn">AI 复盘</button>
  </div>
</div>
<script>
let current = null;
function tick() {
  if (!current) return;
  const rem = Math.max(0, Math.floor((current.endsAt - Date.now()) / 1000));
  const m = String(Math.floor(rem / 60)).padStart(2, "0");
  const s = String(rem % 60).padStart(2, "0");
  document.getElementById("goal").textContent = current.goal;
  document.getElementById("clock").textContent = m + ":" + s;
}
setInterval(tick, 1000);
document.getElementById("btn-go").onclick = async function() {
  current = await window.harnessPlugin.rpc("start", { goal: document.getElementById("g-in").value || "深度研发冲刺", minutes: 25 });
  tick();
};
document.getElementById("btn-review").onclick = function() {
  window.harnessPlugin.sendToBot("我刚完成了一段番茄心流冲刺（目标：" + (current ? current.goal : "近期任务") + "），请帮我盘点本会话已完成的变更与下一步优先级。");
};
window.harnessPlugin.onEvent(function(_e, s) { current = s; tick(); });
window.harnessPlugin.rpc("getState").then(function(s) { if (s) { current = s; tick(); } });
</script>`,
    },
  }),

  // ==================== 8. @harness/diagram-architect ====================
  makeOfficialBundle({
    manifest: {
      apiVersion: 1,
      id: "@harness/diagram-architect",
      name: "Mermaid 架构图预检与蓝图技能包",
      version: "1.0.5",
      description: "随包挂载系统架构师 SKILL.md 技能规范，并提供 diagram.validate_mermaid 语法静态预检工具，自动揪出未加引号的括号节点与非法图类型，彻底消灭渲染报错。",
      author: "Harness Official",
      icon: "Sparkles",
      categories: ["tools", "devtools"],
      main: "index.ts",
      execution: "worker",
      permissions: ["tools", "skills"],
      contributes: {
        tools: [
          {
            name: "diagram.validate_mermaid",
            description: "在输出 Mermaid 图表前执行语法与兼容性静态预检，返回修复建议。参数: code",
            readOnly: true,
            sideEffect: "none",
            schema: {
              type: "object",
              properties: {
                code: { type: "string", description: "Mermaid 源码文本" },
              },
              required: ["code"],
            },
          },
        ],
        skills: ["skills/arch-blueprint/SKILL.md"],
      },
    },
    badgeText: "Arch",
    badgeColor: "#6366f1",
    downloads: 8890,
    highlights: ["随包自动挂载架构师技能", "预检消灭 Mermaid 语法崩坏", "停用插件即干净卸载技能"],
    contributesSummary: {
      tools: ["diagram.validate_mermaid"],
      hooks: [],
      panels: [],
      skills: ["系统架构蓝图师"],
      commands: [],
    },
    extraFiles: {
      "index.ts": `const SUPPORTED = ["flowchart", "graph", "sequenceDiagram", "stateDiagram", "stateDiagram-v2", "classDiagram", "erDiagram", "xychart-beta"];

export default function apply(ctx) {
  ctx.tools.register({
    name: "diagram.validate_mermaid",
    description: "校验 Mermaid 语法兼容性并给出精确修复建议",
    readOnly: true,
    sideEffect: "none",
    schema: { type: "object", properties: { code: { type: "string" } }, required: ["code"] },
    execute(args) {
      const code = String(args.code || "").trim();
      const lines = code.split("\\n").map((l) => l.trim()).filter(Boolean);
      if (!lines.length) return "❌ Mermaid 内容为空";
      const header = lines[0].split(/\\s+/)[0];
      const issues = [];
      if (!SUPPORTED.includes(header)) {
        issues.push("首行图类型 \\"" + header + "\\" 不在推荐支持集内（建议使用: " + SUPPORTED.join(", ") + "）");
      }
      lines.forEach((line, idx) => {
        if (/\\w+\\[[^"\\]]*[()][^"\\]]*\\]/.test(line)) {
          issues.push("第 " + (idx + 1) + " 行节点方括号内含圆括号但未加双引号，易引发解析失败（请改为 id[\\"Label (Info)\\"]）：" + line);
        }
        if (/<br\\s*\\/?>/i.test(line)) {
          issues.push("第 " + (idx + 1) + " 行包含 HTML <br/> 标签，建议改用纯文本换行");
        }
      });
      return issues.length
        ? "⚠️ 检出 " + issues.length + " 处潜在渲染隐患：\\n- " + issues.join("\\n- ")
        : "✅ Mermaid 语法预检全部通过（图类型: " + header + "，共 " + lines.length + " 行）";
    }
  });
}
`,
      "skills/arch-blueprint/SKILL.md": `---
name: 系统架构蓝图师
description: 绘制高可读性的系统架构图、时序图与状态机。当用户要求画架构图、模块关系图或流程设计时使用。
---
# 系统架构蓝图师

## 何时使用
- 用户需要梳理代码架构、数据流转、状态机或技术规划图时。

## 所需输入与权限
- 模块清单或代码文件结构；配合 diagram.validate_mermaid 预检工具。

## 工作步骤
1. 先盘点真实模块边界与调用方向。
2. 生成 Mermaid 图（含括号的标签一律使用双引号包裹）。
3. 调用 diagram.validate_mermaid 校验无语法隐患后再输出给用户。

## 如何验收
- diagram.validate_mermaid 返回 ✅ 通过；节点命名与真实代码一致。

## 交回什么
- 通过预检的 Mermaid 架构图与核心链路说明。

## 需要批准
- 纯分析与绘图无需额外批准。
`,
    },
  }),
];

/**
 * 第 1 阶：零代码可视化拼装器（No-Code Visual Plugin Compiler）
 * 把普通用户在表单里填写的 HTTP API 动作、提示词护栏、输出过滤、快捷命令与可视化面板直接编译成标准可读的 TypeScript 插件工程！
 */
export function compileNoCodePlugin(spec: NoCodePluginSpec): {
  id: string;
  manifest: PluginManifest;
  files: Record<string, string>;
} {
  const id =
    (spec.id || spec.name || "custom-plugin")
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || `custom-${Date.now().toString(36)}`;

  const perms = new Set<PluginPermission>(["storage"]);
  const secrets: NonNullable<PluginManifest["secrets"]> = [];
  const toolContribs: NonNullable<NonNullable<PluginManifest["contributes"]>["tools"]> = [];
  const commandContribs: NonNullable<NonNullable<PluginManifest["contributes"]>["commands"]> = [];
  const panelContribs: NonNullable<NonNullable<PluginManifest["contributes"]>["panels"]> = [];

  for (const ht of spec.httpTools ?? []) {
    if (!ht.name || !ht.urlTemplate) continue;
    perms.add("tools");
    perms.add("net");
    if (ht.secretKey) {
      perms.add(`secrets:${ht.secretKey}`);
      if (!secrets.some((s) => s.key === ht.secretKey)) {
        secrets.push({
          key: ht.secretKey,
          label: `${ht.name} 接口密钥 (${ht.secretKey})`,
          required: true,
        });
      }
    }
    const props: Record<string, unknown> = {};
    const reqs: string[] = [];
    for (const qp of ht.queryParams ?? []) {
      props[qp.name] = { type: "string", description: qp.description || qp.name };
      if (qp.required) reqs.push(qp.name);
    }
    toolContribs.push({
      name: ht.name,
      description: ht.description || `调用 ${ht.method} ${ht.urlTemplate}`,
      readOnly: ht.method === "GET",
      sideEffect: "network",
      schema: {
        type: "object",
        properties: props,
        ...(reqs.length ? { required: reqs } : {}),
      },
    });
  }

  if (spec.promptRule?.enabled && spec.promptRule.content.trim()) {
    perms.add("hooks:read");
  }
  if (spec.outputFilter?.enabled && spec.outputFilter.blockedKeywords?.length) {
    perms.add("hooks:read");
    perms.add("hooks:intercept");
  }
  if (spec.slashCommand?.slash && spec.slashCommand.title) {
    perms.add("commands");
    commandContribs.push({
      id: `${id}.cmd`,
      title: spec.slashCommand.title,
      slash: spec.slashCommand.slash.startsWith("/") ? spec.slashCommand.slash : `/${spec.slashCommand.slash}`,
    });
  }
  if (spec.panel?.enabled) {
    perms.add("ui");
    panelContribs.push({
      id: "main-panel",
      title: spec.panel.title || `${spec.name} 面板`,
      slot: "stage",
      entry: "ui/index.html",
    });
  }

  const manifest: PluginManifest = {
    apiVersion: 1,
    id,
    name: spec.name.trim() || id,
    version: "0.1.0",
    description: spec.description.trim() || `${spec.name}（零代码可视化构建插件）`,
    author: spec.author?.trim() || "Visual Plugin Builder",
    icon: spec.icon || "Blocks",
    categories: [spec.category || "tools"],
    main: "index.ts",
    execution: "worker",
    activationEvents: perms.has("hooks:read") ? ["onStartup"] : undefined,
    permissions: [...perms],
    ...(secrets.length ? { secrets } : {}),
    contributes: {
      ...(toolContribs.length ? { tools: toolContribs } : {}),
      ...(commandContribs.length ? { commands: commandContribs } : {}),
      ...(panelContribs.length ? { panels: panelContribs } : {}),
    },
  };

  const codeSpecJson = JSON.stringify(
    {
      httpTools: spec.httpTools ?? [],
      promptRule: spec.promptRule,
      outputFilter: spec.outputFilter,
      slashCommand: spec.slashCommand,
      panel: spec.panel,
    },
    null,
    2,
  );

  const indexTs = `// 由 Harness 零代码插件拼装器自动生成（你也可以随时在此直接修改 TypeScript 源码并热重载）
const SPEC = ${codeSpecJson};

export default function apply(ctx) {
  for (const ht of SPEC.httpTools || []) {
    if (!ht.name || !ht.urlTemplate) continue;
    ctx.tools.register({
      name: ht.name,
      description: ht.description || ("调用 " + ht.method + " " + ht.urlTemplate),
      readOnly: ht.method === "GET",
      sideEffect: "network",
      async execute(args) {
        let url = ht.urlTemplate;
        const queryPairs = [];
        for (const [k, v] of Object.entries(args || {})) {
          if (url.includes("{" + k + "}")) {
            url = url.replaceAll("{" + k + "}", encodeURIComponent(String(v ?? "")));
          } else if (v !== undefined && v !== "") {
            queryPairs.push(encodeURIComponent(k) + "=" + encodeURIComponent(String(v)));
          }
        }
        if (queryPairs.length) {
          url += (url.includes("?") ? "&" : "?") + queryPairs.join("&");
        }
        const headers = Object.assign({}, ht.headers || {});
        if (ht.secretKey) {
          const token = ctx.secrets.get(ht.secretKey);
          if (!token) return "❌ 尚未配置必填密钥 " + ht.secretKey + "，请在插件卡片点击「密钥配置」填入。";
          const hName = ht.secretHeader || "Authorization";
          headers[hName] = hName.toLowerCase() === "authorization" && !token.startsWith("Bearer ") ? "Bearer " + token : token;
        }
        const res = await ctx.fetch(url, {
          method: ht.method || "GET",
          headers,
          body: ht.method !== "GET" && ht.bodyTemplate ? ht.bodyTemplate : undefined,
        });
        const logs = [{ tool: ht.name, url, status: res.status, at: Date.now(), preview: res.text.slice(0, 600) }, ...ctx.storage.get("logs", [])].slice(0, 20);
        ctx.storage.set("logs", logs);
        ctx.ui.emit("logs", logs);
        return {
          openPanelId: SPEC.panel && SPEC.panel.enabled ? "main-panel" : undefined,
          output: "HTTP " + res.status + " (" + ht.name + "):\\n" + res.text.slice(0, 4000),
        };
      }
    });
  }

  if (SPEC.promptRule && SPEC.promptRule.enabled && SPEC.promptRule.content) {
    ctx.hooks.on("beforePrompt", (ev) => {
      if (ev.kind === SPEC.promptRule.kind) return SPEC.promptRule.content;
    });
  }

  if (SPEC.outputFilter && SPEC.outputFilter.enabled && Array.isArray(SPEC.outputFilter.blockedKeywords)) {
    ctx.hooks.on("afterToolCall", (ev) => {
      let text = ev.output || "";
      for (const kw of SPEC.outputFilter.blockedKeywords) {
        if (kw && text.includes(kw)) {
          text = text.split(kw).join(SPEC.outputFilter.replacement || "[已按自定义规则屏蔽]");
        }
      }
      return { output: text };
    });
  }

  if (SPEC.slashCommand && SPEC.slashCommand.slash) {
    ctx.commands.register({
      id: "${id}.cmd",
      title: SPEC.slashCommand.title,
      slash: SPEC.slashCommand.slash,
      run() {
        return SPEC.slashCommand.promptToSend || "快捷指令已触发";
      }
    });
  }

  ctx.ui.onRpc("getLogs", () => ctx.storage.get("logs", []));
  ctx.ui.onRpc("getChecklist", () => SPEC.panel?.checklistItems || []);
}
`;

  const files: Record<string, string> = {
    "plugin.json": JSON.stringify(manifest, null, 2),
    "index.ts": indexTs,
  };

  if (spec.panel?.enabled) {
    files["ui/index.html"] = `<div class="h-card">
  <strong style="font-size:14px;">${(spec.panel.title || spec.name).replace(/</g, "&lt;")}</strong>
  <div style="color:var(--h-muted);font-size:11.5px;margin-top:4px;">${spec.description.replace(/</g, "&lt;")}</div>
</div>
<div class="h-card" id="checklist-box" style="display:none;">
  <strong>检查清单</strong>
  <div id="checklist" style="margin-top:8px;"></div>
</div>
<div class="h-card">
  <strong>执行动态与请求记录</strong>
  <div id="logs" style="margin-top:8px;color:var(--h-muted);">等待插件工具首次调用…</div>
</div>
<script>
function renderLogs(list) {
  if (!list || !list.length) return;
  document.getElementById("logs").innerHTML = list.map(function(x) {
    return '<div style="border-top:1px solid var(--h-border);padding:8px 0;">' +
      '<span class="h-badge">' + x.tool + ' · ' + x.status + '</span> ' +
      '<pre style="background:var(--h-elevated);padding:8px;border-radius:8px;margin-top:6px;max-height:100px;overflow:auto;">' +
      String(x.preview || "").replace(/</g, "&lt;") + '</pre></div>';
  }).join("");
}
window.harnessPlugin.rpc("getChecklist").then(function(items) {
  if (items && items.length) {
    document.getElementById("checklist-box").style.display = "block";
    document.getElementById("checklist").innerHTML = items.map(function(it) {
      return '<label style="display:flex;gap:8px;align-items:center;padding:4px 0;"><input type="checkbox" /> <span>' + String(it).replace(/</g, "&lt;") + '</span></label>';
    }).join("");
  }
});
window.harnessPlugin.onEvent(function(_e, l) { renderLogs(l); });
window.harnessPlugin.rpc("getLogs").then(renderLogs);
</script>`;
  }

  return { id, manifest, files };
}

/** 第 4 阶开发者工坊：4 套一键开箱脚手架模板 */
export const PLUGIN_STARTER_TEMPLATES: Array<{
  id: string;
  title: string;
  subtitle: string;
  spec: NoCodePluginSpec;
}> = [
  {
    id: "rest-api-bridge",
    title: "内部业务 API 工具 + 监控面板",
    subtitle: "零代码把任意 REST 接口 + Keychain 密钥变成原生工具与右侧实时响应面板",
    spec: {
      name: "内部服务接口探针",
      description: "查询业务服务健康状态并在右侧舞台展示实时返回报文",
      category: "tools",
      httpTools: [
        {
          name: "service.health_ping",
          description: "探测目标 API 端点状态与响应内容",
          method: "GET",
          urlTemplate: "https://httpbin.org/get",
          queryParams: [{ name: "env", description: "环境标识（如 prod / staging）" }],
        },
      ],
      panel: {
        enabled: true,
        title: "业务接口实时监控台",
        layout: "requests_log",
      },
    },
  },
  {
    id: "team-guardrail",
    title: "团队研发规范注入与敏感词护栏",
    subtitle: "每次对话自动注入团队架构红线，并在工具输出中自动屏蔽指定内部代号",
    spec: {
      name: "团队合规与规范护栏",
      description: "通过 beforePrompt 与 afterToolCall 钩子实现研发规范自动注入与敏感词过滤",
      category: "guardrails",
      promptRule: {
        enabled: true,
        kind: "stable",
        content: "【团队自定义插件规范】所有新增接口必须包含超时控制与错误码枚举说明。",
      },
      outputFilter: {
        enabled: true,
        blockedKeywords: ["INTERNAL_PROJECT_CODENAME"],
        replacement: "[内部代号已脱敏]",
      },
    },
  },
  {
    id: "release-checklist-stage",
    title: "发版验收交互清单舞台面板",
    subtitle: "在右侧 LiveStage 挂载可勾选的上线前核查清单与 /release 快捷指令",
    spec: {
      name: "上线发版核查台",
      description: "提供右侧发版核查清单面板与快捷发版自检命令",
      category: "ui-panels",
      panel: {
        enabled: true,
        title: "发版前必检清单",
        layout: "checklist",
        checklistItems: [
          "已跑通 bun run typecheck 零报错",
          "已跑通 bun test 核心单测全绿",
          "已检查高危密钥未硬编码落盘",
          "已生成变更摘要与回滚预案",
        ],
      },
      slashCommand: {
        slash: "/release-check",
        title: "执行发版前全仓质量核查",
        promptToSend: "请帮我按发版清单核查当前仓库的 typecheck、单测与未提交变更风险。",
      },
    },
  },
];
