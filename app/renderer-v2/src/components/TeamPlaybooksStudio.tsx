import React, { useMemo, useState } from "react";
import { Sparkles, Download, Upload, CheckCircle2, Loader2, Users, Copy, Crown } from "lucide-react";
import {
  BUILTIN_TEAM_PLAYBOOKS,
  exportTeamPlaybook,
  parseTeamPlaybookJson,
  type TeamPlaybookPackage,
} from "../lib/teamPlaybooks";
import { useAppStore } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";
import { playSound } from "../lib/soundscape";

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
  const pushToast = useAppStore((s) => s.pushToast);

  const [deployingId, setDeployingId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importJson, setImportJson] = useState("");

  const existingNames = useMemo(() => new Set(bots.map((b) => b.name)), [bots]);

  const deployPlaybook = async (pkg: TeamPlaybookPackage) => {
    const api = getBridge();
    if (!api || deployingId) return;
    setDeployingId(pkg.id);
    try {
      const currentBots = useAppStore.getState().bots;
      const byName = new Map(currentBots.map((b) => [b.name, b.id]));
      let createdCount = 0;

      for (const m of pkg.members) {
        let id = byName.get(m.name);
        if (!id) {
          const created = await api.bots.create(`${m.name}，${m.role}，${m.persona}`, {
            name: m.name,
            role: m.role,
            persona: m.persona,
          });
          id = created?.id;
          if (id) {
            byName.set(m.name, id);
            createdCount++;
          }
        }
        if (id) {
          await api.bots.update(id, {
            section: m.section,
            ...(m.isMaster ? { isMaster: true } : {}),
            ...(m.chiefOfStaff ? { chiefOfStaff: true } : {}),
            ...(m.managedSections?.length ? { managedSections: m.managedSections } : {}),
          });
        }
      }

      const currentGroups = useAppStore.getState().groups;
      for (const g of pkg.groups) {
        if (currentGroups.some((x) => x.name === g.name)) continue;
        const memberIds = g.memberNames.map((n) => byName.get(n)).filter((x): x is string => !!x);
        if (memberIds.length >= 2) {
          await api.groups.create(g.name, memberIds, { settings: { goal: g.goal, relay: true, maxTurns: 6 } });
        }
      }

      await Promise.all([refreshBots(), refreshGroups()]);
      playSound("chime", soundEnabled);
      pushToast({
        tone: "success",
        title: `已部署「${pkg.name}」`,
        detail: `新增 ${createdCount} 位智能体并完成部门编排，点击前往团队地图查看`,
        action: { label: "打开团队地图", onClick: () => setSpace("mission") },
      });
    } catch (e) {
      pushToast({ tone: "error", title: "部署剧本失败", detail: formatError(e) });
    } finally {
      setDeployingId(null);
    }
  };

  const handleExportCurrent = async () => {
    const idMap = new Map(bots.map((b) => [b.id, b.name]));
    const pkg = exportTeamPlaybook("我的 Harness OS 组织剧本", bots, groups, idMap);
    const json = JSON.stringify(pkg, null, 2);
    await getBridge()?.system?.copy?.(json);
    playSound("tick", soundEnabled);
    pushToast({ tone: "success", title: "已复制脱敏组织剧本 JSON（.harness-team.json）", detail: "不含任何密钥或隐私凭证，可直接分享给他人一键导入" });
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseTeamPlaybookJson(importJson);
    if (!parsed.ok) {
      pushToast({ tone: "error", title: "剧本校验失败", detail: parsed.error });
      return;
    }
    setImportOpen(false);
    setImportJson("");
    await deployPlaybook(parsed.pkg);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--fg-primary)]">组织剧本画廊（Team Playbooks）</h2>
          <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
            一键拉起整套多部门 AI 组织、主管汇报线与协作群聊；支持脱敏导出与导入分享
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={bots.length === 0}
            onClick={() => void handleExportCurrent()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] disabled:opacity-45"
          >
            <Copy className="h-3.5 w-3.5" />
            导出当前组织
          </button>
          <button
            type="button"
            onClick={() => setImportOpen((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
          >
            <Upload className="h-3.5 w-3.5" />
            导入剧本 JSON
          </button>
        </div>
      </div>

      {importOpen && (
        <form onSubmit={(e) => void handleImportSubmit(e)} className="specular-card space-y-2.5 rounded-2xl p-4 text-xs">
          <div className="font-semibold text-[var(--fg-primary)]">粘贴 `.harness-team.json` 组织剧本</div>
          <textarea
            rows={5}
            value={importJson}
            onChange={(e) => setImportJson(e.target.value)}
            placeholder='{"schema":"harness-team/v1","name":"...","members":[...],"groups":[...]}'
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setImportOpen(false)} className="cursor-pointer rounded-lg px-3 py-1.5 text-[var(--fg-muted)]">
              取消
            </button>
            <button type="submit" disabled={!importJson.trim()} className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-[var(--accent)] px-4 py-1.5 font-medium text-white disabled:opacity-45">
              <Download className="h-3.5 w-3.5" />
              校验并一键部署
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {BUILTIN_TEAM_PLAYBOOKS.map((pkg) => {
          const allDeployed = pkg.members.every((m) => existingNames.has(m.name));
          const busy = deployingId === pkg.id;
          return (
            <div key={pkg.id} className="specular-card flex flex-col justify-between rounded-3xl p-5">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: pkg.accent }} />
                      <h3 className="text-sm font-semibold text-[var(--fg-primary)]">{pkg.name}</h3>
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
                      <span>{m.name} · {m.role}</span>
                    </span>
                  ))}
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3">
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--fg-muted)]">
                  <Users className="h-3.5 w-3.5" />
                  {pkg.members.length} 位成员 · {pkg.groups.length} 个协同群
                </span>
                <button
                  type="button"
                  disabled={!!deployingId}
                  onClick={() => void deployPlaybook(pkg)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-45 ${
                    allDeployed
                      ? "border border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : "bg-[var(--accent)] text-white"
                  }`}
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : allDeployed ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {busy ? "部署中…" : allDeployed ? "已部署 · 补全编排" : "一键整团部署"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
