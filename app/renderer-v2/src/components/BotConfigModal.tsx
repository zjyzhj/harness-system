import React, { useEffect, useState } from "react";
import { X, SlidersHorizontal, FolderOpen, Shield, Trash2, Crown, Check, Terminal, Cat, Wand2, Sparkles, AlertTriangle, ShieldCheck } from "lucide-react";
import { useAppStore } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";

interface ProfileDiagnosisState {
  aligned: boolean;
  severity: "ok" | "under" | "over" | "mixed";
  issues: string[];
  recommendation: {
    profileId: string;
    label: string;
    summary: string;
    permissionMode: "ask" | "auto" | "always";
    grants: string[];
    allowCommands: string[];
    trustedDirs: string[];
    disabledPlugins: string[];
    disabledMcpServers: string[];
    disabledSkills: string[];
    untrustedLocked?: boolean;
  };
}

interface ProviderOption {
  id: string;
  name: string;
  model?: string;
  kind?: string;
  cliName?: string;
  isDefault?: boolean;
}

const PERM_OPTIONS: Array<{ id: "ask" | "auto" | "always"; label: string; desc: string }> = [
  { id: "ask", label: "每次询问", desc: "写文件/命令均需人工确认" },
  { id: "auto", label: "安全自动", desc: "工作区内自动，敏感项确认" },
  { id: "always", label: "全自动信任", desc: "除高危密钥外尽量直接执行" },
];

const RESUME_OPTIONS: Array<{ id: "auto" | "always" | "once"; label: string; desc: string }> = [
  { id: "auto", label: "智能续接", desc: "默认续上次会话，说「重做」时新开" },
  { id: "always", label: "始终续接", desc: "持续沿用同目录 CLI 上下文" },
  { id: "once", label: "每次新开", desc: "单次执行后不自动复用旧会话" },
];

const REASONING_OPTIONS: Array<{ id: "auto" | "always" | "off"; label: string; desc: string }> = [
  { id: "auto", label: "复杂任务自动", desc: "长需求/规划/架构类任务自动先想后做" },
  { id: "always", label: "始终开启", desc: "每轮均启用深度推理与收尾自检" },
  { id: "off", label: "关闭主动思考", desc: "直接快速响应（原生推理模型除外）" },
];

