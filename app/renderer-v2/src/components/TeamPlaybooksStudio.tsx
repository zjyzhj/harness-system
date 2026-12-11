import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Sparkles,
  Download,
  Upload,
  CheckCircle2,
  Loader2,
  Users,
  Copy,
  Crown,
  Clock,
  Eye,
  X,
  AlertTriangle,
  FileJson,
  Trash2,
  BookmarkPlus,
} from "lucide-react";
import {
  BUILTIN_TEAM_PLAYBOOKS,
  analyzePlaybookDeployment,
  exportTeamPlaybook,
  loadSavedCustomPlaybooks,
  parseTeamPlaybookJson,
  removeCustomPlaybook,
  saveCustomPlaybook,
  type TeamPlaybookPackage,
} from "../lib/teamPlaybooks";
import { resolveProviderAndModelFromHint } from "@core/org-architect";
import { useAppStore } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";
import { playSound } from "../lib/soundscape";

interface DeployOptions {
  relocateExistingSections: boolean;
  overrideMaster: boolean;
  overwriteExistingPrompts: boolean;
  installRoutines: boolean;
}

/** 卡片顶部微缩星图预览 SVG */
function MiniPlaybookConstellation({ count, accent }: { count: number; accent: string }) {
  const n = Math.max(2, Math.min(6, count));
  const pts = Array.from({ length: n }, (_, i) => {
    const ang = -Math.PI / 2 + (i / n) * Math.PI * 2;
    return { x: 46 + Math.cos(ang) * 24, y: 26 + Math.sin(ang) * 16 };
  });
  return (
    <svg width="92" height="52" viewBox="0 0 92 52" className="shrink-0 overflow-visible" aria-hidden="true">
      <ellipse cx="46" cy="26" rx="26" ry="17" fill="none" stroke={accent} strokeOpacity="0.24" strokeDasharray="2 3" />
      {pts.map((p, i) => (
        <line key={i} x1="46" y1="26" x2={p.x} y2={p.y} stroke={accent} strokeOpacity="0.35" strokeWidth="1" />
      ))}
      <circle cx="46" cy="26" r="4.5" fill={accent} />
      {pts.map((p, i) => (
        <circle key={`n-${i}`} cx={p.x} cy={p.y} r="3" fill={accent} fillOpacity="0.8" />
      ))}
    </svg>
  );
}

