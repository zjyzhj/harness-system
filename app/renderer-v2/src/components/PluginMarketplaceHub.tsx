import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Blocks,
  Search,
  Sparkles,
  ShieldCheck,
  ShieldAlert,
  Download,
  RefreshCw,
  Trash2,
  GitFork,
  Code2,
  Sliders,
  KeyRound,
  Play,
  Plus,
  FolderOpen,
  Package,
  Share2,
  Wrench,
  CheckCircle2,
  AlertTriangle,
  Cpu,
  Layers,
  Globe,
  X,
  Eye,
  Wand2,
  ExternalLink,
  Loader2,
  Plug,
} from "lucide-react";
import { useAppStore } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";
import { InstallProgressCard, type InstallProgressState } from "./InstallProgressCard";

type HubTab = "market" | "installed" | "creator" | "registries";
type CreatorMode = "ai" | "nocode" | "ide";
type MarketSource = "official" | "mcp_registry" | "clawhub" | "dsh_catalog" | "github" | "npm";

const MARKET_SOURCES: Array<{ id: MarketSource; label: string; badge: string; placeholder: string }> = [
  { id: "official", label: "⭐ 官方全栈插件", badge: "原生 Worker", placeholder: "搜索官方全栈插件、工具或能力…" },
  { id: "mcp_registry", label: "🔌 MCP 官方注册表", badge: "modelcontextprotocol.io", placeholder: "实时搜全网开源 MCP（如 github, postgres, notion, figma）…" },
  { id: "clawhub", label: "🐾 ClawHub 技能市场", badge: "clawhub.ai", placeholder: "实时搜 OpenClaw 开源 SKILL.md 技能（如 git, review, research）…" },
  { id: "dsh_catalog", label: "🐟 DSH 社区插件库", badge: "7,900+ 插件", placeholder: "毫秒检索 7,900+ DSH 社区插件（如 memory, plan, theme, git）…" },
  { id: "github", label: "🐙 GitHub 开源库", badge: "dsh / mcp", placeholder: "实时检索 GitHub 开源 dsh-plugin / mcp-server 仓库…" },
  { id: "npm", label: "📦 npm 开放包", badge: "npmjs.org", placeholder: "实时搜索 npm 上的 MCP 服务与插件包…" },
];

const QUICK_OPEN_CHIPS: Record<Exclude<MarketSource, "official">, string[]> = {
  mcp_registry: ["github", "filesystem", "postgres", "notion", "figma", "browser", "slack", "search"],
  clawhub: ["git", "code", "browser", "memory", "research", "deploy"],
  dsh_catalog: ["memory", "plan", "git", "theme", "browser", "review", "ui", "mcp"],
  github: ["mcp", "memory", "browser", "database", "feishu", "obsidian"],
  npm: ["mcp-server", "playwright-mcp", "dsh-plugin", "postgres-mcp"],
};

const CATEGORY_LABELS: Array<{ id: string; label: string }> = [
  { id: "all", label: "全部" },
  { id: "tools", label: "工具增强" },
  { id: "guardrails", label: "安全与上下文护栏" },
  { id: "ui-panels", label: "右侧舞台面板" },
  { id: "devtools", label: "研发调试" },
  { id: "data", label: "数据透视" },
  { id: "automation", label: "自动化传感" },
];

const AI_IDEAS = [
  "做一个能检测 JSON 格式并统计字段深度、附带右侧可视化结构统计面板的插件",
  "做一个能查询 GitHub 仓库公开 Star/Issue 概况并在右侧舞台展示卡片的插件",
  "做一个每次对话前自动提醒团队提交规范、并把工具输出里的手机号打码的护栏插件",
];