export function BotConfigModal() {
  const editingBotId = useAppStore((s) => s.editingBotId);
  const setEditingBotId = useAppStore((s) => s.setEditingBotId);
  const bots = useAppStore((s) => s.bots);
  const refreshBots = useAppStore((s) => s.refreshBots);
  const deleteBot = useAppStore((s) => s.deleteBot);
  const pushToast = useAppStore((s) => s.pushToast);
  const setSpace = useAppStore((s) => s.setSpace);

  const bot = editingBotId ? bots.find((b) => b.id === editingBotId) ?? null : null;

  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [section, setSection] = useState("");
  const [chiefOfStaff, setChiefOfStaff] = useState(false);
  const [managedSections, setManagedSections] = useState<string[]>([]);
  const [readOnlyBoundary, setReadOnlyBoundary] = useState(false);
  const [persona, setPersona] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [providerId, setProviderId] = useState("");
  const [modelOverride, setModelOverride] = useState("");
  const [reasoning, setReasoning] = useState<"auto" | "always" | "off">("auto");
  const [agentCwd, setAgentCwd] = useState("");
  const [syncCwdToDept, setSyncCwdToDept] = useState(false);
  const [agentCli, setAgentCli] = useState("");
  const [agentResume, setAgentResume] = useState<"auto" | "always" | "once">("auto");
  const [isMaster, setIsMaster] = useState(false);
  const [permMode, setPermMode] = useState<"ask" | "auto" | "always">("auto");
  const [syncPermScope, setSyncPermScope] = useState<"none" | "section" | "team">("none");
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [cliOptions, setCliOptions] = useState<Array<{ id: string; label: string; bin: string; ready: boolean; installed: boolean; version?: string }>>([]);
  const [installedPlugins, setInstalledPlugins] = useState<Array<{ id: string; name: string; enabled: boolean }>>([]);
  const [disabledPlugins, setDisabledPlugins] = useState<string[]>([]);
  const [availableMcps, setAvailableMcps] = useState<Array<{ id: string; name: string; tools: number }>>([]);
  const [disabledMcpServers, setDisabledMcpServers] = useState<string[]>([]);
  const [petEnabled, setPetEnabled] = useState(false);
  const [skinId, setSkinId] = useState("live2d-hiyori");
  const [skins, setSkins] = useState<Array<{ id: string; name: string; desc?: string }>>([]);
  const [saving, setSaving] = useState(false);
  const [applyingSmartPerm, setApplyingSmartPerm] = useState(false);
  const [diagnosis, setDiagnosis] = useState<ProfileDiagnosisState | null>(null);
  const [diagNonce, setDiagNonce] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const existingSections = React.useMemo(() => {
    const set = new Set<string>();
    for (const b of bots) {
      const s = (b.section || "").trim();
      if (s) set.add(s);
    }
    return [...set];
  }, [bots]);

  const isNonCodeRole = React.useMemo(
    () => /调研|研究|写作|文案|运营|客服|设计|财务|法务|市场|翻译|主编|research|writer|design|ops/i.test(`${name} ${role} ${persona}`) && !/代码|研发|架构|工程|测试|全栈|前端|后端|ios|swift|dev|coder/i.test(`${name} ${role}`),
    [name, role, persona],
  );

  useEffect(() => {
    if (!bot) return;
    setName(bot.name || "");
    setRole(bot.role || "");
    setSection(bot.section || "");
    setChiefOfStaff(Boolean(bot.chiefOfStaff));
    setManagedSections(Array.isArray(bot.managedSections) ? [...bot.managedSections] : []);
    const inferredReviewer =
      /审阅|审查|风控|合规|审计|红队|法务|证伪|review|reviewer|auditor|compliance/i.test(`${bot.name || ""} ${bot.role || ""}`) &&
      !/qa|自动化测试|测试工程/i.test(`${bot.name || ""} ${bot.role || ""}`);
    setReadOnlyBoundary(bot.readOnlyBoundary !== undefined ? Boolean(bot.readOnlyBoundary) : (bot.computer === "off" || inferredReviewer));
    setPersona(bot.persona || "");
    setSystemPrompt(bot.systemPrompt || "");
    setProviderId(bot.providerId || "");
    setModelOverride(bot.model || "");
    setReasoning(bot.reasoning ?? (bot.isMaster ? "auto" : "off"));
    setAgentCwd(bot.agentCwd || "");
    setSyncCwdToDept(false);
    setAgentCli(bot.agentCli || "");
    setAgentResume(bot.agentResume || "auto");
    setIsMaster(!!bot.isMaster);
    setPetEnabled(!!bot.petEnabled);
    setSkinId(bot.skinId || "live2d-hiyori");
    setDisabledPlugins(Array.isArray(bot.disabledPlugins) ? [...bot.disabledPlugins] : []);
    setDisabledMcpServers(Array.isArray(bot.disabledMcpServers) ? [...bot.disabledMcpServers] : []);
    setPermMode("ask");
    setSyncPermScope("none");
    setDiagnosis(null);
    setConfirmDelete(false);

    const api = getBridge();
    if (!api) return;
    void api.providers.list().then((r) => setProviders((r as ProviderOption[]) ?? [])).catch(() => {});
    void api.codingCli?.list?.(false).then((r) => setCliOptions(r?.items ?? [])).catch(() => {});
    void api.plugins?.snapshot?.().then((r) => {
      setInstalledPlugins(
        (r?.installed ?? [])
          .filter((p: any) => p.enabled)
          .map((p: any) => ({ id: p.id, name: p.manifest?.name || p.id, enabled: p.enabled })),
      );
    }).catch(() => {});
    void (api.mcp?.serversAll?.() ?? api.mcp?.servers?.())?.then((list: any) => {
      setAvailableMcps(
        (Array.isArray(list) ? list : [])
          .filter((s: any) => s.enabled !== false)
          .map((s: any) => ({ id: s.id, name: s.name || s.id, tools: Number(s.tools ?? 0) })),
      );
    }).catch(() => {});
    void api.consent.mode(bot.id).then((m) => { if (m) setPermMode(m); }).catch(() => {});
    void api.skins?.list?.().then((list: any) => {
      if (Array.isArray(list)) setSkins(list.map((s: any) => ({ id: s.id, name: s.name, desc: s.desc })));
    }).catch(() => {});
  }, [bot]);

  useEffect(() => {
    if (!bot) {
      setDiagnosis(null);
      return;
    }
    const api = getBridge();
    if (!api?.consent?.diagnoseProfile) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void api.consent
        .diagnoseProfile(bot.id, {
          name: name.trim() || bot.name,
          role: role.trim(),
          persona: persona.trim(),
          systemPrompt: systemPrompt.trim() || undefined,
          isMaster,
          agentCwd: agentCwd.trim() || undefined,
          disabledPlugins,
          disabledMcpServers,
          permMode,
        })
        .then((res) => {
          if (!cancelled && res) setDiagnosis(res);
        })
        .catch(() => {});
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [bot, name, role, persona, systemPrompt, isMaster, agentCwd, disabledPlugins, disabledMcpServers, permMode, diagNonce]);

  useEffect(() => {
    if (!editingBotId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditingBotId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editingBotId, setEditingBotId]);

  if (!bot) return null;

  const handleApplySmartPermissions = async () => {
    const api = getBridge();
    if (!api?.consent?.applyProfile || applyingSmartPerm) return;
    setApplyingSmartPerm(true);
    try {
      const res = await api.consent.applyProfile(bot.id, {
        name: name.trim() || bot.name,
        role: role.trim(),
        persona: persona.trim(),
        systemPrompt: systemPrompt.trim() || undefined,
        isMaster,
        agentCwd: agentCwd.trim() || undefined,
      });
      if (res?.recommendation) {
        setPermMode(res.recommendation.permissionMode);
        setDisabledPlugins(res.recommendation.disabledPlugins ?? []);
        setDisabledMcpServers(res.recommendation.disabledMcpServers ?? []);
        setDiagNonce((n) => n + 1);
        await refreshBots();
        const modeText =
          res.recommendation.permissionMode === "always"
            ? "全自动信任"
            : res.recommendation.permissionMode === "auto"
              ? "安全自动"
              : "按需询问 + 预授岗位能力";
        pushToast({
          tone: "success",
          title: `已按「${res.recommendation.label}」智能配齐权限`,
          detail: `${modeText}${res.recommendation.allowCommands.length ? ` · 已预置 ${res.recommendation.allowCommands.length} 项只读命令白名单` : ""}`,
        });
      }
    } catch (err) {
      pushToast({ tone: "error", title: "智能配权失败", detail: formatError(err) });
    } finally {
      setApplyingSmartPerm(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    const api = getBridge();
    if (!api) return;
    setSaving(true);
    try {
      const cleanSection = section.trim();
      const cleanManaged = managedSections.map((s) => s.trim()).filter((s) => s && s !== cleanSection);
      await api.bots.update(bot.id, {
        name: name.trim(),
        role: role.trim(),
        section: cleanSection || null,
        chiefOfStaff: Boolean(chiefOfStaff && cleanSection),
        managedSections: cleanManaged.length ? cleanManaged : null,
        readOnlyBoundary,
        ...(readOnlyBoundary ? { computer: "off" as const } : {}),
        persona: persona.trim(),
        systemPrompt: systemPrompt.trim() || null,
        providerId: providerId || "",
        model: modelOverride.trim(),
        reasoning,
        agentCwd: agentCwd.trim() || null,
        agentCli: agentCli || null,
        agentResume,
        isMaster,
        disabledPlugins,
        disabledMcpServers,
      });
      await api.consent.setMode(bot.id, permMode);
      if (syncCwdToDept && cleanSection && api.sections?.batchConfigure) {
        await api.sections.batchConfigure(cleanSection, { agentCwd: agentCwd.trim() || null });
      }
      if (syncPermScope === "section" && cleanSection && api.sections?.batchConfigure) {
        await api.sections.batchConfigure(cleanSection, { permissionMode: permMode });
      } else if (syncPermScope === "team") {
        for (const peer of bots) {
          const peerIsReadOnly =
            peer.readOnlyBoundary === true ||
            (peer.readOnlyBoundary !== false &&
              /审阅|审查|风控|合规|审计|红队|法务|证伪|review|reviewer|auditor|compliance/i.test(`${peer.name || ""} ${peer.role || ""}`) &&
              !/qa|自动化测试|测试工程/i.test(`${peer.name || ""} ${peer.role || ""}`));
          if (peer.id !== bot.id && !peerIsReadOnly) {
            await api.consent.setMode(peer.id, permMode);
          }
        }
      }
      if (Boolean(bot.petEnabled) !== petEnabled) {
        await api.bots.setPet(bot.id, petEnabled);
      }
      if (skinId && skinId !== (bot.skinId || "live2d-hiyori")) {
        await api.bots.setSkin(bot.id, skinId);
      }
      await refreshBots();
      pushToast({ tone: "success", title: `已保存「${name.trim()}」的配置` });
      setEditingBotId(null);
    } catch (err) {
      pushToast({ tone: "error", title: "保存配置失败", detail: formatError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    const ok = await deleteBot(bot.id);
    if (ok) {
      pushToast({ tone: "info", title: `已删除智能体「${bot.name}」` });
      setEditingBotId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onClick={() => setEditingBotId(null)}
    >
      <form
        onSubmit={handleSave}
        onClick={(e) => e.stopPropagation()}
        className="craft-float anim-enter flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold text-white"
              style={{ backgroundColor: bot.avatar?.color || "#4f46e5" }}
            >
              {(name || bot.name).slice(0, 1)}
            </div>
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--fg-primary)]">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--accent)]" />
                配置智能体
              </h2>
              <p className="text-[11px] text-[var(--fg-muted)]">模型绑定、角色人设、工作目录与执行权限</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setEditingBotId(null)}
            className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-[var(--fg-secondary)]">名称</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-[var(--fg-secondary)]">岗位角色</label>
              <input
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="如：全栈架构师 / 研究员"
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          {/* 组织与部门治理席位（支持随时调岗、任免部门主管、设置跨部门分管与只读物理边界） */}
          <div className="space-y-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--fg-secondary)]">所属部门（可选）</label>
                <input
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  placeholder="留空归入未分部门协作池，如：研发部 / 质检部"
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
                />
                {existingSections.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1">
                    {existingSections.map((sec) => {
                      const active = section.trim() === sec;
                      return (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setSection(active ? "" : sec)}
                          className={`cursor-pointer rounded-md px-2 py-0.5 text-[10px] transition-colors ${
                            active
                              ? "bg-[var(--accent)] text-white"
                              : "bg-[var(--bg-elevated)] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                          }`}
                        >
                          {sec}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="mb-1 block text-[11px] font-medium text-[var(--fg-secondary)]">岗位席位与物理边界</label>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--fg-primary)]">
                  <input
                    type="checkbox"
                    checked={chiefOfStaff && Boolean(section.trim())}
                    disabled={!section.trim()}
                    onChange={(e) => setChiefOfStaff(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span className={!section.trim() ? "text-[var(--fg-muted)]" : ""}>
                    设为本部门主管（Chief · 接管按部门派单与异常巡检）
                  </span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--fg-primary)]">
                  <input
                    type="checkbox"
                    checked={readOnlyBoundary}
                    onChange={(e) => setReadOnlyBoundary(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>独立只读审阅/合规岗（物理禁止改写外部业务源码）</span>
                </label>
              </div>
            </div>

            {(chiefOfStaff || isMaster) && existingSections.filter((s) => s !== section.trim()).length > 0 && (
              <div>
                <div className="mb-1 text-[10.5px] text-[var(--fg-muted)]">额外跨部门分管范围（可选）：</div>
                <div className="flex flex-wrap gap-1.5">
                  {existingSections
                    .filter((s) => s !== section.trim())
                    .map((sec) => {
                      const on = managedSections.includes(sec);
                      return (
                        <button
                          key={sec}
                          type="button"
                          onClick={() =>
                            setManagedSections(on ? managedSections.filter((x) => x !== sec) : [...managedSections, sec])
                          }
                          className={`cursor-pointer rounded-lg border px-2 py-0.5 text-[10.5px] ${
                            on
                              ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-muted)]"
                          }`}
                        >
                          {on ? "✓ " : "+ "}
                          {sec}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium text-[var(--fg-secondary)]">绑定模型供应商</label>
              <select
                value={providerId}
                onChange={(e) => setProviderId(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
              >
                <option value="">跟随系统默认供应商</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.model ? `· ${p.model}` : ""} {p.isDefault ? "（默认）" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[var(--fg-secondary)]">专属模型覆盖（可选）</label>
              <input
                value={modelOverride}
                onChange={(e) => setModelOverride(e.target.value)}
                placeholder="留空则沿用供应商默认模型"
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1.5 font-medium text-[var(--fg-secondary)]">
              <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
              深度思考策略（与聊天底部按钮实时同步）
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {REASONING_OPTIONS.map((opt) => {
                const active = reasoning === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setReasoning(opt.id)}
                    className={`cursor-pointer rounded-xl border p-2 text-left transition-colors ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] font-semibold">
                      <span>{opt.label}</span>
                      {active && <Check className="h-3 w-3 text-[var(--accent)]" />}
                    </div>
                    <div className="mt-0.5 text-[9.5px] leading-snug text-[var(--fg-muted)]">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-[var(--fg-secondary)]">
              {isNonCodeRole ? "默认工作目录 / 资料库路径（可选）" : "默认工程工作目录（可选 · 各会话亦可独立绑定项目）"}
            </label>
            <div className="flex gap-2">
              <input
                value={agentCwd}
                onChange={(e) => setAgentCwd(e.target.value)}
                placeholder="留空则使用默认工作区"
                className="min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={async () => {
                  const dir = await getBridge()?.coding.pickDir();
                  if (dir) setAgentCwd(dir);
                }}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs hover:bg-[var(--bg-elevated)]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                选目录
              </button>
            </div>
            {section.trim() && bots.some((b) => b.id !== bot.id && (b.section || "").trim() === section.trim()) && (
              <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]">
                <input
                  type="checkbox"
                  checked={syncCwdToDept}
                  onChange={(e) => setSyncCwdToDept(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>保存时将此工作目录一键同步绑定给「{section.trim()}」部门全部成员</span>
              </label>
            )}
          </div>

          <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3">
            <div>
              <label className="mb-1 flex items-center gap-1.5 font-medium text-[var(--fg-secondary)]">
                <Terminal className="h-3.5 w-3.5 text-[var(--accent)]" />
                主力编码引擎偏好（严格对齐计费额度）
              </label>
              <select
                value={agentCli}
                onChange={(e) => setAgentCli(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
              >
                <option value="">
                  自动对齐当前模型额度（选 CLI 模型走该软件 CLI；选 API / Base URL 走内置官方 OpenCode SDK）
                </option>
                <optgroup label="内置官方开源 SDK（零分叉跟进上游 · 支持任意 Base URL + API Key）">
                  <option value="opencode-sdk">官方 OpenCode SDK (opencode-ai + @opencode-ai/sdk) — ✓ 已内置就绪</option>
                  <option value="codex-sdk">官方 OpenAI Codex SDK (@openai/codex-sdk) — ✓ 已内置</option>
                  <option value="claude-sdk">官方 Claude Agent SDK (@anthropic-ai/claude-agent-sdk) — ✓ 已内置</option>
                </optgroup>
                <optgroup label="本机 Coding CLI（消耗对应软件自身登录订阅额度）">
                  {[...cliOptions]
                    .sort((a, b) => Number(b.ready) - Number(a.ready) || Number(b.installed) - Number(a.installed))
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label} ({c.bin}) — {c.ready ? `✓ 已登录就绪${c.version ? ` ${c.version.split(/\s+/)[0]}` : ""}` : c.installed ? "已装待登录" : "本机未装"}
                      </option>
                    ))}
                </optgroup>
              </select>
              {(() => {
                const effProv =
                  (providerId ? providers.find((p) => p.id === providerId) : undefined) ??
                  providers.find((p) => p.isDefault) ??
                  providers[0];
                const isCliProv = effProv?.kind === "cli";
                if (!agentCli && isCliProv) {
                  return (
                    <div className="mt-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.07] px-2.5 py-1.5 text-[10.5px] leading-relaxed text-emerald-700 dark:text-emerald-300">
                      🟢 当前对话走<strong>「{effProv?.name || effProv?.cliName || "本机 CLI"}」软件 CLI 额度</strong>：对话、子分身与写代码将 100% 驱动该软件自身的 CLI 工作，绝不跨界消耗第三方 API Key 余额。
                    </div>
                  );
                }
                if (!agentCli && effProv) {
                  return (
                    <div className="mt-1.5 rounded-lg border border-indigo-500/25 bg-indigo-500/[0.07] px-2.5 py-1.5 text-[10.5px] leading-relaxed text-indigo-700 dark:text-indigo-300">
                      ⚡ 当前对话走<strong>「{effProv.name}」API / Base URL 额度</strong>：多文件工程改仓默认自动驱动内置官方 <code>opencode-ai + @opencode-ai/sdk</code> 注入该 Base URL 工作，无需安装外部 CLI。
                    </div>
                  );
                }
                return null;
              })()}
            </div>

            <div>
              <label className="mb-1.5 block text-[11px] font-medium text-[var(--fg-muted)]">CLI 会话连续性策略</label>
              <div className="grid grid-cols-3 gap-1.5">
                {RESUME_OPTIONS.map((opt) => {
                  const active = agentResume === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setAgentResume(opt.id)}
                      className={`cursor-pointer rounded-xl border p-2 text-left transition-colors ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg-primary)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] font-semibold">
                        <span>{opt.label}</span>
                        {active && <Check className="h-3 w-3 text-[var(--accent)]" />}
                      </div>
                      <div className="mt-0.5 text-[9.5px] leading-snug text-[var(--fg-muted)]">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 font-medium text-[var(--fg-secondary)]">
                <Shield className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>执行权限策略</span>
                {diagnosis && (
                  <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                    画像：{diagnosis.recommendation.label}
                  </span>
                )}
              </label>
              <button
                type="button"
                disabled={applyingSmartPerm}
                onClick={() => void handleApplySmartPermissions()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <Sparkles className="h-3 w-3" />
                {applyingSmartPerm ? "配齐中…" : "按岗位智能配齐"}
              </button>
            </div>

            {diagnosis && !diagnosis.aligned ? (
              <div
                className={`rounded-xl border p-2.5 text-[11px] leading-relaxed ${
                  diagnosis.severity === "under" || diagnosis.severity === "mixed"
                    ? "border-amber-500/40 bg-amber-500/10 text-[var(--fg-primary)]"
                    : "border-sky-500/35 bg-sky-500/10 text-[var(--fg-primary)]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-1.5">
                    <AlertTriangle
                      className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                        diagnosis.severity === "under" || diagnosis.severity === "mixed"
                          ? "text-amber-500"
                          : "text-sky-500"
                      }`}
                    />
                    <div className="space-y-1">
                      <div className="font-semibold">
                        {diagnosis.severity === "under"
                          ? "当前权限不足以支撑该岗位顺畅工作"
                          : diagnosis.severity === "mixed"
                            ? "检测到岗位职责与当前权限不匹配"
                            : "存在可按职责收敛的多余工具或高危权限"}
                      </div>
                      <ul className="list-disc space-y-0.5 pl-4 text-[10.5px] text-[var(--fg-secondary)]">
                        {diagnosis.issues.map((iss, idx) => (
                          <li key={idx}>{iss}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={applyingSmartPerm}
                    onClick={() => void handleApplySmartPermissions()}
                    className="shrink-0 cursor-pointer rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    一键修复
                  </button>
                </div>
              </div>
            ) : diagnosis ? (
              <div className="flex items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-2.5 py-1.5 text-[10.5px] text-[var(--fg-secondary)]">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                <span>
                  {permMode === "always"
                    ? "当前已启用「全自动信任」：本智能体及其委派子成员的读写文件、终端命令与协同流转全程免弹窗直通（仅禁止命令规则仍生效）"
                    : permMode === "auto" && diagnosis.recommendation.permissionMode !== "auto"
                      ? "当前已启用「安全自动」：工作区与绑定工程目录内自动放行，首次写外部陌生目录与高危破坏命令仍在当前对话内确认"
                      : diagnosis.recommendation.summary}
                </span>
              </div>
            ) : null}

            <div className="grid grid-cols-3 gap-2">
              {PERM_OPTIONS.map((opt) => {
                const active = permMode === opt.id;
                const isRec = diagnosis?.recommendation.permissionMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPermMode(opt.id)}
                    className={`cursor-pointer rounded-xl border p-2.5 text-left transition-colors ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <span className="inline-flex items-center gap-1">
                        {opt.label}
                        {isRec && (
                          <span className="rounded bg-[var(--bg-elevated)] px-1 py-0.2 text-[9px] font-medium text-[var(--accent)]">
                            推荐
                          </span>
                        )}
                      </span>
                      {active && <Check className="h-3 w-3 text-[var(--accent)]" />}
                    </div>
                    <div className="mt-1 text-[10px] leading-snug text-[var(--fg-muted)]">{opt.desc}</div>
                  </button>
                );
              })}
            </div>

            {(isMaster || (chiefOfStaff && Boolean(section.trim()))) && bots.length > 1 && (
              <div className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-3 py-2 text-[11px] text-[var(--fg-secondary)]">
                {isMaster && permMode === "always" && (
                  <div className="text-[10.5px] text-emerald-600 dark:text-emerald-400">
                    ✓ 主控对话或主持群聊内委派的子成员将自动继承「全自动信任」（只读审阅岗除外）
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-[10.5px] text-[var(--fg-muted)]">批量同步权限档：</span>
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="radio"
                      name="syncPermScope"
                      checked={syncPermScope === "none"}
                      onChange={() => setSyncPermScope("none")}
                      className="accent-[var(--accent)]"
                    />
                    <span>仅当前智能体</span>
                  </label>
                  {section.trim() && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        name="syncPermScope"
                        checked={syncPermScope === "section"}
                        onChange={() => setSyncPermScope("section")}
                        className="accent-[var(--accent)]"
                      />
                      <span>同步至「{section.trim()}」部门</span>
                    </label>
                  )}
                  {isMaster && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        name="syncPermScope"
                        checked={syncPermScope === "team"}
                        onChange={() => setSyncPermScope("team")}
                        className="accent-[var(--accent)]"
                      />
                      <span>同步至全团队（保留只读审阅岗边界）</span>
                    </label>
                  )}
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block font-medium text-[var(--fg-secondary)]">人设简述（Persona）</label>
            <textarea
              rows={2}
              value={persona}
              onChange={(e) => setPersona(e.target.value)}
              placeholder="一句概括该智能体的风格与核心特质…"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs leading-relaxed outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label className="mb-1 block font-medium text-[var(--fg-secondary)]">
              系统提示词（System Prompt · 留空将按角色与人设自动生成）
            </label>
            <textarea
              rows={4}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="详细定义该智能体的专业职责、边界规范、输出格式与验收标准…"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-[11.5px] leading-relaxed outline-none focus:border-[var(--accent)]"
            />
          </div>

          {installedPlugins.length > 0 && (
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="font-medium text-[var(--fg-secondary)]">
                  本智能体可用插件（已启用 {installedPlugins.length - disabledPlugins.filter((id) => installedPlugins.some((p) => p.id === id)).length}/{installedPlugins.length}）
                </label>
                <div className="flex items-center gap-2 text-[10.5px]">
                  {diagnosis && (
                    <button
                      type="button"
                      onClick={() => setDisabledPlugins(diagnosis.recommendation.disabledPlugins)}
                      className="cursor-pointer text-[var(--accent)] hover:underline"
                    >
                      按岗推荐
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDisabledPlugins([])}
                    className="cursor-pointer text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                  >
                    全部开启
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {installedPlugins.map((plg) => {
                  const active = !disabledPlugins.includes(plg.id);
                  return (
                    <button
                      key={plg.id}
                      type="button"
                      onClick={() =>
                        setDisabledPlugins((prev) =>
                          prev.includes(plg.id) ? prev.filter((x) => x !== plg.id) : [...prev, plg.id],
                        )
                      }
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--fg-muted)] line-through"
                      }`}
                    >
                      {active && <Check className="h-3 w-3" />}
                      {plg.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {availableMcps.length > 0 && (
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="font-medium text-[var(--fg-secondary)]">
                  本智能体可用 MCP 服务（按角色隔离工具与资源，省 Token 防越权）
                </label>
                <div className="flex items-center gap-2 text-[10.5px]">
                  {diagnosis && (
                    <button
                      type="button"
                      onClick={() => setDisabledMcpServers(diagnosis.recommendation.disabledMcpServers)}
                      className="cursor-pointer text-[var(--accent)] hover:underline"
                    >
                      按岗推荐
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDisabledMcpServers([])}
                    className="cursor-pointer text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                  >
                    全部开启
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {availableMcps.map((srv) => {
                  const active = !disabledMcpServers.includes(srv.id);
                  return (
                    <button
                      key={srv.id}
                      type="button"
                      onClick={() =>
                        setDisabledMcpServers((prev) =>
                          prev.includes(srv.id) ? prev.filter((x) => x !== srv.id) : [...prev, srv.id],
                        )
                      }
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        active
                          ? "border-emerald-500/45 bg-emerald-500/12 text-emerald-500"
                          : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--fg-muted)] line-through"
                      }`}
                    >
                      {active && <Check className="h-3 w-3" />}
                      <span>{srv.name}</span>
                      {srv.tools > 0 && <span className="font-mono text-[10px] opacity-75">({srv.tools})</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
            <div className="flex items-center justify-between gap-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--fg-primary)]">
                <input
                  type="checkbox"
                  checked={petEnabled}
                  onChange={(e) => setPetEnabled(e.target.checked)}
                  className="accent-emerald-500"
                />
                <Cat className="h-3.5 w-3.5 text-emerald-500" />
                <span>开启桌面宠物悬浮窗（Live2D / 动态精灵陪伴）</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  setEditingBotId(null);
                  setSpace("capabilities", "pets");
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2 py-1 text-[11px] font-medium text-[var(--accent)] hover:opacity-90"
              >
                <Wand2 className="h-3 w-3" />
                5000+ 形象衣橱
              </button>
            </div>
            {skins.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="shrink-0 text-[11px] text-[var(--fg-muted)]">当前形象：</span>
                <select
                  value={skinId}
                  onChange={(e) => setSkinId(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
                >
                  {skins.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}{s.desc ? ` — ${s.desc}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5 text-xs text-[var(--fg-secondary)]">
            <input type="checkbox" checked={isMaster} onChange={(e) => setIsMaster(e.target.checked)} />
            <Crown className="h-3.5 w-3.5 text-amber-500" />
            <span>设为主控智能体（可优先调度与统筹团队成员）</span>
          </label>
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3">
          <button
            type="button"
            onClick={() => void handleDelete()}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
              confirmDelete
                ? "bg-rose-600 text-white hover:bg-rose-700"
                : "text-rose-500 hover:bg-rose-500/10"
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {confirmDelete ? "再次点击确认删除" : "删除智能体"}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEditingBotId(null)}
              className="cursor-pointer rounded-xl px-3 py-1.5 text-xs text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="cursor-pointer rounded-xl bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {saving ? "保存中…" : "保存配置"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