export function TeamPlaybooksStudio() {
  const bots = useAppStore((s) => s.bots);
  const groups = useAppStore((s) => s.groups);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const refreshBots = useAppStore((s) => s.refreshBots);
  const refreshGroups = useAppStore((s) => s.refreshGroups);
  const setSpace = useAppStore((s) => s.setSpace);
  const openOrgArchitect = useAppStore((s) => s.openOrgArchitect);
  const pushToast = useAppStore((s) => s.pushToast);

  const [customPlaybooks, setCustomPlaybooks] = useState<TeamPlaybookPackage[]>(() => loadSavedCustomPlaybooks());

  useEffect(() => {
    const refreshCustom = () => setCustomPlaybooks(loadSavedCustomPlaybooks());
    window.addEventListener("harness:playbooks-changed", refreshCustom);
    return () => window.removeEventListener("harness:playbooks-changed", refreshCustom);
  }, []);
  const [deployingId, setDeployingId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importJson, setImportJson] = useState("");
  const [previewPkg, setPreviewPkg] = useState<TeamPlaybookPackage | null>(null);
  const [deployOpts, setDeployOpts] = useState<DeployOptions>({
    relocateExistingSections: false,
    overrideMaster: false,
    overwriteExistingPrompts: false,
    installRoutines: true,
  });
  const fileInputRef = useRef<HTMLInputElement>(null);

  const allPlaybooks = useMemo(() => [...customPlaybooks, ...BUILTIN_TEAM_PLAYBOOKS], [customPlaybooks]);

  const openDeployPreview = (pkg: TeamPlaybookPackage) => {
    const analysis = analyzePlaybookDeployment(pkg, bots, groups);
    setDeployOpts({
      // 存在跨部门冲突或主控冲突时默认保守（不静默覆写）；无冲突时直接按剧本对齐
      relocateExistingSections: !analysis.existing.some((e) => e.sectionDiffers),
      overrideMaster: !analysis.existing.some((e) => e.wouldOverrideMaster),
      overwriteExistingPrompts: false,
      installRoutines: Boolean(pkg.routines?.length),
    });
    setPreviewPkg(pkg);
  };

  const deployPlaybook = async (pkg: TeamPlaybookPackage, opts: DeployOptions) => {
    const api = getBridge();
    if (!api || deployingId) return;
    setDeployingId(pkg.id);
    try {
      const currentBots = useAppStore.getState().bots;
      const existingByName = new Map(currentBots.map((b) => [b.name, b]));
      const idByName = new Map(currentBots.map((b) => [b.name, b.id]));
      const hasExistingMaster = currentBots.some((b) => b.isMaster);

      let createdCount = 0;
      let updatedCount = 0;
      let syncedGroups = 0;
      let createdRoutines = 0;

      for (const m of pkg.members) {
        const existingBot = existingByName.get(m.name);
        let id = existingBot?.id;
        let isNewlyCreated = false;

        if (!id) {
          const created = await api.bots.create(`${m.name}，${m.role}，${m.persona}`, {
            name: m.name,
            role: m.role,
            persona: m.persona,
            ...(m.systemPrompt ? { systemPrompt: m.systemPrompt } : {}),
          });
          id = created?.id;
          if (id) {
            idByName.set(m.name, id);
            createdCount++;
            isNewlyCreated = true;
          }
        }

        if (id) {
          const patch: Parameters<typeof api.bots.update>[1] = {};
          const shouldSetSection =
            isNewlyCreated || !existingBot?.section?.trim() || opts.relocateExistingSections;
          if (shouldSetSection && m.section) patch.section = m.section;
          if (m.isMaster && (isNewlyCreated && !hasExistingMaster || opts.overrideMaster)) {
            patch.isMaster = true;
          }
          if (m.chiefOfStaff) patch.chiefOfStaff = true;
          if (m.managedSections?.length) patch.managedSections = m.managedSections;
          if (typeof m.readOnlyBoundary === "boolean") patch.readOnlyBoundary = m.readOnlyBoundary;
          if (m.modelHint && (isNewlyCreated || !existingBot?.model)) {
            const resolvedHint = await api.orgArchitect?.resolveModelHint?.({ modelHint: m.modelHint }).catch(() => null);
            const fallbackHint = resolvedHint ?? resolveProviderAndModelFromHint({ modelHint: m.modelHint }, []);
            if (fallbackHint.providerId && isNewlyCreated) patch.providerId = fallbackHint.providerId;
            if (fallbackHint.model) patch.model = fallbackHint.model;
            if (fallbackHint.agentCli && isNewlyCreated) patch.agentCli = fallbackHint.agentCli;
          }
          if (m.computer && !m.readOnlyBoundary && (isNewlyCreated || !existingBot?.computer || existingBot.computer === "off")) {
            patch.computer = m.computer;
          }
          if (m.reasoning && (isNewlyCreated || !existingBot?.reasoning)) patch.reasoning = m.reasoning;
          if (m.disabledSkills?.length && isNewlyCreated) patch.disabledSkills = m.disabledSkills;
          if (!isNewlyCreated && opts.overwriteExistingPrompts && m.systemPrompt) {
            patch.systemPrompt = m.systemPrompt;
          }
          if (isNewlyCreated) {
            patch.applySmartPermissions = true;
            if (m.permissionMode) patch.permissionMode = m.permissionMode;
          }
          if (Object.keys(patch).length > 0) {
            await api.bots.update(id, patch);
            if (!isNewlyCreated) updatedCount++;
          }
        }
      }

      // 协同群：不存在则新建，已存在但缺成员则补全成员并保持接力开启
      const currentGroups = useAppStore.getState().groups;
      for (const g of pkg.groups) {
        const targetIds = g.memberNames.map((n) => idByName.get(n)).filter((x): x is string => !!x).slice(0, 16);
        if (targetIds.length < 2) continue;
        const existingGroup = currentGroups.find((x) => x.name === g.name);
        if (!existingGroup) {
          await api.groups.create(g.name, targetIds, { settings: { goal: g.goal, relay: true, maxTurns: 6 } });
          syncedGroups++;
        } else {
          const mergedIds = Array.from(new Set([...existingGroup.members, ...targetIds])).slice(0, 16);
          const needsMemberSync = mergedIds.length !== existingGroup.members.length;
          const needsGoalSync = !existingGroup.settings?.goal && Boolean(g.goal);
          if (needsMemberSync || needsGoalSync) {
            await api.groups.update(existingGroup.id, {
              members: mergedIds,
              settings: { ...existingGroup.settings, goal: existingGroup.settings?.goal || g.goal, relay: true },
            });
            syncedGroups++;
          }
        }
      }

      // 可选例行任务模板（默认暂停态落盘，避免未经确认自动打扰）
      if (opts.installRoutines && pkg.routines?.length && api.tasks?.create) {
        const existingTasks = (await api.tasks.list?.().catch(() => [])) as Array<{ name?: string; botId?: string }>;
        for (const r of pkg.routines) {
          const botId = idByName.get(r.botName);
          if (!botId) continue;
          if (existingTasks.some((t) => t.name === r.name && t.botId === botId)) continue;
          try {
            const created = await api.tasks.create({
              botId,
              name: r.name,
              cron: r.cron,
              prompt: r.prompt,
              kind: "cron",
            });
            if (created?.id && !r.enabledByDefault) {
              await api.tasks.setEnabled?.(created.id, false);
            }
            createdRoutines++;
          } catch { /* 单条 cron 失败不阻塞整团部署 */ }
        }
      }

      let installedPluginsCount = 0;
      if (pkg.recommendedPlugins?.length && api.plugins?.install) {
        for (const pid of pkg.recommendedPlugins) {
          try {
            const pr = await api.plugins.install(pid);
            if (pr?.ok) installedPluginsCount++;
          } catch { /* 单插件异常不阻塞整团部署 */ }
        }
      }

      await Promise.all([refreshBots(), refreshGroups()]);
      playSound("chime", soundEnabled);
      const summaryParts = [
        createdCount > 0 ? `新增 ${createdCount} 位智能体` : null,
        updatedCount > 0 ? `对齐 ${updatedCount} 位编排` : null,
        syncedGroups > 0 ? `同步 ${syncedGroups} 个协同群` : null,
        createdRoutines > 0 ? `预置 ${createdRoutines} 条例行模板（默认暂停）` : null,
        installedPluginsCount > 0 ? `配齐 ${installedPluginsCount} 款推荐插件` : null,
      ].filter(Boolean);
      pushToast({
        tone: "success",
        title: `已部署「${pkg.name}」`,
        detail: summaryParts.length ? summaryParts.join(" · ") : "所有成员与协同群均已对齐",
        action: { label: "打开团队地图", onClick: () => setSpace("mission") },
      });
      setPreviewPkg(null);
    } catch (e) {
      pushToast({ tone: "error", title: "部署剧本失败", detail: formatError(e) });
    } finally {
      setDeployingId(null);
    }
  };

  const buildCurrentExportPackage = async () => {
    const idMap = new Map(bots.map((b) => [b.id, b.name]));
    const tasks = (await getBridge()?.tasks?.list?.().catch(() => [])) as Array<{
      name: string;
      botId: string;
      cron?: string;
      prompt?: string;
      kind?: string;
    }>;
    return exportTeamPlaybook("我的 Harness OS 组织剧本", bots, groups, idMap, tasks);
  };

  const handleCopyExport = async () => {
    const pkg = await buildCurrentExportPackage();
    const json = JSON.stringify(pkg, null, 2);
    await getBridge()?.system?.copy?.(json);
    playSound("tick", soundEnabled);
    pushToast({
      tone: "success",
      title: "已复制脱敏组织剧本 JSON",
      detail: `含 ${pkg.members.length} 位成员完整提示词、${pkg.groups.length} 个群聊${pkg.routines?.length ? `与 ${pkg.routines.length} 条例行` : ""}，不含任何密钥或本机路径`,
    });
  };

  const handleDownloadExport = async () => {
    const pkg = await buildCurrentExportPackage();
    const json = JSON.stringify(pkg, null, 2);
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `harness-team-${new Date().toISOString().slice(0, 10)}.harness-team.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    playSound("tick", soundEnabled);
    pushToast({
      tone: "success",
      title: "已导出 .harness-team.json 文件",
      detail: "脱敏便携包（保留完整提示词与编排），可直接发给他人导入",
    });
  };

  const handleImportParse = (raw: string, saveToGallery: boolean) => {
    const parsed = parseTeamPlaybookJson(raw);
    if (!parsed.ok) {
      pushToast({ tone: "error", title: "剧本校验失败", detail: parsed.error });
      return;
    }
    if (saveToGallery) {
      setCustomPlaybooks(saveCustomPlaybook(parsed.pkg));
    }
    setImportOpen(false);
    setImportJson("");
    openDeployPreview(parsed.pkg);
  };

  const handlePickJsonFile = (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || "");
      setImportJson(text);
      const parsed = parseTeamPlaybookJson(text);
      if (parsed.ok) {
        setImportOpen(true);
        pushToast({ tone: "info", title: `已载入「${parsed.pkg.name}」`, detail: "点击预览并部署或保存到画廊" });
      } else {
        pushToast({ tone: "error", title: "文件校验失败", detail: parsed.error });
      }
    };
    reader.readAsText(f, "utf-8");
  };

  const previewAnalysis = useMemo(
    () => (previewPkg ? analyzePlaybookDeployment(previewPkg, bots, groups) : null),
    [previewPkg, bots, groups],
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--fg-primary)]">组织剧本画廊（Team Playbooks）</h2>
          <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
            一键拉起含专属提示词、部门汇报线、协同群与例行模板的整套 AI 组织；支持脱敏文件导出与冲突预检导入
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openOrgArchitect()}
            className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold shadow-xs"
          >
            <Sparkles className="h-3.5 w-3.5" />
            AI 场景生成部门
          </button>
          <button
            type="button"
            disabled={bots.length === 0}
            onClick={() => void handleDownloadExport()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] disabled:opacity-45"
          >
            <FileJson className="h-3.5 w-3.5 text-[var(--accent)]" />
            导出剧本文件
          </button>
          <button
            type="button"
            disabled={bots.length === 0}
            onClick={() => void handleCopyExport()}
            title="复制脱敏 JSON 到剪贴板"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--fg-primary)] disabled:opacity-45"
          >
            <Copy className="h-3.5 w-3.5" />
            复制 JSON
          </button>
          <button
            type="button"
            onClick={() => setImportOpen((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
          >
            <Upload className="h-3.5 w-3.5" />
            导入剧本
          </button>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.harness-team.json,application/json"
        className="hidden"
        onChange={(e) => {
          handlePickJsonFile(e.target.files);
          e.target.value = "";
        }}
      />

      {importOpen && (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handlePickJsonFile(e.dataTransfer.files);
          }}
          className="specular-card space-y-2.5 rounded-2xl p-4 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-[var(--fg-primary)]">
              导入 `.harness-team.json` 组织剧本（可拖拽文件至此、选文件或直接粘贴 JSON）
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
            >
              <FileJson className="h-3.5 w-3.5 text-[var(--accent)]" />
              选择本地 JSON 文件
            </button>
          </div>
          <textarea
            rows={5}
            value={importJson}
            onChange={(e) => setImportJson(e.target.value)}
            placeholder='{"schema":"harness-team/v1","name":"...","members":[...],"groups":[...],"routines":[...]}'
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="cursor-pointer rounded-lg px-3 py-1.5 text-[var(--fg-muted)]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!importJson.trim()}
              onClick={() => handleImportParse(importJson, true)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] disabled:opacity-45"
            >
              <BookmarkPlus className="h-3.5 w-3.5 text-[var(--accent)]" />
              保存并预览部署
            </button>
            <button
              type="button"
              disabled={!importJson.trim()}
              onClick={() => handleImportParse(importJson, false)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-[var(--accent)] px-4 py-1.5 font-medium text-white disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5" />
              校验并预览部署
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {allPlaybooks.map((pkg) => {
          const analysis = analyzePlaybookDeployment(pkg, bots, groups);
          const busy = deployingId === pkg.id;
          const statusLabel = busy
            ? "部署中…"
            : analysis.fullyAligned
              ? "已完整部署"
              : analysis.allMembersExist
                ? "补全群与编排"
                : analysis.existing.length > 0
                  ? `增量部署 (+${analysis.toCreate.length})`
                  : "一键整团部署";

          return (
            <div key={pkg.id} className="specular-card flex flex-col justify-between rounded-3xl p-5">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: pkg.accent }} />
                      <h3 className="truncate text-sm font-semibold text-[var(--fg-primary)]">{pkg.name}</h3>
                      {pkg.custom && (
                        <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.2 text-[9.5px] font-medium text-[var(--accent)]">
                          自定义
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] font-medium text-[var(--accent)]">{pkg.tagline}</p>
                  </div>
                  <MiniPlaybookConstellation count={pkg.members.length} accent={pkg.accent} />
                </div>

                <p className="mt-2.5 text-xs leading-relaxed text-[var(--fg-secondary)]">{pkg.description}</p>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {pkg.members.map((m) => (
                    <span
                      key={m.name}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-elevated)] px-2 py-0.5 text-[10.5px] text-[var(--fg-secondary)]"
                    >
                      {(m.chiefOfStaff || m.isMaster) && <Crown className="h-3 w-3 shrink-0 text-amber-500" />}
                      <span>
                        {m.name} · {m.role}
                      </span>
                    </span>
                  ))}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
                <div className="flex items-center gap-2.5 text-[11px] text-[var(--fg-muted)]">
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3.5 w-3.5" />
                    {pkg.members.length} 成员 · {pkg.groups.length} 群
                  </span>
                  {pkg.routines && pkg.routines.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-[var(--fg-muted)]">
                      <Clock className="h-3 w-3" />
                      {pkg.routines.length} 例行
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {pkg.custom && (
                    <button
                      type="button"
                      onClick={() => {
                        setCustomPlaybooks(removeCustomPlaybook(pkg.id));
                        pushToast({ tone: "info", title: `已从画廊移除「${pkg.name}」` });
                      }}
                      title="从画廊移除此自定义剧本"
                      className="cursor-pointer rounded-xl p-1.5 text-[var(--fg-muted)] hover:bg-rose-500/12 hover:text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openDeployPreview(pkg)}
                    title="查看成员系统提示词与部署明细"
                    className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--fg-primary)]"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    详情
                  </button>
                  <button
                    type="button"
                    disabled={!!deployingId}
                    onClick={() => openDeployPreview(pkg)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-45 ${
                      analysis.fullyAligned
                        ? "border border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : "bg-[var(--accent)] text-white"
                    }`}
                  >
                    {busy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : analysis.fullyAligned ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {statusLabel}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* 部署预检 & 提示词详情弹窗（防静默挪窝 / 覆写主控，可选择是否安装例行模板） */}
      {previewPkg && previewAnalysis && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={() => !deployingId && setPreviewPkg(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="craft-float anim-enter flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: previewPkg.accent }} />
                  <h3 className="truncate text-sm font-semibold text-[var(--fg-primary)]">
                    {previewPkg.name} · 部署预检与成员明细
                  </h3>
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                  新增 {previewAnalysis.toCreate.length} 位 · 复用 {previewAnalysis.existing.length} 位 · 协同群{" "}
                  {previewAnalysis.groupsToCreate.length} 新建 / {previewAnalysis.groupsToSync.length} 补齐
                </p>
              </div>
              <button
                type="button"
                onClick={() => !deployingId && setPreviewPkg(null)}
                className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
              {previewAnalysis.hasConflicts && (
                <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3 text-[11.5px] text-amber-700 dark:text-amber-300">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    检测到同名智能体编排差异（默认保留你的现有配置，不会静默覆写）
                  </div>
                  <div className="mt-2 space-y-1.5">
                    {previewAnalysis.existing.some((e) => e.sectionDiffers) && (
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={deployOpts.relocateExistingSections}
                          onChange={(e) =>
                            setDeployOpts((p) => ({ ...p, relocateExistingSections: e.target.checked }))
                          }
                        />
                        <span>将已有同名成员迁入剧本目标部门（不勾则保留其原部门）</span>
                      </label>
                    )}
                    {previewAnalysis.existing.some((e) => e.wouldOverrideMaster) && (
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={deployOpts.overrideMaster}
                          onChange={(e) => setDeployOpts((p) => ({ ...p, overrideMaster: e.target.checked }))}
                        />
                        <span>切换全局主控为剧本指定主控（不勾则保留当前主控）</span>
                      </label>
                    )}
                  </div>
                </div>
              )}

              {/* 成员清单与专属系统提示词 */}
              <div className="space-y-2">
                <div className="font-semibold text-[var(--fg-primary)]">成员与专属系统提示词</div>
                {previewPkg.members.map((m) => {
                  const ex = previewAnalysis.existing.find((x) => x.spec.name === m.name);
                  return (
                    <div
                      key={m.name}
                      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                          {(m.isMaster || m.chiefOfStaff) && <Crown className="h-3.5 w-3.5 text-amber-500" />}
                          <span>{m.name}</span>
                          <span className="font-normal text-[var(--fg-muted)]">· {m.role}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[var(--fg-secondary)]">
                            {m.section}
                          </span>
                          {m.modelHint && (
                            <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[var(--fg-muted)]">
                              {m.modelHint}
                            </span>
                          )}
                          {m.computer && m.computer !== "off" && (
                            <span className="rounded bg-sky-500/12 px-1.5 py-0.5 text-sky-600 dark:text-sky-400">
                              本机执行
                            </span>
                          )}
                          <span
                            className={`rounded px-1.5 py-0.5 font-medium ${
                              ex
                                ? ex.sectionDiffers
                                  ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                                  : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                : "bg-[var(--accent-soft)] text-[var(--accent)]"
                            }`}
                          >
                            {ex ? (ex.sectionDiffers ? `已有·原在「${ex.currentSection || "协作池"}」` : "已存在") : "将新建"}
                          </span>
                        </div>
                      </div>
                      {m.systemPrompt && (
                        <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--fg-secondary)]">
                          {m.systemPrompt}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* 协同群与例行模板 */}
              {previewPkg.groups.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-semibold text-[var(--fg-primary)]">协同群聊</div>
                  {previewPkg.groups.map((g) => {
                    const sync = previewAnalysis.groupsToSync.find((x) => x.spec.name === g.name);
                    const toAdd = previewAnalysis.groupsToCreate.some((x) => x.name === g.name);
                    return (
                      <div
                        key={g.name}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--fg-primary)]">{g.name}</div>
                          <div className="truncate text-[11px] text-[var(--fg-muted)]">{g.goal}</div>
                        </div>
                        <span className="shrink-0 rounded-md bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--fg-secondary)]">
                          {toAdd ? "将新建" : sync ? `补齐 +${sync.missingNames.length} 人` : "已齐备"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {previewPkg.routines && previewPkg.routines.length > 0 && (
                <div className="space-y-1.5">
                  <label className="flex cursor-pointer items-center justify-between font-semibold text-[var(--fg-primary)]">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-[var(--accent)]" />
                      附带例行任务模板（默认暂停，需你手动启用）
                    </span>
                    <input
                      type="checkbox"
                      checked={deployOpts.installRoutines}
                      onChange={(e) => setDeployOpts((p) => ({ ...p, installRoutines: e.target.checked }))}
                    />
                  </label>
                  {previewPkg.routines.map((r) => (
                    <div
                      key={`${r.botName}-${r.name}`}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-3 py-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--fg-primary)]">
                          {r.name} · <span className="text-[var(--accent)]">{r.botName}</span>
                        </span>
                        <span className="font-mono text-[10px] text-[var(--fg-muted)]">{r.cron}</span>
                      </div>
                      <p className="mt-1 text-[var(--fg-muted)]">{r.prompt}</p>
                    </div>
                  ))}
                </div>
              )}

              {previewAnalysis.existing.length > 0 && (
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50 px-3 py-2 text-[11px] text-[var(--fg-secondary)]">
                  <input
                    type="checkbox"
                    checked={deployOpts.overwriteExistingPrompts}
                    onChange={(e) =>
                      setDeployOpts((p) => ({ ...p, overwriteExistingPrompts: e.target.checked }))
                    }
                  />
                  <span>同时用剧本专属系统提示词更新已有同名成员（默认仅写入新建成员）</span>
                </label>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3">
              <button
                type="button"
                disabled={!!deployingId}
                onClick={() => setPreviewPkg(null)}
                className="cursor-pointer rounded-xl px-3 py-1.5 text-xs text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!!deployingId}
                onClick={() => void deployPlaybook(previewPkg, deployOpts)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-45"
              >
                {deployingId === previewPkg.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {deployingId === previewPkg.id ? "部署中…" : "确认部署"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