export function PluginMarketplaceHub() {
  const pushToast = useAppStore((s) => s.pushToast);
  const setSpace = useAppStore((s) => s.setSpace);
  const setActivePluginPanel = useAppStore((s) => s.setActivePluginPanel);

  const [tab, setTab] = useState<HubTab>("market");
  const [creatorMode, setCreatorMode] = useState<CreatorMode>("ai");
  const [loading, setLoading] = useState(true);
  const [bridgeMissing, setBridgeMissing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [installed, setInstalled] = useState<any[]>([]);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [registries, setRegistries] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [security, setSecurity] = useState<{
    total: number;
    enabled: number;
    workerSandboxed: number;
    crashedCount: number;
    untrustedWorkspaceCount: number;
  }>({ total: 0, enabled: 0, workerSandboxed: 0, crashedCount: 0, untrustedWorkspaceCount: 0 });

  // 市场检索（官方内置 + 四大公网开源生态实时搜索）
  const [marketSource, setMarketSource] = useState<MarketSource>("official");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [openLoading, setOpenLoading] = useState(false);
  const [openItems, setOpenItems] = useState<any[]>([]);
  const [openStats, setOpenStats] = useState<Record<string, { count: number; total?: number; error?: string; cached?: boolean }>>({});
  const [openMcpModal, setOpenMcpModal] = useState<{ item: any; envValues: Record<string, string> } | null>(null);

  // G23 主动生态适配：场景组合包 + 生态脉搏更新检查 + 跨生态包直装（Claude Code / Cursor / AGENTS.md / DSH 垫片）
  const [starterBundles, setStarterBundles] = useState<any[]>([]);
  const [showBundles, setShowBundles] = useState(false);
  const [pulseReport, setPulseReport] = useState<{ checkedAt: number; updatesAvailable: number; items: any[] } | null>(null);
  const [checkingPulse, setCheckingPulse] = useState(false);
  const [crossPkgInput, setCrossPkgInput] = useState("");
  const [installJob, setInstallJob] = useState<InstallProgressState | null>(null);
  const [uninstallModal, setUninstallModal] = useState<{ plugin: any; purgeData: boolean } | null>(null);
  const [safeMode, setSafeMode] = useState<{ active: boolean; savedCount: number }>({ active: false, savedCount: 0 });
  const [openFilter, setOpenFilter] = useState<"all" | "free" | "oauth" | "installed">("all");

  useEffect(() => {
    const api = getBridge();
    if (!api?.onPluginInstallProgress) return;
    const off = api.onPluginInstallProgress((ev: any) => {
      if (!ev?.jobId) return;
      setInstallJob((prev) => ({
        jobId: ev.jobId,
        targetName: ev.targetName || prev?.targetName || "插件",
        kind: ev.kind || prev?.kind || "plugin",
        step: ev.step ?? 1,
        totalSteps: ev.totalSteps ?? 4,
        percent: ev.percent ?? 20,
        label: ev.label || "正在处理…",
        detail: ev.detail,
        status: ev.status || "running",
        canSkipAi: Boolean(ev.canSkipAi),
        startedAt: prev && prev.jobId === ev.jobId ? prev.startedAt : Date.now(),
        installCmd: ev.result?.installCmd || prev?.installCmd,
        result: ev.result ?? prev?.result,
      }));
    });
    return () => { off(); };
  }, []);

  // 源码透明预览 & 配置/密钥引导抽屉 & 权限升级确认弹窗
  const [previewTarget, setPreviewTarget] = useState<{ title: string; files: Record<string, string> } | null>(null);
  const [previewActiveFile, setPreviewActiveFile] = useState("index.ts");
  const [configPlugin, setConfigPlugin] = useState<any | null>(null);
  const [configForm, setConfigForm] = useState<Record<string, any>>({});
  const [secretForm, setSecretForm] = useState<Record<string, string>>({});
  const [permApprovalModal, setPermApprovalModal] = useState<{
    specifier: string;
    diff: any;
  } | null>(null);

  // 第 2 阶：AI 造插件与连续微调
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiTargetId, setAiTargetId] = useState("");
  const [aiGenerating, setAiGenerating] = useState(false);

  // 第 1 阶：零代码可视化拼装器
  const [ncName, setNcName] = useState("");
  const [ncDesc, setNcDesc] = useState("");
  const [ncToolName, setNcToolName] = useState("");
  const [ncMethod, setNcMethod] = useState<"GET" | "POST">("GET");
  const [ncUrl, setNcUrl] = useState("");
  const [ncSecretKey, setNcSecretKey] = useState("");
  const [ncPromptRule, setNcPromptRule] = useState("");
  const [ncBlockedWords, setNcBlockedWords] = useState("");
  const [ncPanelEnabled, setNcPanelEnabled] = useState(true);
  const [ncPanelTitle, setNcPanelTitle] = useState("");
  const [ncSlash, setNcSlash] = useState("");

  // 第 4 阶：内置多文件 IDE + 沙箱在线试跑台
  const [idePluginId, setIdePluginId] = useState("");
  const [ideFiles, setIdeFiles] = useState<Record<string, string>>({});
  const [ideActiveFile, setIdeActiveFile] = useState("index.ts");
  const [ideCode, setIdeCode] = useState("");
  const [ideSaving, setIdeSaving] = useState(false);
  const [testToolName, setTestToolName] = useState("");
  const [testArgsJson, setTestArgsJson] = useState("{}");
  const [testOutput, setTestOutput] = useState<string | null>(null);
  const [testingTool, setTestingTool] = useState(false);

  // 第 4 Tab：源管理与直装
  const [directSpec, setDirectSpec] = useState("");
  const [newRegName, setNewRegName] = useState("");
  const [newRegUrl, setNewRegUrl] = useState("");
  const [syncingRegs, setSyncingRegs] = useState(false);

  const refresh = useCallback(async () => {
    const api = getBridge();
    if (!api?.plugins) {
      setBridgeMissing(true);
      setLoading(false);
      return;
    }
    setBridgeMissing(false);
    setLoadError(null);
    try {
      const snap = await api.plugins.snapshot();
      setInstalled(snap?.installed ?? []);
      setCatalog(snap?.catalog ?? []);
      setRegistries(snap?.registries ?? []);
      setTemplates(snap?.templates ?? []);
      if (snap?.security) setSecurity(snap.security);
      if (snap?.safeMode) setSafeMode(snap.safeMode);
    } catch (e) {
      const detail = formatError(e);
      setLoadError(detail);
      pushToast({ tone: "error", title: "读取插件列表失败", detail });
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void refresh();
    const api = getBridge();
    const unsub = api?.onAppChanged?.((what) => {
      if (what === "plugins") void refresh();
    });
    return () => {
      unsub?.();
    };
  }, [refresh]);

  const filteredCatalog = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog.filter((item) => {
      if (category !== "all" && !(item.categories ?? []).includes(category)) return false;
      if (!q) return true;
      const blob = `${item.id} ${item.name} ${item.description} ${(item.highlights ?? []).join(" ")}`.toLowerCase();
      return blob.includes(q);
    });
  }, [catalog, category, query]);

  const runOpenSearch = useCallback(
    async (src: Exclude<MarketSource, "official">, qText: string) => {
      const api = getBridge();
      if (!api?.plugins?.ecosystemSearch) return;
      setOpenLoading(true);
      try {
        const res = await api.plugins.ecosystemSearch(qText, { source: src, limit: 24 });
        setOpenItems(res?.items ?? []);
        setOpenStats(res?.sourceStats ?? {});
      } catch (e) {
        pushToast({ tone: "error", title: "检索公网开源市场失败", detail: formatError(e) });
      } finally {
        setOpenLoading(false);
      }
    },
    [pushToast],
  );

  useEffect(() => {
    if (tab !== "market" || marketSource === "official") return;
    const t = setTimeout(() => {
      void runOpenSearch(marketSource, query);
    }, 260);
    return () => clearTimeout(t);
  }, [tab, marketSource, query, runOpenSearch]);

  const handleInstallOpenItem = async (item: any, dshMode: "instant" | "ai" = "instant") => {
    const api = getBridge();
    if (!api?.plugins) return;
    if (item.kind === "mcp" && item.mcpPlan) {
      if ((item.mcpPlan.envVars ?? []).length > 0) {
        const defaults: Record<string, string> = {};
        for (const ev of item.mcpPlan.envVars) {
          if (ev.defaultValue) defaults[ev.name] = ev.defaultValue;
        }
        setOpenMcpModal({ item, envValues: defaults });
        return;
      }
      const jobId = `mcp-${item.uid}-${Date.now().toString(36)}`;
      setInstallJob({
        jobId,
        targetName: item.name,
        kind: "mcp",
        step: 1,
        totalSteps: 3,
        percent: 15,
        label: "正在准备接入 MCP…",
        status: "running",
        startedAt: Date.now(),
      });
      setBusyId(item.uid);
      try {
        const r = await api.plugins.installOpenMcp(item.mcpPlan, {}, { jobId });
        if (r?.ok) {
          setOpenItems((prev) => prev.map((x) => (x.uid === item.uid ? { ...x, alreadyInstalled: true } : x)));
        } else {
          setInstallJob((prev) =>
            prev
              ? {
                  ...prev,
                  status: "error",
                  percent: 100,
                  label: r?.error || "安装 MCP 失败",
                  installCmd: r?.installCmd,
                }
              : null,
          );
          pushToast({ tone: "error", title: "安装 MCP 失败", detail: r?.error });
        }
      } catch (e) {
        setInstallJob((prev) => (prev ? { ...prev, status: "error", percent: 100, label: formatError(e) } : null));
        pushToast({ tone: "error", title: "安装 MCP 异常", detail: formatError(e) });
      } finally {
        setBusyId(null);
      }
      return;
    }

    if (item.kind === "skill" && item.clawhubSlug) {
      const jobId = `skill-${item.uid}-${Date.now().toString(36)}`;
      setInstallJob({
        jobId,
        targetName: item.name,
        kind: "skill",
        step: 1,
        totalSteps: 2,
        percent: 45,
        label: "正在从 ClawHub 拉取 SKILL.md 并注册…",
        status: "running",
        startedAt: Date.now(),
      });
      setBusyId(item.uid);
      try {
        const r = await api.plugins.installClawHub(item.clawhubSlug);
        if (r?.ok) {
          setInstallJob({
            jobId,
            targetName: r.skill?.name || item.name,
            kind: "skill",
            step: 2,
            totalSteps: 2,
            percent: 100,
            label: "已装入原生技能库，对话中可直接唤醒使用",
            status: "done",
            startedAt: Date.now(),
            result: r,
          });
          setOpenItems((prev) => prev.map((x) => (x.uid === item.uid ? { ...x, alreadyInstalled: true } : x)));
        } else {
          setInstallJob((prev) => (prev ? { ...prev, status: "error", percent: 100, label: r?.error || "安装技能失败" } : null));
          pushToast({ tone: "error", title: "安装技能失败", detail: r?.error });
        }
      } catch (e) {
        setInstallJob((prev) => (prev ? { ...prev, status: "error", percent: 100, label: formatError(e) } : null));
        pushToast({ tone: "error", title: "安装 ClawHub 技能异常", detail: formatError(e) });
      } finally {
        setBusyId(null);
      }
      return;
    }

    // DSH 社区插件 / GitHub 仓库 → 支持「极速秒装」与「AI 深度重构」，全程实时分步进度 + 随时可取消或跳过 AI
    const jobId = `dsh-${item.uid}-${Date.now().toString(36)}`;
    setInstallJob({
      jobId,
      targetName: item.name,
      kind: "dsh",
      step: 1,
      totalSteps: 4,
      percent: 12,
      label: dshMode === "instant" ? "正在拉取并极速适配挂载…" : "正在拉取源码并准备 AI 深度重构…",
      status: "running",
      startedAt: Date.now(),
    });
    setBusyId(item.uid);
    try {
      const r = await api.plugins.installDsh(item, { mode: dshMode, jobId });
      if (r?.canceled) {
        pushToast({ tone: "info", title: `已取消安装「${item.name}」` });
      } else if (r?.ok) {
        await refresh();
        setOpenItems((prev) => prev.map((x) => (x.uid === item.uid ? { ...x, alreadyInstalled: true } : x)));
      } else {
        setInstallJob((prev) => (prev ? { ...prev, status: "error", percent: 100, label: r?.error || "适配安装未成功" } : null));
        pushToast({ tone: "error", title: "适配安装未成功", detail: r?.error });
      }
    } catch (e) {
      setInstallJob((prev) => (prev ? { ...prev, status: "error", percent: 100, label: formatError(e) } : null));
      pushToast({ tone: "error", title: "适配安装异常", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmOpenMcpInstall = async () => {
    if (!openMcpModal) return;
    const api = getBridge();
    if (!api?.plugins?.installOpenMcp) return;
    const { item, envValues } = openMcpModal;
    setBusyId(item.uid);
    try {
      const r = await api.plugins.installOpenMcp(item.mcpPlan, envValues);
      setOpenMcpModal(null);
      if (r?.ok) {
        pushToast({
          tone: r.connected ? "success" : "info",
          title: r.connected
            ? `已存入钥匙串并接入 MCP「${item.name}」（${r.tools ?? 0} 工具 · ${r.latencyMs ?? 0}ms）`
            : `已保存 MCP「${item.name}」配置（请排查连接报错）`,
          detail: r.error || undefined,
          action: { label: "前往 MCP 生态", onClick: () => setSpace("capabilities", "mcp") },
        });
        setOpenItems((prev) => prev.map((x) => (x.uid === item.uid ? { ...x, alreadyInstalled: true } : x)));
      } else {
        pushToast({ tone: "error", title: "接入 MCP 失败", detail: r?.error });
      }
    } catch (e) {
      pushToast({ tone: "error", title: "接入 MCP 异常", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const openConfigDrawer = (plugin: any) => {
    setConfigPlugin(plugin);
    setConfigForm({ ...(plugin.configValues ?? {}) });
    setSecretForm({});
  };

  const loadPluginIntoIde = async (pluginId: string) => {
    const api = getBridge();
    if (!api?.plugins || !pluginId) return;
    try {
      const res = await api.plugins.readFiles(pluginId);
      const files = res?.files ?? {};
      setIdePluginId(pluginId);
      setIdeFiles(files);
      const firstFile = files["index.ts"] !== undefined ? "index.ts" : Object.keys(files)[0] || "plugin.json";
      setIdeActiveFile(firstFile);
      setIdeCode(files[firstFile] ?? "");
      const inst = installed.find((p) => p.id === pluginId);
      const firstTool = inst?.registeredTools?.[0]?.name || inst?.manifest?.contributes?.tools?.[0]?.name || "";
      setTestToolName(firstTool);
      setTestOutput(null);
      setTab("creator");
      setCreatorMode("ide");
    } catch (e) {
      pushToast({ tone: "error", title: "加载插件源码失败", detail: formatError(e) });
    }
  };

  const handleInstall = async (specifier: string, approvePermissions = false) => {
    const api = getBridge();
    if (!api?.plugins) return;
    setBusyId(specifier);
    try {
      const res = await api.plugins.install(specifier, { approvePermissions });
      if (res?.requiresPermissionApproval && res?.permissionDiff) {
        setPermApprovalModal({ specifier, diff: res.permissionDiff });
        return;
      }
      if (!res?.ok) {
        pushToast({ tone: "error", title: "插件安装未完成", detail: res?.error || "未知错误" });
        return;
      }
      await refresh();
      const installedPlugin = res.plugin;
      setInstallJob({
        jobId: `official-${specifier}-${Date.now().toString(36)}`,
        targetName: installedPlugin?.manifest?.name || specifier,
        kind: "plugin",
        step: 2,
        totalSteps: 2,
        percent: 100,
        label: "已挂载到 128MB Worker 隔离沙箱并就绪",
        detail: installedPlugin?.manifest?.description,
        status: "done",
        startedAt: Date.now(),
        result: { plugin: installedPlugin },
      });
      const stagePanel =
        installedPlugin?.registeredPanels?.find((x: any) => x.slot === "stage") ||
        installedPlugin?.manifest?.contributes?.panels?.find((x: any) => x.slot === "stage");
      pushToast({
        tone: "success",
        title: `已安装并挂载「${installedPlugin?.manifest?.name || specifier}」`,
        ...(stagePanel
          ? {
              detail: "点击右侧按钮可直接打开实时交互面板",
              action: {
                label: "打开面板",
                onClick: () => {
                  setSpace("chat");
                  setActivePluginPanel({ pluginId: installedPlugin.id, panelId: stagePanel.id });
                },
              },
            }
          : {}),
      });
      // Raycast 级零死胡同引导：若该插件有未填的必填密钥，当场滑出配置抽屉
      if (installedPlugin?.missingSecrets?.length > 0) {
        openConfigDrawer(installedPlugin);
      }
    } catch (e) {
      pushToast({ tone: "error", title: "安装插件失败", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const handleFork = async (sourceId: string, sourceName: string) => {
    const api = getBridge();
    if (!api?.plugins) return;
    setBusyId(`fork:${sourceId}`);
    try {
      const res = await api.plugins.fork(sourceId, { newName: `${sourceName}（我的定制版）` });
      if (!res?.ok) {
        pushToast({ tone: "error", title: "克隆二开失败", detail: res?.error });
        return;
      }
      await refresh();
      pushToast({ tone: "success", title: `已克隆为独立可编辑插件「${res.plugin.manifest.name}」` });
      await loadPluginIntoIde(res.plugin.id);
    } catch (e) {
      pushToast({ tone: "error", title: "克隆二开异常", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const handlePreviewSource = async (id: string, title: string) => {
    const api = getBridge();
    if (!api?.plugins) return;
    try {
      const res = await api.plugins.readFiles(id);
      const files = res?.files ?? {};
      const preferred = files["index.ts"] !== undefined ? "index.ts" : Object.keys(files)[0] || "plugin.json";
      setPreviewActiveFile(preferred);
      setPreviewTarget({ title, files });
    } catch (e) {
      pushToast({ tone: "error", title: "读取源码失败", detail: formatError(e) });
    }
  };

  const handleSaveConfigAndSecrets = async () => {
    if (!configPlugin) return;
    const api = getBridge();
    if (!api?.plugins) return;
    setBusyId(`cfg:${configPlugin.id}`);
    try {
      await api.plugins.updateConfig(configPlugin.id, configForm, secretForm);
      const hc = await api.plugins.healthcheck(configPlugin.id);
      await refresh();
      pushToast({
        tone: hc.ok ? "success" : "info",
        title: `已保存配置 · 自检：${hc.message}`,
      });
      setConfigPlugin(null);
    } catch (e) {
      pushToast({ tone: "error", title: "保存配置失败", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const handleAiCreateOrRefine = async (overridePrompt?: string, overrideTargetId?: string) => {
    const api = getBridge();
    if (!api?.plugins || aiGenerating) return;
    const finalPrompt = (overridePrompt ?? aiPrompt).trim();
    const targetId = overrideTargetId ?? aiTargetId;
    if (!finalPrompt && !targetId) {
      pushToast({ tone: "info", title: "请先描述你想创建的插件能力" });
      return;
    }
    setAiGenerating(true);
    try {
      const res = await api.plugins.aiGenerate(finalPrompt, {
        existingPluginId: targetId || undefined,
      });
      if (!res?.ok) {
        pushToast({ tone: "error", title: "AI 生成插件失败", detail: res?.error });
        return;
      }
      await refresh();
      pushToast({
        tone: "success",
        title: res.offlineFallback
          ? `已用本地向导生成「${res.plugin.manifest.name}」（未配置云端模型，可在编辑器继续定制）`
          : `✨ AI 已构建并热挂载插件「${res.plugin.manifest.name}」`,
      });
      setAiPrompt("");
      await loadPluginIntoIde(res.plugin.id);
    } catch (e) {
      pushToast({ tone: "error", title: "AI 生成异常", detail: formatError(e) });
    } finally {
      setAiGenerating(false);
    }
  };

  const handleCompileNoCode = async () => {
    const api = getBridge();
    if (!api?.plugins) return;
    if (!ncName.trim()) {
      pushToast({ tone: "info", title: "请填写插件名称" });
      return;
    }
    setBusyId("nocode");
    try {
      const spec = {
        name: ncName.trim(),
        description: ncDesc.trim() || `${ncName.trim()}（零代码自定义插件）`,
        httpTools:
          ncToolName.trim() && ncUrl.trim()
            ? [
                {
                  name: ncToolName.trim(),
                  description: `调用 ${ncMethod} ${ncUrl.trim()}`,
                  method: ncMethod,
                  urlTemplate: ncUrl.trim(),
                  secretKey: ncSecretKey.trim() || undefined,
                },
              ]
            : [],
        promptRule: ncPromptRule.trim()
          ? { enabled: true, kind: "stable" as const, content: ncPromptRule.trim() }
          : undefined,
        outputFilter: ncBlockedWords.trim()
          ? {
              enabled: true,
              blockedKeywords: ncBlockedWords
                .split(",")
                .map((x) => x.trim())
                .filter(Boolean),
            }
          : undefined,
        panel: ncPanelEnabled
          ? { enabled: true, title: ncPanelTitle.trim() || `${ncName.trim()} 监控台`, layout: "requests_log" as const }
          : undefined,
        slashCommand: ncSlash.trim()
          ? {
              slash: ncSlash.trim(),
              title: `运行 ${ncName.trim()}`,
              promptToSend: `请使用插件「${ncName.trim()}」处理当前上下文任务。`,
            }
          : undefined,
      };
      const res = await api.plugins.createNoCode(spec);
      if (!res?.ok) {
        pushToast({ tone: "error", title: "零代码构建失败", detail: res?.error });
        return;
      }
      await refresh();
      pushToast({ tone: "success", title: `已零代码编译并挂载「${res.plugin.manifest.name}」` });
      if (res.plugin.missingSecrets?.length > 0) {
        openConfigDrawer(res.plugin);
      }
      setTab("installed");
    } catch (e) {
      pushToast({ tone: "error", title: "零代码构建异常", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const applyStarterTemplate = (tpl: any) => {
    const s = tpl.spec || {};
    setNcName(s.name || "");
    setNcDesc(s.description || "");
    const ht = s.httpTools?.[0];
    setNcToolName(ht?.name || "");
    setNcMethod(ht?.method || "GET");
    setNcUrl(ht?.urlTemplate || "");
    setNcSecretKey(ht?.secretKey || "");
    setNcPromptRule(s.promptRule?.content || "");
    setNcBlockedWords((s.outputFilter?.blockedKeywords || []).join(", "));
    setNcPanelEnabled(Boolean(s.panel?.enabled));
    setNcPanelTitle(s.panel?.title || "");
    setNcSlash(s.slashCommand?.slash || "");
    pushToast({ tone: "info", title: `已填入模板「${tpl.title}」，可按需修改后一键编译` });
  };

  const handleSaveIdeFile = async () => {
    if (!idePluginId || !ideActiveFile || ideSaving) return;
    const api = getBridge();
    if (!api?.plugins) return;
    setIdeSaving(true);
    try {
      await api.plugins.writeFile(idePluginId, ideActiveFile, ideCode, true);
      setIdeFiles((prev) => ({ ...prev, [ideActiveFile]: ideCode }));
      await refresh();
      pushToast({ tone: "success", title: `已保存 ${ideActiveFile} 并在沙箱完成毫秒级热重载` });
    } catch (e) {
      pushToast({ tone: "error", title: "保存并热重载失败", detail: formatError(e) });
    } finally {
      setIdeSaving(false);
    }
  };

  const handleRunTestTool = async () => {
    if (!idePluginId || !testToolName || testingTool) return;
    const api = getBridge();
    if (!api?.plugins) return;
    setTestingTool(true);
    try {
      let parsedArgs: Record<string, unknown> = {};
      if (testArgsJson.trim()) {
        parsedArgs = JSON.parse(testArgsJson);
      }
      const res = await api.plugins.testTool(idePluginId, testToolName, parsedArgs);
      setTestOutput(`[${res.ok ? "OK" : "ERROR"} · ${res.durationMs}ms]\n${res.output}`);
    } catch (e) {
      setTestOutput(`❌ 参数或试跑异常：${formatError(e)}`);
    } finally {
      setTestingTool(false);
    }
  };

  const activeIdePlugin = useMemo(
    () => installed.find((p) => p.id === idePluginId) ?? null,
    [idePluginId, installed],
  );

  return (
    <div className="space-y-6">
      {/* 顶部总览与六维沙箱状态卡 */}
      <div className="specular-card rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                <Blocks className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-base font-semibold text-[var(--fg-primary)]">
                  插件市场与创作者工坊
                </h2>
                <p className="text-xs text-[var(--fg-muted)]">
                  Cordis 式可逆微内核 · 128MB Worker 物理隔离沙箱 · 零代码 / AI / 二开全链路自进化生态
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <button
              type="button"
              disabled={busyId === "safe-mode"}
              onClick={async () => {
                const api = getBridge();
                if (!api?.plugins?.safeModeToggle) return;
                setBusyId("safe-mode");
                try {
                  const r = await api.plugins.safeModeToggle(!safeMode.active);
                  await refresh();
                  pushToast({
                    tone: r.active ? "warn" : "success",
                    title: r.active
                      ? `🛡️ 已进入安全模式（暂停 ${r.affected} 个插件）`
                      : `已退出安全模式（恢复 ${r.affected} 个插件）`,
                  });
                } finally {
                  setBusyId(null);
                }
              }}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium transition-colors disabled:opacity-50 ${
                safeMode.active
                  ? "border-amber-500/50 bg-amber-500/15 text-amber-400"
                  : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--fg-secondary)] hover:border-amber-500/40 hover:text-amber-400"
              }`}
              title="排障专用：一键暂停全部已启插件，排查完一键原样恢复"
            >
              <ShieldAlert className="h-3 w-3" />
              {safeMode.active ? `退出安全模式 (恢复 ${safeMode.savedCount})` : "安全模式"}
            </button>
            <button
              type="button"
              onClick={async () => {
                const r = await getBridge()?.plugins?.exportEcosystemProfile?.(true);
                if (r?.ok) {
                  pushToast({
                    tone: "success",
                    title: "已导出脱敏生态配置清单",
                    detail: `含 ${r.counts?.plugins ?? 0} 插件 · ${r.counts?.mcps ?? 0} MCP · ${r.counts?.skills ?? 0} 技能（零明文密钥）`,
                  });
                }
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
              title="将当前插件 + MCP + 技能导出为脱敏 JSON 清单，方便换机或分享给队友"
            >
              <Share2 className="h-3 w-3" />
              导出清单
            </button>
            <button
              type="button"
              onClick={async () => {
                const r = await getBridge()?.plugins?.importEcosystemProfile?.();
                if (r?.ok) {
                  await refresh();
                  pushToast({
                    tone: "success",
                    title: "已按生态清单完成复刻导入",
                    detail: `插件 ${(r.pluginResults ?? []).filter((x: any) => x.ok).length} · MCP ${(r.mcpResults ?? []).filter((x: any) => x.ok).length} · 技能 ${r.skillsImported ?? 0}`,
                  });
                }
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
              title="从脱敏 JSON 清单一键复刻插件、MCP 与技能"
            >
              <Download className="h-3 w-3" />
              复刻导入
            </button>
            <button
              type="button"
              disabled={checkingPulse}
              onClick={async () => {
                const api = getBridge();
                if (!api?.plugins?.checkEcosystemUpdates) return;
                setCheckingPulse(true);
                try {
                  const rep = await api.plugins.checkEcosystemUpdates();
                  setPulseReport(rep);
                  pushToast({
                    tone: rep.updatesAvailable > 0 ? "info" : "success",
                    title: rep.updatesAvailable > 0 ? `检测到 ${rep.updatesAvailable} 项插件/MCP 上游更新` : "全部已装插件与 MCP 均为最新版本",
                    detail: `已扫描 ${rep.items?.length ?? 0} 项生态组件`,
                  });
                } catch (e) {
                  pushToast({ tone: "error", title: "检查生态更新失败", detail: formatError(e) });
                } finally {
                  setCheckingPulse(false);
                }
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${checkingPulse ? "animate-spin" : ""}`} />
              {pulseReport ? `生态脉搏 · ${pulseReport.updatesAvailable} 可更新` : "检查上游更新"}
            </button>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium text-[var(--fg-secondary)]">
              <Package className="h-3 w-3 text-[var(--accent)]" />
              市场精选 {catalog.length}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium text-[var(--fg-secondary)]">
              <CheckCircle2 className="h-3 w-3 text-emerald-500" />
              已启用 {security.enabled}/{security.total}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 font-medium text-emerald-500">
              <ShieldCheck className="h-3 w-3" />
              Worker 沙箱保护 {security.workerSandboxed}
            </span>
          </div>
        </div>

        {/* 四大一级视图切换 */}
        <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-4">
          {(
            [
              ["market", "探索市场", Blocks],
              ["installed", `已装与运行态 (${installed.length})`, Cpu],
              ["creator", "零代码 & AI 造插件工坊", Sparkles],
              ["registries", "镜像源与直装导入", Globe],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition-all ${
                tab === id
                  ? "bg-[var(--accent)] text-white shadow-xs"
                  : "bg-[var(--bg-elevated)] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* ==================== 视图 1：探索插件市场（官方 + 四大公网开源生态实时搜索） ==================== */}
      {tab === "market" && (
        <div className="space-y-4">
          {/* G23 生态脉搏可更新提醒条（支持在线一键升级） */}
          {pulseReport && pulseReport.updatesAvailable > 0 && (
            <div className="specular-card flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-amber-400">
                  🔔 发现 {pulseReport.updatesAvailable} 项生态上游新版：
                </span>
                {pulseReport.items
                  .filter((i: any) => i.hasUpdate)
                  .map((u: any) => (
                    <button
                      key={`${u.kind}:${u.id}`}
                      type="button"
                      disabled={busyId === `upgrade:${u.id}`}
                      onClick={async () => {
                        const api = getBridge();
                        if (!api?.plugins?.upgradeEcosystemItem) return;
                        setBusyId(`upgrade:${u.id}`);
                        try {
                          const r = await api.plugins.upgradeEcosystemItem(u);
                          if (r?.requiresPermissionApproval && r?.permissionDiff) {
                            setPermApprovalModal({ specifier: u.id, diff: r.permissionDiff });
                          } else if (r?.ok) {
                            await refresh();
                            const rep = await api.plugins.checkEcosystemUpdates();
                            setPulseReport(rep);
                            pushToast({ tone: "success", title: `已升级「${u.name}」至 v${u.latestVersion}` });
                          } else {
                            pushToast({ tone: "error", title: `升级「${u.name}」失败`, detail: r?.error });
                          }
                        } finally {
                          setBusyId(null);
                        }
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-black hover:opacity-90 disabled:opacity-50"
                    >
                      {busyId === `upgrade:${u.id}` ? "升级中…" : `一键升级 ${u.name} (${u.currentVersion} → ${u.latestVersion})`}
                    </button>
                  ))}
              </div>
              <button type="button" onClick={() => setPulseReport(null)} className="cursor-pointer text-[var(--fg-muted)] hover:text-[var(--fg-primary)]">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* G23 场景组合包快捷入口 */}
          <div className="specular-card rounded-2xl p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--accent)]" />
                <span className="font-semibold text-[var(--fg-primary)]">跨生态即插即用场景组合包（官方插件 + 开源 MCP 一键成套装）</span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const next = !showBundles;
                  setShowBundles(next);
                  if (next && starterBundles.length === 0) {
                    const api = getBridge();
                    const list = await api?.plugins?.listStarterBundles?.().catch(() => []);
                    if (Array.isArray(list)) setStarterBundles(list);
                  }
                }}
                className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                {showBundles ? "收起组合包" : "展开 4 套精选组合包"}
              </button>
            </div>
            {showBundles && starterBundles.length > 0 && (
              <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {starterBundles.map((b: any) => (
                  <div key={b.id} className="flex items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                        <span>{b.name}</span>
                        <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--accent)]">{b.category}</span>
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--fg-muted)]">{b.tagline}</p>
                      <div className="mt-1.5 text-[10.5px] text-[var(--fg-secondary)]">
                        插件 {b.installedPlugins}/{b.plugins.length} · MCP {b.installedMcps}/{b.mcps.length}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyId === `bundle:${b.id}`}
                      onClick={async () => {
                        const api = getBridge();
                        if (!api?.plugins?.installStarterBundle) return;
                        setBusyId(`bundle:${b.id}`);
                        try {
                          const r = await api.plugins.installStarterBundle(b.id);
                          await refresh();
                          const list = await api.plugins.listStarterBundles();
                          if (Array.isArray(list)) setStarterBundles(list);
                          pushToast({
                            tone: "success",
                            title: `已成套安装「${b.name}」`,
                            detail: `插件 ${(r?.pluginResults ?? []).filter((x: any) => x.ok).length}/${b.plugins.length} · MCP ${(r?.mcpResults ?? []).filter((x: any) => x.ok).length}/${b.mcps.length}`,
                          });
                        } catch (e) {
                          pushToast({ tone: "error", title: "组合包安装异常", detail: formatError(e) });
                        } finally {
                          setBusyId(null);
                        }
                      }}
                      className="btn-apex-primary shrink-0 cursor-pointer rounded-lg px-3 py-1.5 text-[11px] font-medium disabled:opacity-50"
                    >
                      {busyId === `bundle:${b.id}` ? "安装中…" : "一键成套装"}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 五大生态来源切换条 */}
          <div className="flex flex-wrap items-center gap-1.5">
            {MARKET_SOURCES.map((src) => {
              const active = marketSource === src.id;
              return (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => setMarketSource(src.id)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                  }`}
                >
                  <span>{src.label}</span>
                  <span className="rounded bg-[var(--bg-canvas)]/70 px-1.5 py-0.5 font-mono text-[10px] opacity-80">
                    {src.id === "official" ? catalog.length : src.id === "dsh_catalog" && openStats.dsh_catalog?.total ? `${openStats.dsh_catalog.total.toLocaleString()}` : src.badge}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            {marketSource === "official" ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {CATEGORY_LABELS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCategory(c.id)}
                    className={`cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                      category === c.id
                        ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "bg-[var(--bg-surface)] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[var(--fg-muted)]">筛选：</span>
                {(
                  [
                    ["all", "全部"],
                    ["free", "⚡ 免密秒装"],
                    ["oauth", "🌐 远程/OAuth"],
                    ["installed", "✅ 已接入"],
                  ] as const
                ).map(([fid, flabel]) => (
                  <button
                    key={fid}
                    type="button"
                    onClick={() => setOpenFilter(fid)}
                    className={`cursor-pointer rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                      openFilter === fid
                        ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "bg-[var(--bg-surface)] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                    }`}
                  >
                    {flabel}
                  </button>
                ))}
                <span className="ml-1 text-[11px] text-[var(--fg-muted)]">速搜：</span>
                {QUICK_OPEN_CHIPS[marketSource].map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setQuery(chip)}
                    className={`cursor-pointer rounded-full px-2.5 py-0.5 font-mono text-[11px] transition-colors ${
                      query === chip
                        ? "bg-[var(--accent)] text-white"
                        : "bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                    }`}
                  >
                    {chip}
                  </button>
                ))}
              </div>
            )}

            <div className="flex min-w-64 flex-1 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 sm:max-w-sm">
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && marketSource !== "official") {
                    void runOpenSearch(marketSource, query);
                  }
                }}
                placeholder={MARKET_SOURCES.find((x) => x.id === marketSource)?.placeholder}
                className="w-full bg-transparent text-xs outline-none placeholder:text-[var(--fg-muted)]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="cursor-pointer text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
              {marketSource !== "official" && (
                <button
                  type="button"
                  disabled={openLoading}
                  onClick={() => void runOpenSearch(marketSource, query)}
                  className="cursor-pointer rounded-lg bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]"
                >
                  {openLoading ? "搜中…" : "搜索"}
                </button>
              )}
            </div>
          </div>

          {/* A) 公网开源生态结果区（MCP Registry / ClawHub / DSH 7986+ / GitHub / npm） */}
          {marketSource !== "official" ? (
            <div className="space-y-3">
              {openStats[marketSource]?.error && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-400">
                  ⚠️ 当前源请求受限或超时：{openStats[marketSource]?.error}（可检查代理网络或点击右侧「搜索」重试）
                </div>
              )}

              {openLoading ? (
                <div className="flex items-center justify-center gap-2 py-14 text-xs text-[var(--fg-muted)]">
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                  正在实时检索公网开源生态…
                </div>
              ) : openItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--fg-muted)]">
                  未检索到匹配结果，请换个英文或中文关键词试试。
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                  {openItems
                    .filter((item) => {
                      if (openFilter === "installed") return Boolean(item.alreadyInstalled);
                      if (openFilter === "oauth") return item.mcpPlan?.transport === "http";
                      if (openFilter === "free") {
                        return item.kind !== "mcp" || (item.mcpPlan?.envVars ?? []).length === 0;
                      }
                      return true;
                    })
                    .map((item) => {
                    const isBusy = busyId === item.uid;
                    return (
                      <div key={item.uid} className="specular-card flex flex-col justify-between rounded-2xl p-4">
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-sm font-semibold text-[var(--fg-primary)]">
                                  {item.name}
                                </span>
                                <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">
                                  {item.version}
                                </span>
                                {typeof item.stars === "number" && (
                                  <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-400">
                                    ★ {item.stars.toLocaleString()}
                                  </span>
                                )}
                                {typeof item.downloads === "number" && (
                                  <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-400">
                                    ↓ {item.downloads.toLocaleString()}
                                  </span>
                                )}
                              </div>
                              <div className="truncate text-[11px] text-[var(--fg-muted)]">
                                {item.id} · {item.author}
                              </div>
                            </div>
                          </div>

                          <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-[var(--fg-secondary)]">
                            {item.description}
                          </p>

                          <div className="mt-2.5 flex flex-wrap gap-1.5">
                            {/* 安装方式清晰徽标，装前一眼透明 */}
                            {item.kind === "mcp" ? (
                              <span
                                className={`rounded-lg px-2 py-0.5 text-[10.5px] font-medium ${
                                  (item.mcpPlan?.envVars ?? []).length > 0
                                    ? "bg-amber-500/15 text-amber-400"
                                    : item.mcpPlan?.transport === "http"
                                      ? "bg-sky-500/15 text-sky-400"
                                      : "bg-emerald-500/15 text-emerald-400"
                                }`}
                              >
                                {(item.mcpPlan?.envVars ?? []).length > 0
                                  ? `🔑 需填 ${item.mcpPlan.envVars.length} 项密钥`
                                  : item.mcpPlan?.transport === "http"
                                    ? "🌐 远程直连 / 支持 OAuth"
                                    : "⚡ 免密秒接"}
                              </span>
                            ) : item.kind === "skill" ? (
                              <span className="rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-medium text-emerald-400">
                                ⚡ 1 秒直装技能
                              </span>
                            ) : (
                              <span className="rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-medium text-emerald-400">
                                ⚡ 支持极速秒装 · 可选 AI 重构
                              </span>
                            )}
                            {(item.tags ?? []).map((t: string, idx: number) => (
                              <span
                                key={idx}
                                className="rounded-lg bg-[var(--bg-elevated)] px-2 py-0.5 text-[10.5px] text-[var(--fg-secondary)]"
                              >
                                {t}
                              </span>
                            ))}
                          </div>

                          <div className="mt-2.5 text-[10.5px] text-[var(--fg-muted)]">
                            {item.compatHint}
                          </div>
                        </div>

                        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
                          <div className="flex items-center gap-2">
                            {(item.homepage || item.repositoryUrl) && (
                              <a
                                href={item.repositoryUrl || item.homepage}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                              >
                                <ExternalLink className="h-3 w-3" />
                                开源主页
                              </a>
                            )}
                          </div>

                          {item.alreadyInstalled ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (item.kind === "mcp") setSpace("capabilities", "mcp");
                                else if (item.kind === "skill") setSpace("capabilities", "skills");
                                else setTab("installed");
                              }}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-500 hover:bg-emerald-500/25"
                              title="点击前往管理、停用或卸载"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              已接入 · 管理
                            </button>
                          ) : item.kind === "dsh_plugin" ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleInstallOpenItem(item, "ai")}
                                title="拉取仓库并用 AI 深度重构为完整定制版（过程中可随时跳过改秒装）"
                                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                              >
                                <Sparkles className="h-3 w-3 text-[var(--accent)]" />
                                AI 深度重构
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleInstallOpenItem(item, "instant")}
                                title="优先探测原生/SKILL.md/DSH 零改写垫片，2 秒内快速挂载可用版本"
                                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
                              >
                                {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                                {isBusy ? "安装中（见右下进度）" : "⚡ 一键秒装"}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleInstallOpenItem(item, "instant")}
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : item.kind === "mcp" ? (
                                <Plug className="h-3.5 w-3.5" />
                              ) : (
                                <Download className="h-3.5 w-3.5" />
                              )}
                              {isBusy
                                ? "接入中（见右下进度）"
                                : item.kind === "mcp"
                                  ? "一键接入 MCP"
                                  : "一键装进技能库"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : loading ? (
            <div className="py-12 text-center text-xs text-[var(--fg-muted)]">正在加载插件市场目录…</div>
          ) : bridgeMissing || loadError ? (
            <div className="specular-card rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6 text-center text-xs">
              <div className="text-sm font-semibold text-amber-400">
                {bridgeMissing ? "Electron 主进程仍是旧版本，尚未加载插件微内核" : "插件市场 IPC 读取失败"}
              </div>
              <p className="mt-1.5 text-[var(--fg-secondary)]">
                {bridgeMissing
                  ? "前端页面已热刷新为最新代码，但运行中的 Electron 主进程尚未重启。请退出当前应用并重新运行 bun start（或 bun run dev）即可立即显示全部官方插件市场与工坊。"
                  : loadError}
              </p>
              <button
                type="button"
                onClick={() => void refresh()}
                className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 font-semibold text-black hover:opacity-90"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重新检测连接
              </button>
            </div>
          ) : filteredCatalog.length === 0 ? (
            <div className="py-12 text-center text-xs text-[var(--fg-muted)]">
              当前筛选条件下没有匹配的插件，请清空搜索词或切换「全部」分类。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {filteredCatalog.map((item) => {
                const isBusy = busyId === item.id || busyId === `fork:${item.id}`;
                return (
                  <div
                    key={item.id}
                    className="specular-card flex flex-col justify-between rounded-2xl p-4 transition-all"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-bold text-white"
                            style={{ backgroundColor: item.badgeColor || "#3b82f6" }}
                          >
                            {item.badgeText || item.name.slice(0, 2)}
                          </span>
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-semibold text-[var(--fg-primary)]">
                                {item.name}
                              </span>
                              <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">
                                v{item.version}
                              </span>
                              {item.trustTier === "official" && (
                                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-500">
                                  官方认证
                                </span>
                              )}
                              {item.trustTier === "verified" && (
                                <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] font-semibold text-blue-400">
                                  签名校验
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[var(--fg-muted)]">
                              {item.id} · {item.author}
                            </div>
                          </div>
                        </div>
                      </div>

                      <p className="mt-2.5 text-xs leading-relaxed text-[var(--fg-secondary)]">
                        {item.description}
                      </p>

                      {Array.isArray(item.highlights) && item.highlights.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {item.highlights.map((h: string, i: number) => (
                            <span
                              key={i}
                              className="rounded-lg bg-[var(--bg-elevated)] px-2 py-0.5 text-[10.5px] text-[var(--fg-secondary)]"
                            >
                              ✦ {h}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="mt-3 flex flex-wrap items-center gap-1 text-[10px] text-[var(--fg-muted)]">
                        <span>权限声明：</span>
                        {(item.permissions ?? []).map((p: string) => (
                          <span
                            key={p}
                            className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono"
                          >
                            {p}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handlePreviewSource(item.id, item.name)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                        >
                          <Eye className="h-3 w-3" />
                          源码审计
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleFork(item.id, item.name)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                          title="一键复制为我的本地插件并自由魔改逻辑或面板"
                        >
                          <GitFork className="h-3 w-3" />
                          克隆二开
                        </button>
                      </div>

                      {item.installed && !item.hasUpdate ? (
                        <button
                          type="button"
                          onClick={() => setTab("installed")}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-500"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          已安装 · 管理
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleInstall(item.id)}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
                        >
                          <Download className="h-3.5 w-3.5" />
                          {isBusy ? "安装中…" : item.hasUpdate ? `升级至 v${item.version}` : "一键安装"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== 视图 2：已装插件与沙箱运行态 ==================== */}
      {tab === "installed" && (
        <div className="space-y-3.5">
          {installed.length === 0 ? (
            <div className="specular-card rounded-2xl p-10 text-center">
              <div className="text-sm font-semibold text-[var(--fg-primary)]">尚未安装任何插件</div>
              <p className="mt-1 text-xs text-[var(--fg-muted)]">
                你可以从「探索市场」一键秒装官方全栈插件，或在「造插件工坊」零代码 / 用 AI 现场创建一个。
              </p>
              <div className="mt-4 flex justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setTab("market")}
                  className="cursor-pointer rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white"
                >
                  浏览插件市场
                </button>
                <button
                  type="button"
                  onClick={() => setTab("creator")}
                  className="cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--fg-primary)]"
                >
                  自己创建一个插件
                </button>
              </div>
            </div>
          ) : (
            installed.map((p) => {
              const api = getBridge();
              const stagePanel =
                p.registeredPanels?.find((x: any) => x.slot === "stage") ||
                p.manifest?.contributes?.panels?.find((x: any) => x.slot === "stage");
              return (
                <div key={p.id} className="specular-card space-y-3 rounded-2xl p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--fg-primary)]">
                          {p.manifest.name}
                        </span>
                        <span className="font-mono text-[11px] text-[var(--fg-muted)]">
                          {p.id}@{p.manifest.version}
                        </span>
                        {p.manifest.forkedFrom && (
                          <span className="rounded-full bg-purple-500/15 px-2 py-0.5 text-[10px] font-medium text-purple-400">
                            二开自 {p.manifest.forkedFrom}
                          </span>
                        )}
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            p.status === "active" || p.status === "lazy"
                              ? "bg-emerald-500/15 text-emerald-500"
                              : p.status === "needs_secret" || p.status === "untrusted_workspace"
                                ? "bg-amber-500/15 text-amber-500"
                                : p.status === "crashed" || p.status === "error"
                                  ? "bg-rose-500/15 text-rose-500"
                                  : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                          }`}
                        >
                          {p.status === "active"
                            ? "已激活运行"
                            : p.status === "lazy"
                              ? "按需懒就绪 (0 内存占用)"
                              : p.status === "needs_secret"
                                ? "待填必填密钥"
                                : p.status === "untrusted_workspace"
                                  ? "工作区插件待信任"
                                  : p.status === "crashed"
                                    ? "沙箱已熔断隔离"
                                    : p.status === "error"
                                      ? "加载异常"
                                      : "已停用"}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[var(--fg-secondary)]">{p.manifest.description}</p>
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        value={p.executionMode}
                        onChange={(e) => {
                          void api?.plugins
                            ?.setExecutionMode(p.id, e.target.value as "worker" | "in-process")
                            .then(() => refresh())
                            .catch((err) =>
                              pushToast({ tone: "error", title: "切换沙箱模式失败", detail: formatError(err) }),
                            );
                        }}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] outline-none"
                        title="切换执行隔离模式"
                      >
                        <option value="worker">🛡️ Worker 128MB 沙箱</option>
                        <option value="in-process">⚡ 进程内极速模式</option>
                      </select>

                      <button
                        type="button"
                        disabled={busyId === `toggle:${p.id}`}
                        onClick={async () => {
                          if (!api?.plugins?.setEnabled) return;
                          const nextEnabled = !p.enabled;
                          setBusyId(`toggle:${p.id}`);
                          try {
                            await api.plugins.setEnabled(p.id, nextEnabled);
                            if (!nextEnabled && useAppStore.getState().activePluginPanel?.pluginId === p.id) {
                              setActivePluginPanel(null);
                            }
                            await refresh();
                            pushToast({
                              tone: nextEnabled ? "success" : "info",
                              title: nextEnabled
                                ? `已启用插件「${p.manifest.name}」`
                                : `已停用插件「${p.manifest.name}」`,
                              detail: nextEnabled
                                ? "已重新挂载工具、钩子与舞台面板"
                                : "已停止 Worker 沙箱并摘除全部工具与钩子，配置和数据已保留",
                            });
                          } catch (err) {
                            pushToast({ tone: "error", title: "切换启停状态失败", detail: formatError(err) });
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className={`inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                          p.enabled
                            ? "bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25"
                            : "bg-[var(--bg-elevated)] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                        }`}
                      >
                        {busyId === `toggle:${p.id}` && <Loader2 className="h-3 w-3 animate-spin" />}
                        {p.enabled ? "已启用（点停用）" : "已停用（点启用）"}
                      </button>
                    </div>
                  </div>

                  {/* 工作区未信任插件安全确认栏 */}
                  {p.status === "untrusted_workspace" && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-400">
                      <span>
                        发现当前仓库自带工作区插件（申请权限：{(p.manifest.permissions ?? []).join(", ") || "无"}），为防恶意代码自动执行，需你确认信任后激活。
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void api?.plugins?.trustWorkspace(p.id).then(() => {
                            pushToast({ tone: "success", title: `已信任并激活「${p.manifest.name}」` });
                            void refresh();
                          });
                        }}
                        className="cursor-pointer rounded-lg bg-amber-500 px-3 py-1.5 font-medium text-black"
                      >
                        信任并激活
                      </button>
                    </div>
                  )}

                  {/* 人话报错诊断卡 + 一键补权限 / 一键 AI 自愈 */}
                  {p.diagnostic && (
                    <div className="space-y-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5 font-semibold text-rose-400">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            {p.diagnostic.summary}
                          </div>
                          <div className="text-[11px] text-[var(--fg-secondary)]">
                            建议：{p.diagnostic.suggestion}
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          {p.diagnostic.missingPermission && (
                            <button
                              type="button"
                              onClick={() => {
                                void api?.plugins
                                  ?.grantPermission(p.id, p.diagnostic.missingPermission)
                                  .then(() => {
                                    pushToast({
                                      tone: "success",
                                      title: `已授予权限 "${p.diagnostic.missingPermission}" 并完成热重载`,
                                    });
                                    void refresh();
                                  });
                              }}
                              className="cursor-pointer rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-black hover:opacity-90"
                            >
                              ⚡ 一键补齐 "{p.diagnostic.missingPermission}" 权限
                            </button>
                          )}
                          {p.diagnostic.fixableByAi && (
                            <button
                              type="button"
                              disabled={aiGenerating}
                              onClick={() =>
                                void handleAiCreateOrRefine(
                                  `请修复当前报错并保持功能不变：${p.diagnostic.summary}`,
                                  p.id,
                                )
                              }
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-90"
                            >
                              <Wrench className="h-3 w-3" />
                              {aiGenerating ? "AI 自愈中…" : "一键让 AI 修好"}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 贡献能力与运行遥测指标 */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-[11px] text-[var(--fg-muted)]">
                    <div className="flex flex-wrap items-center gap-3">
                      <span>
                        工具:{" "}
                        <strong className="text-[var(--fg-primary)]">
                          {p.registeredTools?.map((t: any) => t.exposedName).join(", ") || "无"}
                        </strong>
                      </span>
                      <span>
                        钩子:{" "}
                        <strong className="text-[var(--fg-primary)]">
                          {p.registeredHooks?.join(", ") || "无"}
                        </strong>
                      </span>
                      <span>
                        调用 {p.telemetry?.toolCalls ?? 0} 次 · 均耗时 {p.telemetry?.avgLatencyMs ?? 0}ms
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {stagePanel && p.enabled && (
                        <button
                          type="button"
                          onClick={() => {
                            setSpace("chat");
                            setActivePluginPanel({ pluginId: p.id, panelId: stagePanel.id });
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 font-medium text-[var(--accent)] hover:opacity-90"
                        >
                          <Layers className="h-3 w-3" />
                          打开舞台面板
                        </button>
                      )}
                      {((p.manifest.configSchema?.length ?? 0) > 0 || (p.manifest.secrets?.length ?? 0) > 0) && (
                        <button
                          type="button"
                          onClick={() => openConfigDrawer(p)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                        >
                          <Sliders className="h-3 w-3" />
                          设置与密钥
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void loadPluginIntoIde(p.id)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                      >
                        <Code2 className="h-3 w-3" />
                        编辑与试跑
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleFork(p.id, p.manifest.name)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                      >
                        <GitFork className="h-3 w-3" />
                        克隆二开
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void api?.plugins?.healthcheck(p.id).then((hc) => {
                            pushToast({
                              tone: hc.ok ? "success" : "error",
                              title: `自检 ${hc.ok ? "通过" : "未通过"} (${hc.latencyMs}ms)`,
                              detail: hc.message,
                            });
                            void refresh();
                          });
                        }}
                        className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                      >
                        诊断自检
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void api?.plugins?.reload(p.id).then(() => {
                            pushToast({ tone: "success", title: `已热重载「${p.manifest.name}」` });
                            void refresh();
                          });
                        }}
                        className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                        title="热重载插件"
                      >
                        <RefreshCw className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void api?.plugins
                            ?.exportBundle(p.id, true)
                            .then((r) =>
                              pushToast({
                                tone: "success",
                                title: "已打包导出 .hplugin.tgz 分享包",
                                detail: r.path,
                              }),
                            )
                            .catch((err) =>
                              pushToast({ tone: "error", title: "导出失败", detail: formatError(err) }),
                            );
                        }}
                        className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                        title="打包导出 .hplugin.tgz 分享给队友"
                      >
                        <Share2 className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setUninstallModal({ plugin: p, purgeData: true })}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-500/25 bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-rose-400 hover:bg-rose-500/15"
                        title="卸载插件（支持选择是否清除本地数据）"
                      >
                        <Trash2 className="h-3 w-3" />
                        卸载
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ==================== 视图 3：四阶零门槛创作者工坊 ==================== */}
      {tab === "creator" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ["ai", "✨ AI 一句话造插件 & 连续微调", Wand2],
                ["nocode", "🧩 零代码可视化表单拼装器", Layers],
                ["ide", "💻 内置多文件源码 IDE & 在线试跑台", Code2],
              ] as const
            ).map(([m, label, Icon]) => (
              <button
                key={m}
                type="button"
                onClick={() => setCreatorMode(m)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition-all ${
                  creatorMode === m
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          {/* 子模式 A：AI 一句话创建或迭代改插件 */}
          {creatorMode === "ai" && (
            <div className="specular-card space-y-4 rounded-2xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--fg-primary)]">
                    对标并超越 DSH Creator Mode：自然语言直接编译全栈插件
                  </h3>
                  <p className="text-xs text-[var(--fg-muted)]">
                    描述你想要的工具、拦截规则或右侧可视化交互面板，AI 将自动生成 TypeScript 源码与沙箱 UI 并当场热挂载。
                  </p>
                </div>
                <select
                  value={aiTargetId}
                  onChange={(e) => setAiTargetId(e.target.value)}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none"
                >
                  <option value="">➕ 全新创建一个插件</option>
                  {installed.map((p) => (
                    <option key={p.id} value={p.id}>
                      ✏️ 在「{p.manifest.name}」基础上继续微调改造
                    </option>
                  ))}
                </select>
              </div>

              <textarea
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                rows={4}
                placeholder={
                  aiTargetId
                    ? "告诉 AI 你想在这个插件上改什么（例如：给面板加一个搜索筛选框，再加一个导出 Markdown 的工具）…"
                    : "例如：帮我做一个能解析 JWT Token 过期时间与载荷字段的工具，并在右侧舞台配一个实时解码器面板…"
                }
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs leading-relaxed outline-none focus:border-[var(--accent)]"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[var(--fg-muted)]">灵感示例：</span>
                  {AI_IDEAS.map((idea, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setAiPrompt(idea)}
                      className="cursor-pointer rounded-lg bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                    >
                      示例 {idx + 1}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={aiGenerating}
                  onClick={() => void handleAiCreateOrRefine()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {aiGenerating
                    ? "正在生成并热挂载…"
                    : aiTargetId
                      ? "让 AI 微调并热重载"
                      : "一键生成并热挂载插件"}
                </button>
              </div>
            </div>
          )}

          {/* 子模式 B：零代码可视化表单拼装器 */}
          {creatorMode === "nocode" && (
            <div className="specular-card space-y-4 rounded-2xl p-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--fg-primary)]">
                    零代码可视化插件拼装器（No-Code Builder）
                  </h3>
                  <p className="text-[11.5px] text-[var(--fg-muted)]">
                    无需写一行代码，勾选拼装 API 工具、提示词护栏、敏感词脱敏与右侧监控面板，系统自动编译成标准 TypeScript 插件。
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {templates.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => applyStarterTemplate(tpl)}
                      className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                    >
                      套用模板：{tpl.title}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-[var(--fg-secondary)]">插件名称 *</label>
                  <input
                    value={ncName}
                    onChange={(e) => setNcName(e.target.value)}
                    placeholder="如：公司工单查询器"
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[var(--fg-secondary)]">用途说明（智能体靠它判断何时调用）</label>
                  <input
                    value={ncDesc}
                    onChange={(e) => setNcDesc(e.target.value)}
                    placeholder="如：查询线上工单状态并在右侧面板展示历史报文"
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-3">
                <div className="font-semibold text-[var(--fg-primary)]">① 可选：挂载 HTTP / REST API 工具</div>
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-4">
                  <input
                    value={ncToolName}
                    onChange={(e) => setNcToolName(e.target.value)}
                    placeholder="工具名 (如 ticket.get)"
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 outline-none"
                  />
                  <select
                    value={ncMethod}
                    onChange={(e) => setNcMethod(e.target.value as "GET" | "POST")}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 outline-none"
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                  </select>
                  <input
                    value={ncUrl}
                    onChange={(e) => setNcUrl(e.target.value)}
                    placeholder="https://api.example.com/items/{id}"
                    className="md:col-span-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 outline-none"
                  />
                </div>
                <input
                  value={ncSecretKey}
                  onChange={(e) => setNcSecretKey(e.target.value)}
                  placeholder="可选：所需 Keychain 密钥名（如 TICKET_API_KEY，自动存入 macOS 钥匙串并注入 Authorization 头）"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-2">
                  <div className="font-semibold text-[var(--fg-primary)]">② 可选：提示词规范自动注入 (beforePrompt)</div>
                  <textarea
                    value={ncPromptRule}
                    onChange={(e) => setNcPromptRule(e.target.value)}
                    rows={2}
                    placeholder="每次回答前自动附加给智能体的团队规范或背景事实…"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 outline-none"
                  />
                </div>
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-2">
                  <div className="font-semibold text-[var(--fg-primary)]">③ 可选：工具输出敏感词屏蔽 (afterToolCall)</div>
                  <input
                    value={ncBlockedWords}
                    onChange={(e) => setNcBlockedWords(e.target.value)}
                    placeholder="用逗号分隔需自动打码的词（如 ProjectX, 内部机密代号）"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 outline-none"
                  />
                  <input
                    value={ncSlash}
                    onChange={(e) => setNcSlash(e.target.value)}
                    placeholder="可选 ⌘K 快捷命令（如 /check-ticket）"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--fg-secondary)]">
                  <input
                    type="checkbox"
                    checked={ncPanelEnabled}
                    onChange={(e) => setNcPanelEnabled(e.target.checked)}
                  />
                  同步生成右侧 LiveStage 实时可视化面板
                  {ncPanelEnabled && (
                    <input
                      value={ncPanelTitle}
                      onChange={(e) => setNcPanelTitle(e.target.value)}
                      placeholder="自定义面板标题"
                      className="ml-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs outline-none"
                    />
                  )}
                </label>

                <button
                  type="button"
                  disabled={busyId === "nocode"}
                  onClick={() => void handleCompileNoCode()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {busyId === "nocode" ? "编译挂载中…" : "零代码编译并立即启用"}
                </button>
              </div>
            </div>
          )}

          {/* 子模式 C：内置多文件源码 IDE + 同屏工具在线试跑台 */}
          {creatorMode === "ide" && (
            <div className="specular-card space-y-4 rounded-2xl p-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[var(--fg-primary)]">选择要编辑/调试的已装插件：</span>
                  <select
                    value={idePluginId}
                    onChange={(e) => void loadPluginIntoIde(e.target.value)}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs outline-none"
                  >
                    <option value="">-- 请选择一个已装插件 --</option>
                    {installed.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.manifest.name} ({p.id})
                      </option>
                    ))}
                  </select>
                </div>

                {idePluginId && (
                  <button
                    type="button"
                    disabled={ideSaving}
                    onClick={() => void handleSaveIdeFile()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${ideSaving ? "animate-spin" : ""}`} />
                    {ideSaving ? "保存重载中…" : "保存并毫秒级热重载"}
                  </button>
                )}
              </div>

              {!idePluginId ? (
                <div className="py-10 text-center text-[var(--fg-muted)]">
                  可先从「探索市场」点任意插件的「克隆二开」，或上方选择一个已装插件即可在此直接改代码与在线试跑。
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
                  <div className="lg:col-span-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {Object.keys(ideFiles).map((fname) => (
                        <button
                          key={fname}
                          type="button"
                          onClick={() => {
                            setIdeActiveFile(fname);
                            setIdeCode(ideFiles[fname] ?? "");
                          }}
                          className={`cursor-pointer rounded-lg px-2.5 py-1 font-mono text-[11px] ${
                            ideActiveFile === fname
                              ? "bg-[var(--accent)] text-white"
                              : "bg-[var(--bg-elevated)] text-[var(--fg-secondary)]"
                          }`}
                        >
                          {fname}
                        </button>
                      ))}
                    </div>
                    <textarea
                      value={ideCode}
                      onChange={(e) => setIdeCode(e.target.value)}
                      rows={16}
                      spellCheck={false}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 font-mono text-[11.5px] leading-relaxed outline-none focus:border-[var(--accent)]"
                    />
                  </div>

                  <div className="lg:col-span-2 space-y-3">
                    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-2.5">
                      <div className="font-semibold text-[var(--fg-primary)]">🧪 沙箱工具在线试跑台</div>
                      <input
                        value={testToolName}
                        onChange={(e) => setTestToolName(e.target.value)}
                        placeholder="要测试的工具名 (如 focus.start)"
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11.5px] outline-none"
                      />
                      <textarea
                        value={testArgsJson}
                        onChange={(e) => setTestArgsJson(e.target.value)}
                        rows={4}
                        spellCheck={false}
                        placeholder='{"goal": "测试任务"}'
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 font-mono text-[11px] outline-none"
                      />
                      <button
                        type="button"
                        disabled={testingTool || !testToolName.trim()}
                        onClick={() => void handleRunTestTool()}
                        className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
                      >
                        <Play className="h-3.5 w-3.5" />
                        {testingTool ? "沙箱执行中…" : "立即试跑工具"}
                      </button>
                      {testOutput && (
                        <pre className="max-h-36 overflow-auto rounded-lg bg-[var(--bg-elevated)] p-2.5 font-mono text-[11px] whitespace-pre-wrap text-[var(--fg-primary)]">
                          {testOutput}
                        </pre>
                      )}
                    </div>

                    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-1.5">
                      <div className="font-semibold text-[var(--fg-primary)]">实时沙箱控制台日志</div>
                      <div className="max-h-36 overflow-auto space-y-1 font-mono text-[10.5px] text-[var(--fg-muted)]">
                        {(activeIdePlugin?.logs ?? []).length === 0 ? (
                          <div>暂无日志输出</div>
                        ) : (
                          (activeIdePlugin?.logs ?? []).slice(-15).map((l: any, idx: number) => (
                            <div
                              key={idx}
                              className={
                                l.level === "error"
                                  ? "text-rose-400"
                                  : l.level === "warn"
                                    ? "text-amber-400"
                                    : ""
                              }
                            >
                              [{l.level}] {l.message}
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== 视图 4：四源联邦直装与镜像源管理 ==================== */}
      {tab === "registries" && (
        <div className="space-y-4 text-xs">
          {/* G23 跨生态插件包一键原生直装（Claude Code / Cursor / AGENTS.md / DSH Cordis 垫片） */}
          <div className="specular-card space-y-3 rounded-2xl p-5">
            <h3 className="text-sm font-semibold text-[var(--fg-primary)]">
              跨生态插件包原生直装（Claude Code Plugin / Cursor Rules / AGENTS.md / DSH 垫片）
            </h3>
            <p className="text-[11.5px] text-[var(--fg-muted)]">
              输入任意 GitHub <code>owner/repo</code> 或选择本机目录：自动识别 <code>.claude-plugin/plugin.json</code>、内嵌 <code>.mcp.json</code>、<code>skills/*/SKILL.md</code>、<code>.cursor/rules/*.mdc</code>、<code>AGENTS.md</code>，以及直接用 Worker 垫片零改写运行标准 DSH/Cordis 插件！
            </p>
            <div className="flex flex-wrap gap-2">
              <input
                value={crossPkgInput}
                onChange={(e) => setCrossPkgInput(e.target.value)}
                placeholder="输入 GitHub owner/repo（如 anthropics/skills）或本机目录绝对路径"
                className="min-w-64 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={async () => {
                  const api = getBridge();
                  const pick = await api?.plugins?.pickLocalDir?.();
                  if (pick && !pick.canceled && pick.path) setCrossPkgInput(pick.path);
                }}
                className="cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
              >
                选本机目录
              </button>
              <button
                type="button"
                disabled={!crossPkgInput.trim() || busyId === "cross-pkg"}
                onClick={async () => {
                  const api = getBridge();
                  if (!api?.plugins?.importExternalPackage) return;
                  const val = crossPkgInput.trim();
                  const isLocal = val.startsWith("/") || val.startsWith("~") || /^[A-Za-z]:\\/.test(val);
                  setBusyId("cross-pkg");
                  try {
                    const r = await api.plugins.importExternalPackage(
                      isLocal ? { localDir: val } : { githubRepo: val.replace(/^github:/i, "") },
                    );
                    if (r?.ok) {
                      await refresh();
                      pushToast({
                        tone: "success",
                        title: `已原生导入跨生态包「${r.name}」（${r.kind}）`,
                        detail: `技能 ${r.installedSkills?.length ?? 0} · MCP ${r.installedMcps?.length ?? 0}${r.installedPluginId ? ` · DSH 垫片插件 ${r.installedPluginId}` : ""}`,
                      });
                      setCrossPkgInput("");
                    } else {
                      pushToast({ tone: "warn", title: "未识别出可导入项", detail: r?.error });
                    }
                  } catch (e) {
                    pushToast({ tone: "error", title: "跨生态包直装失败", detail: formatError(e) });
                  } finally {
                    setBusyId(null);
                  }
                }}
                className="btn-apex-primary cursor-pointer rounded-xl px-4 py-2 font-semibold disabled:opacity-50"
              >
                {busyId === "cross-pkg" ? "解析挂载中…" : "识别并一键直装"}
              </button>
            </div>
          </div>

          <div className="specular-card space-y-3 rounded-2xl p-5">
            <h3 className="text-sm font-semibold text-[var(--fg-primary)]">
              GitHub / npm / 本地开发软链 (`link:`) / `.hplugin.tgz` 离线包一键直装
            </h3>
            <p className="text-[11.5px] text-[var(--fg-muted)]">
              支持直接输入 <code>github:owner/repo</code>、<code>npm:package-name</code>、<code>link:/本地目录</code>，也可以把队友发来的 <code>.hplugin.tgz</code> 直接从 Finder 拖进窗口任意位置安装！
            </p>
            <div className="flex flex-wrap gap-2">
              <input
                value={directSpec}
                onChange={(e) => setDirectSpec(e.target.value)}
                placeholder="输入 github:owner/repo#v1.0.0 或 npm:harness-plugin-demo 或 link:/path/to/plugin"
                className="min-w-64 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                disabled={!directSpec.trim() || Boolean(busyId)}
                onClick={() => void handleInstall(directSpec.trim())}
                className="cursor-pointer rounded-xl bg-[var(--accent)] px-4 py-2 font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                立即拉取并安装
              </button>
              <button
                type="button"
                onClick={async () => {
                  const r = await getBridge()?.plugins?.pickLocalDir();
                  if (r && !r.canceled && r.path) {
                    await handleInstall(`link:${r.path}`);
                  }
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 font-medium text-[var(--fg-primary)]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                挂载本地开发目录 (link:)
              </button>
              <button
                type="button"
                onClick={async () => {
                  const r = await getBridge()?.plugins?.pickBundleFile();
                  if (r && !r.canceled && r.path) {
                    await handleInstall(r.path);
                  }
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 font-medium text-[var(--fg-primary)]"
              >
                <Package className="h-3.5 w-3.5" />
                导入 .hplugin.tgz 包
              </button>
            </div>
          </div>

          <div className="specular-card space-y-3 rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-[var(--fg-primary)]">联邦插件市场索引源（支持企业私有源）</h3>
                <p className="text-[11.5px] text-[var(--fg-muted)]">
                  可订阅社区或企业内网托管的静态 <code>registry.json</code>，所有外部包均经过 SHA-256 完整性校验与 Worker 沙箱隔离。
                </p>
              </div>
              <button
                type="button"
                disabled={syncingRegs}
                onClick={async () => {
                  setSyncingRegs(true);
                  try {
                    const r = await getBridge()?.plugins?.syncRegistries();
                    await refresh();
                    pushToast({ tone: "success", title: `已同步 ${r?.synced ?? 0} 个远程索引源` });
                  } finally {
                    setSyncingRegs(false);
                  }
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingRegs ? "animate-spin" : ""}`} />
                同步远程索引
              </button>
            </div>

            <div className="space-y-2">
              {registries.map((reg) => (
                <div
                  key={reg.id}
                  className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5"
                >
                  <div>
                    <div className="font-medium text-[var(--fg-primary)]">
                      {reg.name}{" "}
                      {reg.builtin && (
                        <span className="ml-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-500">
                          内置
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-[var(--fg-muted)]">
                      {reg.indexUrl} · 收录 {reg.itemCount ?? 0} 款
                      {reg.lastError ? ` · ⚠️ ${reg.lastError}` : ""}
                    </div>
                  </div>
                  {!reg.builtin && (
                    <button
                      type="button"
                      onClick={() => {
                        void getBridge()?.plugins?.removeRegistry(reg.id).then(() => refresh());
                      }}
                      className="cursor-pointer rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/15"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <input
                value={newRegName}
                onChange={(e) => setNewRegName(e.target.value)}
                placeholder="私有/社区源名称（如：公司内网插件源）"
                className="w-52 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 outline-none"
              />
              <input
                value={newRegUrl}
                onChange={(e) => setNewRegUrl(e.target.value)}
                placeholder="https://plugins.example.com/registry.json"
                className="min-w-60 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono outline-none"
              />
              <button
                type="button"
                disabled={!newRegUrl.trim()}
                onClick={async () => {
                  try {
                    await getBridge()?.plugins?.addRegistry({
                      name: newRegName.trim() || newRegUrl.trim(),
                      indexUrl: newRegUrl.trim(),
                    });
                    setNewRegName("");
                    setNewRegUrl("");
                    await refresh();
                    pushToast({ tone: "success", title: "已添加并同步插件市场源" });
                  } catch (e) {
                    pushToast({ tone: "error", title: "添加市场源失败", detail: formatError(e) });
                  }
                }}
                className="cursor-pointer rounded-xl bg-[var(--bg-elevated)] px-3.5 py-1.5 font-medium text-[var(--fg-primary)] hover:opacity-90 disabled:opacity-50"
              >
                添加索引源
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 弹窗 1：源码透明审计预览 ==================== */}
      {previewTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setPreviewTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="craft-float flex max-h-[84vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
              <div className="text-sm font-semibold text-[var(--fg-primary)]">
                源码透明审计 · {previewTarget.title}
              </div>
              <button
                type="button"
                onClick={() => setPreviewTarget(null)}
                className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2">
              {Object.keys(previewTarget.files).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setPreviewActiveFile(f)}
                  className={`cursor-pointer rounded-lg px-2.5 py-1 font-mono text-[11px] ${
                    previewActiveFile === f
                      ? "bg-[var(--accent)] text-white"
                      : "bg-[var(--bg-elevated)] text-[var(--fg-secondary)]"
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
            <pre className="flex-1 overflow-auto bg-[var(--bg-canvas)] p-4 font-mono text-[11.5px] leading-relaxed text-[var(--fg-primary)]">
              {previewTarget.files[previewActiveFile] ?? ""}
            </pre>
          </div>
        </div>
      )}

      {/* ==================== 弹窗 2：零代码配置表单 & Keychain 密钥引导卡 ==================== */}
      {configPlugin && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setConfigPlugin(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="craft-float w-full max-w-md space-y-4 rounded-2xl p-5 text-xs"
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-[var(--fg-primary)]">
                配置插件 · {configPlugin.manifest.name}
              </div>
              <button
                type="button"
                onClick={() => setConfigPlugin(null)}
                className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {(configPlugin.manifest.secrets ?? []).length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                  <KeyRound className="h-3.5 w-3.5 text-amber-500" />
                  macOS 钥匙串加密凭证（仅本插件声明作用域可读）
                </div>
                {(configPlugin.manifest.secrets ?? []).map((sec: any) => (
                  <div key={sec.key}>
                    <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                      {sec.label} ({sec.key}) {sec.required ? "*" : ""}
                    </label>
                    <input
                      type="password"
                      value={secretForm[sec.key] ?? ""}
                      onChange={(e) => setSecretForm((prev) => ({ ...prev, [sec.key]: e.target.value }))}
                      placeholder={
                        (configPlugin.configuredSecrets ?? []).includes(sec.key)
                          ? "已安全存储在 Keychain（留空保持不变）"
                          : sec.placeholder || "输入密钥…"
                      }
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                ))}
              </div>
            )}

            {(configPlugin.manifest.configSchema ?? []).map((field: any) => (
              <div key={field.key}>
                <label className="mb-1 block font-medium text-[var(--fg-secondary)]">{field.label}</label>
                {field.type === "select" ? (
                  <select
                    value={String(configForm[field.key] ?? field.default ?? "")}
                    onChange={(e) => setConfigForm((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none"
                  >
                    {(field.options ?? []).map((o: any) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : field.type === "boolean" ? (
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={Boolean(configForm[field.key] ?? field.default)}
                      onChange={(e) => setConfigForm((prev) => ({ ...prev, [field.key]: e.target.checked }))}
                    />
                    <span>启用</span>
                  </label>
                ) : (
                  <input
                    type={field.type === "number" ? "number" : "text"}
                    value={String(configForm[field.key] ?? field.default ?? "")}
                    onChange={(e) =>
                      setConfigForm((prev) => ({
                        ...prev,
                        [field.key]: field.type === "number" ? Number(e.target.value) : e.target.value,
                      }))
                    }
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--accent)]"
                  />
                )}
                {field.description && (
                  <p className="mt-1 text-[10.5px] text-[var(--fg-muted)]">{field.description}</p>
                )}
              </div>
            ))}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfigPlugin(null)}
                className="cursor-pointer rounded-xl border border-[var(--border-subtle)] px-3.5 py-2"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleSaveConfigAndSecrets()}
                className="cursor-pointer rounded-xl bg-[var(--accent)] px-4 py-2 font-medium text-white"
              >
                保存并执行连通自检
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 弹窗 3：升级权限增量审批门控 ==================== */}
      {permApprovalModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="craft-float w-full max-w-md space-y-4 rounded-2xl p-5 text-xs">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-400">
              <ShieldAlert className="h-4 w-4" />
              插件升级新增权限确认
            </div>
            <p className="leading-relaxed text-[var(--fg-secondary)]">
              新版本 <code>v{permApprovalModal.diff.nextVersion}</code> 相比当前已装版本申请了以下新增能力权限：
            </p>
            <div className="flex flex-wrap gap-1.5">
              {(permApprovalModal.diff.addedPermissions ?? []).map((p: string) => (
                <span
                  key={p}
                  className="rounded-lg bg-amber-500/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-amber-400"
                >
                  + {p}
                </span>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPermApprovalModal(null)}
                className="cursor-pointer rounded-xl border border-[var(--border-subtle)] px-3.5 py-2"
              >
                拒绝升级
              </button>
              <button
                type="button"
                onClick={() => {
                  const spec = permApprovalModal.specifier;
                  setPermApprovalModal(null);
                  void handleInstall(spec, true);
                }}
                className="cursor-pointer rounded-xl bg-amber-500 px-4 py-2 font-semibold text-black"
              >
                批准权限并升级
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ==================== 弹窗 4：公网 MCP 注册表密钥与环境变量引导卡 ==================== */}
      {openMcpModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setOpenMcpModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="craft-float max-h-[84vh] w-full max-w-md space-y-4 overflow-y-auto rounded-2xl p-5 text-xs"
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-[var(--fg-primary)]">
                  接入开源 MCP · {openMcpModal.item.name}
                </div>
                <div className="mt-0.5 font-mono text-[10.5px] text-[var(--fg-muted)]">
                  {openMcpModal.item.mcpPlan.transport === "http"
                    ? openMcpModal.item.mcpPlan.url
                    : `${openMcpModal.item.mcpPlan.command} ${(openMcpModal.item.mcpPlan.args ?? []).join(" ")}`}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpenMcpModal(null)}
                className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                <KeyRound className="h-3.5 w-3.5 text-amber-500" />
                配置环境变量与密钥（敏感字段自动加密存入 macOS 钥匙串）
              </div>
              {(openMcpModal.item.mcpPlan.envVars ?? []).map((ev: any) => (
                <div key={ev.name}>
                  <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                    <code>{ev.name}</code> {ev.required ? <span className="text-rose-400">*</span> : "(可选)"}
                    {ev.secret && <span className="ml-1.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-400">Keychain</span>}
                  </label>
                  <input
                    type={ev.secret ? "password" : "text"}
                    value={openMcpModal.envValues[ev.name] ?? ""}
                    onChange={(e) =>
                      setOpenMcpModal((prev) =>
                        prev
                          ? { ...prev, envValues: { ...prev.envValues, [ev.name]: e.target.value } }
                          : null,
                      )
                    }
                    placeholder={ev.description || ev.defaultValue || `填写 ${ev.name}`}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--accent)]"
                  />
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOpenMcpModal(null)}
                className="cursor-pointer rounded-xl border border-[var(--border-subtle)] px-3.5 py-2"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busyId === openMcpModal.item.uid}
                onClick={() => void handleConfirmOpenMcpInstall()}
                className="cursor-pointer rounded-xl bg-[var(--accent)] px-4 py-2 font-medium text-white disabled:opacity-50"
              >
                {busyId === openMcpModal.item.uid ? "接入握手中…" : "保存并立即接入 MCP"}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* 卸载确认弹窗（防误删 + 可选彻底清除本地数据） */}
      {uninstallModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setUninstallModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="craft-float w-full max-w-md space-y-3.5 rounded-2xl p-5 text-xs"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-rose-400">
                <Trash2 className="h-4 w-4" />
                确认卸载插件「{uninstallModal.plugin.manifest.name}」
              </div>
              <button
                type="button"
                onClick={() => setUninstallModal(null)}
                className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="leading-relaxed text-[var(--fg-secondary)]">
              卸载将立即终止该插件的 Worker 沙箱线程，并彻底摘除其注册的工具、钩子、斜杠命令与右侧舞台面板。
              {(uninstallModal.plugin.source === "local_link" || uninstallModal.plugin.source === "workspace")
                ? "（当前为本地软链/工作区插件，仅解除挂载，绝不删除你的本地工程源码。）"
                : "插件安装目录也将一并移除。"}
            </p>
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5 text-[var(--fg-primary)]">
              <input
                type="checkbox"
                checked={uninstallModal.purgeData}
                onChange={(e) =>
                  setUninstallModal((prev) => (prev ? { ...prev, purgeData: e.target.checked } : null))
                }
              />
              <span>同时彻底清除该插件的本地持久化数据与缓存（plugin-data）</span>
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setUninstallModal(null)}
                className="cursor-pointer rounded-xl border border-[var(--border-subtle)] px-3.5 py-2"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busyId === `uninstall:${uninstallModal.plugin.id}`}
                onClick={async () => {
                  const target = uninstallModal.plugin;
                  const purgeData = uninstallModal.purgeData;
                  setBusyId(`uninstall:${target.id}`);
                  try {
                    await getBridge()?.plugins?.uninstall(target.id, { purgeData });
                    if (useAppStore.getState().activePluginPanel?.pluginId === target.id) {
                      setActivePluginPanel(null);
                    }
                    if (idePluginId === target.id) {
                      setIdePluginId("");
                      setIdeFiles({});
                      setIdeCode("");
                    }
                    setOpenItems((prev) =>
                      prev.map((x) =>
                        x.id === target.id || `dsh-${x.name}` === target.id || x.name === target.id
                          ? { ...x, alreadyInstalled: false }
                          : x,
                      ),
                    );
                    setUninstallModal(null);
                    await refresh();
                    pushToast({
                      tone: "info",
                      title: `已彻底卸载插件「${target.manifest.name}」`,
                      detail: purgeData ? "Worker 线程、插件文件与本地持久化数据均已清空" : "已卸载插件并保留本地持久化数据",
                    });
                  } catch (err) {
                    pushToast({ tone: "error", title: "卸载失败", detail: formatError(err) });
                  } finally {
                    setBusyId(null);
                  }
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {busyId === `uninstall:${uninstallModal.plugin.id}` && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                确认卸载
              </button>
            </div>
          </div>
        </div>
      )}

      <InstallProgressCard
        job={installJob}
        onDismiss={() => setInstallJob(null)}
        onSkipAi={(jid) => {
          void getBridge()?.plugins?.cancelInstall?.(jid, { fallbackInstant: true });
        }}
        onCancel={(jid) => {
          void getBridge()?.plugins?.cancelInstall?.(jid, { fallbackInstant: false });
        }}
        onOpenPanel={(pluginId, panelId) => {
          setActivePluginPanel({ pluginId, panelId });
          setSpace("chat");
        }}
        onManage={() => {
          if (installJob?.kind === "mcp") setSpace("capabilities", "mcp");
          else if (installJob?.kind === "skill") setSpace("capabilities", "skills");
          else setTab("installed");
        }}
        onCopyCmd={(cmd) => {
          void navigator.clipboard?.writeText(cmd);
          pushToast({ tone: "info", title: "已复制修复命令", detail: cmd });
        }}
      />
    </div>
  );
}
