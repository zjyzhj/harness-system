import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Sparkles,
  X,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Users,
  Building2,
  Plus,
  Trash2,
  FolderOpen,
  Wand2,
  Undo2,
  Check,
  CheckCircle2,
  Loader2,
  Terminal,
  Globe,
  Clock,
  Workflow,
  Blocks,
  BookmarkPlus,
  Crown,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Lock,
  Layers,
  RotateCcw,
  Cpu,
  Pencil,
  Network,
  Download,
  Zap,
  Maximize2,
  Minimize2,
} from "lucide-react";
import {
  UNASSIGNED_SECTION_PLACEHOLDER,
  attachExistingBotMatches,
  auditVariantBoundaries,
  compileMemberSystemPrompt,
  hardenVariantBoundaries,
  resolveProviderAndModelFromHint,
  type OrgArchitectResult,
  type OrgBlueprintVariant,
  type OrgBoundaryAuditReport,
  type OrgComputerMode,
  type OrgConsentMode,
  type OrgDepartmentSpec,
  type OrgEnvironmentContext,
  type OrgMemberDraft,
  type OrgMemberMergeStrategy,
  type OrgReasoningMode,
  type OrgVariantTier,
} from "@core/org-architect";
import { saveCustomPlaybook, type TeamPlaybookPackage } from "../lib/teamPlaybooks";
import { useAppStore } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";
import { playSound } from "../lib/soundscape";

const SCENARIO_PRESETS: Array<{ label: string; prompt: string }> = [
  {
    label: "全栈研发 + 红队审阅",
    prompt: "我们要开发并重构一套多模块全栈工程，需要架构主控拆单、执行手写代码跑单测，以及独立的红队 Diff 安全审阅与 QA 验收部门，执行与审阅严格分权。",
  },
  {
    label: "跨境电商选品 · 种草 · 合规",
    prompt: "运营一个跨境独立站与小红书内容矩阵：需要挖掘竞品差评痛点选品、产出多模态种草文案与信息卡，并配独立的广告法合规审查与网页后台草稿代办。",
  },
  {
    label: "投研量化 · 回测 · 独立风控",
    prompt: "开展量化策略因子挖掘与宏观投研：需要一手财报信源追踪、本地向量化回测脚本验证，以及拥有一票否决权的独立风控官核查未来函数与过拟合。",
  },
  {
    label: "深度课题 · 红蓝对抗证伪",
    prompt: "针对前沿技术与商业尽调课题开展深度研究：设立首席研究立论、一手文献检索、数据建模实验，以及专门唱反调找反例的独立证伪验证部门。",
  },
  {
    label: "高敏合同票据 · 法务财务双审",
    prompt: "处理企业日常采购合同与财务报销票据：只读批量提取 PDF/表格要素台账，由法务财务风控岗独立排查违约陷阱与金额差错，所有原件严禁覆写。",
  },
];

const QUICK_REFINE_CHIPS = [
  "增加一个独立法务与隐私合规审阅岗，禁止写文件和外网传输",
  "全员审批边界收紧为「每次询问（最高安全护栏）」",
  "精简为核心双人制衡搭档，去掉定时例行",
  "补充一条工作日早上 9 点的进展与阻塞风险巡检例行",
];

const QUICK_FORBIDDEN_SNIPPETS = [
  "严禁修改或删除工作区外任何宿主文件",
  "严禁未经审批直接对外发布或推送远端",
  "严禁在输出或外发消息中暴露明文密钥与隐私数据",
  "严禁越过独立审阅岗直接宣告高风险任务完结",
];

const CONSENT_META: Record<OrgConsentMode, { label: string; desc: string; badgeClass: string }> = {
  ask: {
    label: "每次询问",
    desc: "写文件、命令与敏感动作均须人工批准",
    badgeClass: "border-amber-500/40 bg-amber-500/12 text-amber-600 dark:text-amber-300",
  },
  auto: {
    label: "安全自动",
    desc: "授权目录内自动执行，越界/高危必问",
    badgeClass: "border-sky-500/40 bg-sky-500/12 text-sky-600 dark:text-sky-300",
  },
  always: {
    label: "高度信任",
    desc: "除强审批红线外尽量自动放行",
    badgeClass: "border-emerald-500/40 bg-emerald-500/12 text-emerald-600 dark:text-emerald-300",
  },
};

function variantToCustomPlaybook(variant: OrgBlueprintVariant, scenario: string): TeamPlaybookPackage {
  const activeMembers = variant.members.filter((m) => m.enabled);
  const enabledNames = new Set(activeMembers.map((m) => m.name));
  return {
    schema: "harness-team/v1",
    id: `ai-org-${Date.now().toString(36)}`,
    name: variant.title,
    tagline: variant.badge,
    description: `${variant.summary}（场景：${scenario.slice(0, 80)}）`,
    accent: variant.accent || "#2563eb",
    custom: true,
    exportedAt: new Date().toISOString(),
    recommendedPlugins: variant.recommendedPlugins,
    members: activeMembers.map((m) => ({
      name: m.name,
      role: m.role,
      persona: m.persona,
      section: m.section,
      systemPrompt: compileMemberSystemPrompt(m),
      isMaster: m.isMaster,
      chiefOfStaff: m.chiefOfStaff,
      managedSections: m.managedSections,
      modelHint: m.modelHint || m.boundary.agentCli,
      readOnlyBoundary: m.boundary.readOnlyBoundary,
      computer: m.boundary.computer,
      reasoning: m.reasoning,
      permissionMode: m.boundary.consentMode,
      disabledSkills: m.boundary.disabledSkills,
    })),
    groups: variant.groups
      .filter((g) => g.enabled)
      .map((g) => ({
        name: g.name,
        goal: g.goal,
        memberNames: g.memberNames.filter((n) => enabledNames.has(n)),
      }))
      .filter((g) => g.memberNames.length >= 2),
    routines: variant.routines
      .filter((r) => r.enabled && enabledNames.has(r.botName))
      .map((r) => ({
        name: r.name,
        botName: r.botName,
        cron: r.cron,
        prompt: r.prompt,
        enabledByDefault: r.activateImmediately,
      })),
  };
}

function truncateLabel(text: string, maxChars: number): string {
  const s = text.trim();
  return s.length > maxChars ? `${s.slice(0, maxChars - 1)}…` : s;
}

interface OrgBlueprintTopologySvgProps {
  variant: OrgBlueprintVariant;
  auditReport: OrgBoundaryAuditReport | null;
  selectedMemberId: string | null;
  expanded: boolean;
  onToggleExpanded: () => void;
  onSelectMember: (id: string) => void;
}

function OrgBlueprintTopologySvg({
  variant,
  auditReport,
  selectedMemberId,
  expanded,
  onToggleExpanded,
  onSelectMember,
}: OrgBlueprintTopologySvgProps) {
  const layout = useMemo(() => {
    const riskMemberIds = new Set(
      (auditReport?.items ?? [])
        .filter((i) => i.level === "risk" && i.memberId)
        .map((i) => i.memberId as string),
    );
    const warnMemberIds = new Set(
      (auditReport?.items ?? [])
        .filter((i) => i.level === "warn" && i.memberId)
        .map((i) => i.memberId as string),
    );

    const masterMember = variant.members.find((m) => m.isMaster && m.enabled) ?? variant.members.find((m) => m.isMaster) ?? null;

    // 整理部门及其成员（若主控单独置顶展示，部门卡片里仍保留或标注，这里让主控专属置顶指挥层，其余成员归位部门）
    const deptsWithMembers = variant.departments.map((d) => ({
      dept: d,
      members: variant.members.filter((m) => m.section === d.name && m.id !== masterMember?.id),
    }));
    // 兜底：不在任何声明部门的成员
    const knownDepts = new Set(variant.departments.map((d) => d.name));
    const orphanMembers = variant.members.filter((m) => !knownDepts.has(m.section) && m.id !== masterMember?.id);
    if (orphanMembers.length > 0) {
      deptsWithMembers.push({
        dept: {
          id: "dept-orphan",
          name: "协作支援部",
          mission: "跨部门补充角色",
          boundaryNote: "遵循最小权限边界",
          color: "#64748b",
        },
        members: orphanMembers,
      });
    }

    const visibleDepts = deptsWithMembers.filter(
      (entry) => entry.members.length > 0 || entry.dept.name !== masterMember?.section || deptsWithMembers.length <= 1,
    );

    const cols = expanded
      ? Math.min(3, Math.max(1, visibleDepts.length))
      : Math.min(2, Math.max(1, visibleDepts.length));
    const width = expanded ? 920 : 620;
    const padX = 18;
    const gapX = 16;
    const gapY = 18;
    const colW = (width - padX * 2 - gapX * (cols - 1)) / cols;
    const headerH = 44;
    const nodeH = 44;
    const nodeGap = 8;
    const deptPad = 10;

    type NodeBox = {
      member: OrgMemberDraft;
      x: number;
      y: number;
      w: number;
      h: number;
      cx: number;
      cy: number;
      isTopMaster?: boolean;
    };
    const nodeBoxes = new Map<string, NodeBox>();
    const nodeByName = new Map<string, NodeBox>();

    let curY = 16;
    if (masterMember) {
      const mw = Math.min(280, width - padX * 2);
      const mh = 52;
      const mx = (width - mw) / 2;
      const box: NodeBox = {
        member: masterMember,
        x: mx,
        y: curY,
        w: mw,
        h: mh,
        cx: mx + mw / 2,
        cy: curY + mh / 2,
        isTopMaster: true,
      };
      nodeBoxes.set(masterMember.id, box);
      nodeByName.set(masterMember.name, box);
      curY += mh + 34;
    }

    type DeptBox = {
      dept: OrgDepartmentSpec;
      x: number;
      y: number;
      w: number;
      h: number;
      members: OrgMemberDraft[];
    };
    const deptBoxes: DeptBox[] = [];

    for (let rowStart = 0; rowStart < visibleDepts.length; rowStart += cols) {
      const rowSlice = visibleDepts.slice(rowStart, rowStart + cols);
      const rowHeight = Math.max(
        ...rowSlice.map((entry) => {
          const count = Math.max(1, entry.members.length);
          return headerH + deptPad + count * nodeH + Math.max(0, count - 1) * nodeGap + deptPad;
        }),
        96,
      );

      rowSlice.forEach((entry, colIdx) => {
        const dx = padX + colIdx * (colW + gapX);
        const dy = curY;
        deptBoxes.push({
          dept: entry.dept,
          x: dx,
          y: dy,
          w: colW,
          h: rowHeight,
          members: entry.members,
        });

        entry.members.forEach((m, mIdx) => {
          const nx = dx + deptPad;
          const ny = dy + headerH + deptPad + mIdx * (nodeH + nodeGap);
          const nw = colW - deptPad * 2;
          const box: NodeBox = {
            member: m,
            x: nx,
            y: ny,
            w: nw,
            h: nodeH,
            cx: nx + nw / 2,
            cy: ny + nodeH / 2,
          };
          nodeBoxes.set(m.id, box);
          nodeByName.set(m.name, box);
        });
      });

      curY += rowHeight + gapY;
    }

    // 计算指挥线（主控 → 各部门主管/首岗）
    type EdgeSpec = {
      key: string;
      kind: "command" | "handoff";
      fromId: string;
      toId: string;
      d: string;
    };
    const edges: EdgeSpec[] = [];

    if (masterMember) {
      const mBox = nodeBoxes.get(masterMember.id);
      if (mBox) {
        const managed = new Set(masterMember.managedSections ?? []);
        for (const db of deptBoxes) {
          if (managed.size > 0 && !managed.has(db.dept.name)) continue;
          const chief =
            db.members.find((x) => x.chiefOfStaff && x.enabled) ??
            db.members.find((x) => x.enabled) ??
            db.members[0];
          if (!chief) continue;
          const tBox = nodeBoxes.get(chief.id);
          if (!tBox) continue;
          const startX = mBox.cx;
          const startY = mBox.y + mBox.h;
          const endX = tBox.cx;
          const endY = db.y;
          const midY = startY + (endY - startY) * 0.55;
          edges.push({
            key: `cmd-${masterMember.id}-${chief.id}`,
            kind: "command",
            fromId: masterMember.id,
            toId: chief.id,
            d: `M ${startX} ${startY} C ${startX} ${midY}, ${endX} ${midY}, ${endX} ${endY}`,
          });
        }
      }
    }

    // 计算上下游交接连线（boundary.handoffTo）
    const seenPairs = new Set<string>();
    for (const m of variant.members) {
      const fromBox = nodeBoxes.get(m.id);
      if (!fromBox) continue;
      for (const peerName of m.boundary.handoffTo) {
        const toBox = nodeByName.get(peerName);
        if (!toBox || toBox.member.id === m.id) continue;
        const pairKey = `${m.id}->${toBox.member.id}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        const sameCol = Math.abs(fromBox.cx - toBox.cx) < 40;
        let d: string;
        if (sameCol) {
          const sx = fromBox.x + fromBox.w;
          const sy = fromBox.cy;
          const ex = toBox.x + toBox.w;
          const ey = toBox.cy;
          const curveX = Math.min(width - 6, Math.max(sx, ex) + 28);
          d = `M ${sx} ${sy} C ${curveX} ${sy}, ${curveX} ${ey}, ${ex} ${ey}`;
        } else {
          const goRight = toBox.cx > fromBox.cx;
          const sx = goRight ? fromBox.x + fromBox.w : fromBox.x;
          const sy = fromBox.cy;
          const ex = goRight ? toBox.x : toBox.x + toBox.w;
          const ey = toBox.cy;
          const dx = (ex - sx) * 0.45;
          d = `M ${sx} ${sy} C ${sx + dx} ${sy}, ${ex - dx} ${ey}, ${ex} ${ey}`;
        }
        edges.push({
          key: `hf-${pairKey}`,
          kind: "handoff",
          fromId: m.id,
          toId: toBox.member.id,
          d,
        });
      }
    }

    const totalHeight = Math.max(220, curY + 12);
    return { width, totalHeight, deptBoxes, nodeBoxes: Array.from(nodeBoxes.values()), edges, riskMemberIds, warnMemberIds };
  }, [variant, auditReport, expanded]);

  return (
    <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2.5 text-[var(--fg-muted)]">
          <span className="inline-flex items-center gap-1 font-semibold text-[var(--fg-primary)]">
            <Network className="h-3.5 w-3.5 text-[var(--accent)]" />
            实时组织拓扑与交接契约图
          </span>
          <span className="inline-flex items-center gap-1 text-[10px]">
            <span className="inline-block h-0.5 w-3.5 rounded bg-amber-500" />
            指挥汇报线
          </span>
          <span className="inline-flex items-center gap-1 text-[10px]">
            <span className="inline-block h-0.5 w-3.5 border-t border-dashed border-sky-400" />
            交接契约
          </span>
          <span className="inline-flex items-center gap-1 text-[10px]">
            <span className="inline-block h-2 w-2 rounded-full bg-rose-500" />
            体检风险
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleExpanded}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
        >
          {expanded ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
          {expanded ? "还原分栏视图" : "展开全宽架构大图"}
        </button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/90 p-1.5">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.totalHeight}`}
          className="h-auto w-full select-none"
          role="img"
          aria-label="组织部门与交接拓扑图"
        >
          <defs>
            <marker id="org-arrow-cmd" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b" />
            </marker>
            <marker id="org-arrow-hf" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
            </marker>
            <pattern id="org-dot-grid" width="18" height="18" patternUnits="userSpaceOnUse">
              <circle cx="1.5" cy="1.5" r="0.8" fill="currentColor" opacity="0.12" />
            </pattern>
          </defs>

          <rect x="0" y="0" width={layout.width} height={layout.totalHeight} fill="url(#org-dot-grid)" className="text-[var(--fg-muted)]" />

          {/* 部门容器层 */}
          {layout.deptBoxes.map((db) => (
            <g key={db.dept.id}>
              <rect
                x={db.x}
                y={db.y}
                width={db.w}
                height={db.h}
                rx={14}
                fill="var(--bg-surface)"
                fillOpacity={0.86}
                stroke="var(--border-strong)"
                strokeOpacity={0.7}
                strokeWidth={1}
              />
              <rect x={db.x + 1} y={db.y + 1} width={db.w - 2} height={4} rx={2} fill={db.dept.color || "#2563eb"} opacity={0.85} />
              <circle cx={db.x + 14} cy={db.y + 19} r={4} fill={db.dept.color || "#2563eb"} />
              <text
                x={db.x + 24}
                y={db.y + 23}
                fontSize={11.5}
                fontWeight={600}
                fill="var(--fg-primary)"
              >
                {truncateLabel(db.dept.name, expanded ? 18 : 14)}
              </text>
              <text
                x={db.x + db.w - 10}
                y={db.y + 22}
                textAnchor="end"
                fontSize={9.5}
                fill="var(--fg-muted)"
              >
                {db.members.filter((m) => m.enabled).length} 岗
              </text>
              <text
                x={db.x + 12}
                y={db.y + 37}
                fontSize={9}
                fill="var(--fg-muted)"
              >
                {truncateLabel(db.dept.boundaryNote || db.dept.mission, expanded ? 32 : 24)}
              </text>
            </g>
          ))}

          {/* 连线层（先画普通线，高亮当前选中成员的关联边） */}
          {layout.edges.map((edge) => {
            const isRelated = !selectedMemberId || edge.fromId === selectedMemberId || edge.toId === selectedMemberId;
            return (
              <path
                key={edge.key}
                d={edge.d}
                fill="none"
                stroke={edge.kind === "command" ? "#f59e0b" : "#38bdf8"}
                strokeWidth={isRelated ? 1.8 : 1.1}
                strokeDasharray={edge.kind === "handoff" ? "4 3" : undefined}
                opacity={isRelated ? 0.88 : 0.18}
                markerEnd={edge.kind === "command" ? "url(#org-arrow-cmd)" : "url(#org-arrow-hf)"}
              />
            );
          })}

          {/* 成员节点层 */}
          {layout.nodeBoxes.map((nb) => {
            const m = nb.member;
            const isSel = selectedMemberId === m.id;
            const hasRisk = layout.riskMemberIds.has(m.id);
            const hasWarn = !hasRisk && layout.warnMemberIds.has(m.id);
            const consentColor =
              m.boundary.consentMode === "ask"
                ? "#f59e0b"
                : m.boundary.consentMode === "auto"
                  ? "#0ea5e9"
                  : "#10b981";
            return (
              <g
                key={m.id}
                onClick={() => onSelectMember(m.id)}
                className="cursor-pointer"
                opacity={m.enabled ? 1 : 0.45}
              >
                <rect
                  x={nb.x}
                  y={nb.y}
                  width={nb.w}
                  height={nb.h}
                  rx={10}
                  fill={isSel ? "var(--accent-soft)" : "var(--bg-canvas)"}
                  stroke={
                    isSel
                      ? "var(--accent)"
                      : nb.isTopMaster
                        ? "#f59e0b"
                        : hasRisk
                          ? "#f43f5e"
                          : "var(--border-subtle)"
                  }
                  strokeWidth={isSel ? 2 : nb.isTopMaster || hasRisk ? 1.4 : 1}
                  strokeDasharray={!m.enabled ? "4 3" : undefined}
                />

                {/* 风险 / 提醒指示灯 */}
                {(hasRisk || hasWarn) && (
                  <circle
                    cx={nb.x + nb.w - 8}
                    cy={nb.y + 8}
                    r={4}
                    fill={hasRisk ? "#f43f5e" : "#f59e0b"}
                  />
                )}

                <text
                  x={nb.x + 10}
                  y={nb.y + (nb.isTopMaster ? 20 : 18)}
                  fontSize={11}
                  fontWeight={600}
                  fill="var(--fg-primary)"
                >
                  {nb.isTopMaster ? "👑 " : m.chiefOfStaff ? "★ " : ""}
                  {truncateLabel(m.name, expanded ? 18 : 13)}
                </text>
                <text
                  x={nb.x + 10}
                  y={nb.y + (nb.isTopMaster ? 36 : 33)}
                  fontSize={9}
                  fill="var(--fg-muted)"
                >
                  {truncateLabel(m.role, expanded ? 22 : 16)}
                </text>

                {/* 右下角微权限徽章 */}
                <g transform={`translate(${nb.x + nb.w - 56}, ${nb.y + nb.h - 17})`}>
                  <rect x={0} y={0} width={48} height={13} rx={4} fill={consentColor} fillOpacity={0.16} stroke={consentColor} strokeOpacity={0.45} strokeWidth={0.7} />
                  <text x={24} y={9.5} textAnchor="middle" fontSize={8} fontWeight={600} fill={consentColor}>
                    {m.boundary.consentMode === "ask" ? "每次询问" : m.boundary.consentMode === "auto" ? "安全自动" : "高度信任"}
                  </text>
                </g>

                {m.boundary.readOnlyBoundary ? (
                  <g transform={`translate(${nb.x + nb.w - 76}, ${nb.y + nb.h - 17})`}>
                    <rect x={0} y={0} width={17} height={13} rx={4} fill="#f59e0b" fillOpacity={0.18} />
                    <text x={8.5} y={9.5} textAnchor="middle" fontSize={8} fontWeight={700} fill="#f59e0b">
                      只读
                    </text>
                  </g>
                ) : m.boundary.computer !== "off" ? (
                  <g transform={`translate(${nb.x + nb.w - 76}, ${nb.y + nb.h - 17})`}>
                    <rect x={0} y={0} width={17} height={13} rx={4} fill="#10b981" fillOpacity={0.18} />
                    <text x={8.5} y={9.5} textAnchor="middle" fontSize={8} fontWeight={700} fill="#10b981">
                      GUI
                    </text>
                  </g>
                ) : null}

                {m.boundary.allowBrowser && (
                  <g
                    transform={`translate(${nb.x + nb.w - (m.boundary.readOnlyBoundary || m.boundary.computer !== "off" ? 96 : 76)}, ${nb.y + nb.h - 17})`}
                  >
                    <rect x={0} y={0} width={17} height={13} rx={4} fill="#0ea5e9" fillOpacity={0.18} />
                    <text x={8.5} y={9.5} textAnchor="middle" fontSize={8} fontWeight={700} fill="#0ea5e9">
                      🌐
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--fg-muted)]">
        <span>点击图中任意岗位节点，立即在右侧检视并调整其职责红线、工作目录与沙箱权限</span>
        <span>只读 = 物理只读内核沙箱 · GUI = 桌面屏幕操控 · 🌐 = 专属活体浏览器</span>
      </div>
    </div>
  );
}

export function ScenarioOrgArchitectModal() {
  const open = useAppStore((s) => s.orgArchitectOpen);
  const seed = useAppStore((s) => s.orgArchitectSeed);
  const closeOrgArchitect = useAppStore((s) => s.closeOrgArchitect);
  const bots = useAppStore((s) => s.bots);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const refreshBots = useAppStore((s) => s.refreshBots);
  const refreshGroups = useAppStore((s) => s.refreshGroups);
  const setSpace = useAppStore((s) => s.setSpace);
  const setHoloViewMode = useAppStore((s) => s.setHoloViewMode);
  const selectGroup = useAppStore((s) => s.selectGroup);
  const pushToast = useAppStore((s) => s.pushToast);

  const [scenario, setScenario] = useState("");
  const [preferredCwd, setPreferredCwd] = useState("");
  const [strictIsolation, setStrictIsolation] = useState(false);
  const [selectedProviderId, setSelectedProviderId] = useState("");
  const [aiError, setAiError] = useState<string | null>(null);

  const [envCtx, setEnvCtx] = useState<OrgEnvironmentContext & { defaultWorkspace?: string; airGapMode?: boolean }>({});
  const [generating, setGenerating] = useState(false);
  const [refining, setRefining] = useState(false);
  const [loadingCurrent, setLoadingCurrent] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [streamProgress, setStreamProgress] = useState<{
    mode: "generate" | "refine";
    phase: "connecting" | "thinking" | "generating";
    providerLabel: string;
    thinkingChars: number;
    outputChars: number;
    elapsedMs: number;
  } | null>(null);

  const [archResult, setArchResult] = useState<OrgArchitectResult | null>(null);
  const [activeTier, setActiveTier] = useState<OrgVariantTier>("balanced");
  const [draft, setDraft] = useState<OrgBlueprintVariant | null>(null);
  const [historyStack, setHistoryStack] = useState<OrgBlueprintVariant[]>([]);
  const [latestChangeLog, setLatestChangeLog] = useState<string[]>([]);

  const [leftTab, setLeftTab] = useState<"topology" | "graph" | "combos">("topology");
  const [graphExpanded, setGraphExpanded] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [refineInput, setRefineInput] = useState("");

  // 边界编辑临时输入框
  const [newRespText, setNewRespText] = useState("");
  const [newForbidText, setNewForbidText] = useState("");
  const [newGateText, setNewGateText] = useState("");
  const [addingDeptName, setAddingDeptName] = useState("");
  const [showAddDept, setShowAddDept] = useState(false);
  const [renamingDeptId, setRenamingDeptId] = useState<string | null>(null);
  const [renamingDeptName, setRenamingDeptName] = useState("");
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [showDeployConfirm, setShowDeployConfirm] = useState(false);
  const [showSnapshotsPanel, setShowSnapshotsPanel] = useState(false);
  const [restoringSnapshotId, setRestoringSnapshotId] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<
    Array<{
      id: string;
      label: string;
      createdAt: number;
      botCount: number;
      departmentCount: number;
      groupCount: number;
    }>
  >([]);

  // 防止关闭弹窗或快速重试时遗留孤儿 CLI 进程与竞态回写
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const inFlightAiRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (inFlightAiRef.current) {
        void getBridge()?.orgArchitect?.cancel?.();
      }
    };
  }, []);

  useEffect(() => {
    inFlightAiRef.current = generating || refining;
  }, [generating, refining]);

  const handleSafeClose = useCallback(() => {
    if (deploying) return;
    if (inFlightAiRef.current) {
      requestSeqRef.current += 1;
      void getBridge()?.orgArchitect?.cancel?.();
      setGenerating(false);
      setRefining(false);
      setStreamProgress(null);
    }
    setGraphExpanded(false);
    closeOrgArchitect();
  }, [deploying, closeOrgArchitect]);

  const existingSummaries = useMemo(
    () =>
      bots
        .filter((b) => !b.hidden)
        .map((b) => ({
          id: b.id,
          name: b.name,
          role: b.role,
          persona: b.persona,
          section: b.section,
          isMaster: b.isMaster,
        })),
    [bots],
  );

  const refreshSnapshots = useCallback(async () => {
    const list = await getBridge()?.orgArchitect?.listSnapshots?.().catch(() => []);
    if (Array.isArray(list)) setSnapshots(list);
  }, []);

  // 实时边界健康体检评分与问题清单
  const auditReport = useMemo<OrgBoundaryAuditReport | null>(
    () => (draft ? auditVariantBoundaries(draft, existingSummaries) : null),
    [draft, existingSummaries],
  );

  // 打开时拉取本机真实环境（CLI、插件、MCP、技能）与可逆组织快照
  useEffect(() => {
    if (!open) return;
    setShowDeployConfirm(false);
    const api = getBridge();
    void refreshSnapshots();
    if (!api?.orgArchitect?.environment) return;
    void api.orgArchitect
      .environment()
      .then((res) => {
        if (res && typeof res === "object") {
          setEnvCtx(res);
          const list = Array.isArray(res.providers) ? res.providers : [];
          setSelectedProviderId((cur) => {
            if (cur && list.some((p: { id: string }) => p.id === cur)) return cur;
            const def = list.find((p: { isDefault?: boolean }) => p.isDefault) ?? list[0];
            return def?.id ?? "";
          });
        }
      })
      .catch(() => {});
  }, [open]);

  // 订阅主进程流式生成进度
  useEffect(() => {
    if (!open) return;
    const off = getBridge()?.onOrgArchitectProgress?.((ev: any) => {
      if (ev && typeof ev === "object" && inFlightAiRef.current) {
        setStreamProgress(ev);
      }
    });
    return () => {
      off?.();
    };
  }, [open]);

  const runGenerate = useCallback(
    async (customScenario?: string, opts?: { allTiers?: boolean }) => {
      const text = String(customScenario ?? scenario).trim();
      if (!text || generating) return;
      const api = getBridge();
      if (!api?.orgArchitect?.generate) {
        setAiError("未连接到 Harness 桌面主进程，无法调用 AI 模型生成搭配。");
        return;
      }
      const reqSeq = ++requestSeqRef.current;
      setGenerating(true);
      setStreamProgress(null);
      setAiError(null);
      setLatestChangeLog([]);
      setHistoryStack([]);
      try {
        const res: OrgArchitectResult = await api.orgArchitect.generate(text, {
          preferredCwd: preferredCwd.trim() || undefined,
          strictIsolation,
          providerId: selectedProviderId || undefined,
          allTiers: opts?.allTiers,
        });
        if (!mountedRef.current || reqSeq !== requestSeqRef.current) return;
        // 确保与前端最新 bots 列表同步冲突检测
        const syncedVariants = res.variants.map((v) => attachExistingBotMatches(v, existingSummaries));
        const synced: OrgArchitectResult = { ...res, variants: syncedVariants };
        setArchResult(synced);
        const recVar =
          synced.variants.find((v) => v.tier === synced.recommendedTier) ??
          synced.variants[1] ??
          synced.variants[0] ??
          null;
        if (recVar) {
          setActiveTier(recVar.tier);
          const cloned = structuredClone(recVar);
          setDraft(cloned);
          setSelectedMemberId(cloned.members[0]?.id ?? null);
        }
        playSound("tick", soundEnabled);
      } catch (err) {
        if (!mountedRef.current || reqSeq !== requestSeqRef.current) return;
        const msg = formatError(err);
        setAiError(msg);
        pushToast({ tone: "error", title: "AI 生成部门搭配失败", detail: msg });
      } finally {
        if (mountedRef.current && reqSeq === requestSeqRef.current) {
          setGenerating(false);
          setStreamProgress(null);
        }
      }
    },
    [scenario, preferredCwd, strictIsolation, selectedProviderId, existingSummaries, generating, soundEnabled, pushToast],
  );

  // 载入工作台现有组织进行边界体检与 AI 增量重组
  const handleLoadCurrentWorkspace = useCallback(async () => {
    const api = getBridge();
    if (!api?.orgArchitect?.exportCurrent || loadingCurrent) return;
    setLoadingCurrent(true);
    setAiError(null);
    try {
      const exported = await api.orgArchitect.exportCurrent();
      if (!exported?.variant || exported.botCount === 0) {
        pushToast({
          tone: "warn",
          title: "当前工作台暂无现有智能体",
          detail: "请直接描述业务场景，由 AI 实时定制全新的部门与权限搭配。",
        });
        return;
      }
      const syncedVar = attachExistingBotMatches(exported.variant, existingSummaries, {
        preserveUserChoices: true,
      });
      const syntheticResult: OrgArchitectResult = {
        scenario: scenario.trim() || "对当前工作台已有组织进行边界体检、分权加固与 AI 增量重组",
        source: "llm",
        providerId: selectedProviderId || "workspace-snapshot",
        providerName: "现网工作台快照",
        modelLabel: `${exported.botCount} 位现役成员 · ${exported.groupCount} 个群聊`,
        domainLabel: "现网组织诊断与重组",
        rationale: "已真实提取当前工作台部门、角色护栏、终端沙箱与审批级别，可直接一键收紧越权或交给 AI 重组",
        recommendedTier: "balanced",
        variants: [syncedVar],
      };
      setArchResult(syntheticResult);
      setActiveTier("balanced");
      setDraft(structuredClone(syncedVar));
      setSelectedMemberId(syncedVar.members[0]?.id ?? null);
      setHistoryStack([]);
      setShowDeployConfirm(false);
      const extraBits = [
        exported.pipelineCount ? ` · ${exported.pipelineCount} 条流水线` : "",
        exported.hiddenCount ? `（已自动跳过 ${exported.hiddenCount} 位隐藏智能体）` : "",
      ].join("");
      setLatestChangeLog([
        `已无损载入现网组织（${exported.botCount} 位成员 · ${exported.departmentCount ?? syncedVar.departments.length} 个部门 · ${exported.groupCount} 个协同群 · ${exported.routineCount} 条例行${extraBits}），支持毫秒级 AI 增量 Patch 重组`,
      ]);
      if (!scenario.trim()) {
        setScenario("优化当前工作台的部门划分与角色安全边界，强化执行与审阅分权");
      }
      playSound("tick", soundEnabled);
    } catch (err) {
      pushToast({ tone: "error", title: "载入现有组织失败", detail: formatError(err) });
    } finally {
      setLoadingCurrent(false);
    }
  }, [loadingCurrent, existingSummaries, scenario, soundEnabled, pushToast]);

  // 响应从外部（聊天流、命令面板、Omnibar、Bot 工具）带种子场景唤起
  useEffect(() => {
    if (!open || !seed) return;
    if (seed.scenario) {
      setScenario(seed.scenario);
      if (seed.autoGenerate) {
        void runGenerate(seed.scenario);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, seed?.nonce]);

  // Esc 关闭弹窗（自动中止正在运行的后台 CLI 进程）
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !deploying) {
        handleSafeClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, deploying, handleSafeClose]);

  const handleSwitchTier = (tier: OrgVariantTier) => {
    if (!archResult) return;
    const target = archResult.variants.find((v) => v.tier === tier);
    if (!target) return;
    if (draft) setHistoryStack((prev) => [...prev.slice(-8), structuredClone(draft)]);
    const next = attachExistingBotMatches(structuredClone(target), existingSummaries);
    setActiveTier(tier);
    setDraft(next);
    setSelectedMemberId(next.members[0]?.id ?? null);
    setLatestChangeLog([`已切换至「${target.title}」编制基底`]);
    playSound("tick", soundEnabled);
  };

  const commitDraftUpdate = (updater: (cur: OrgBlueprintVariant) => OrgBlueprintVariant, recordHistory = false) => {
    setDraft((cur) => {
      if (!cur) return cur;
      if (recordHistory) {
        setHistoryStack((prev) => [...prev.slice(-8), structuredClone(cur)]);
      }
      return attachExistingBotMatches(updater(structuredClone(cur)), existingSummaries, {
        preserveUserChoices: true,
      });
    });
  };

  const handleHardenBoundaries = () => {
    if (!draft) return;
    const { variant: hardened, fixes } = hardenVariantBoundaries(draft);
    if (fixes.length === 0) {
      pushToast({ tone: "info", title: "当前边界配置已处于高安全护栏状态" });
      return;
    }
    setHistoryStack((prev) => [...prev.slice(-8), structuredClone(draft)]);
    setDraft(attachExistingBotMatches(hardened, existingSummaries, { preserveUserChoices: true }));
    setLatestChangeLog(fixes);
    playSound("chime", soundEnabled);
    pushToast({ tone: "success", title: `已完成 ${fixes.length} 项边界安全加固`, detail: fixes[0] });
  };

  const handleRenameDepartment = (deptId: string, oldName: string, nextRaw: string) => {
    const clean = nextRaw.trim();
    setRenamingDeptId(null);
    setRenamingDeptName("");
    if (!clean || clean === oldName) return;
    commitDraftUpdate((cur) => {
      if (cur.departments.some((d) => d.id !== deptId && d.name === clean)) {
        // 合并到已有同名部门
        cur.departments = cur.departments.filter((d) => d.id !== deptId);
      } else {
        cur.departments = cur.departments.map((d) => (d.id === deptId ? { ...d, name: clean } : d));
      }
      cur.members = cur.members.map((m) => ({
        ...m,
        section: m.section === oldName ? clean : m.section,
        unassignedSection: m.section === oldName ? false : m.unassignedSection,
        managedSections: m.managedSections?.map((s) => (s === oldName ? clean : s)),
      }));
      return cur;
    }, true);
    setLatestChangeLog([`已将部门「${oldName}」重命名为「${clean}」`]);
  };

  const handleDeleteDepartment = (dept: OrgDepartmentSpec) => {
    if (!draft || draft.departments.length <= 1) return;
    const fallbackDept = draft.departments.find((d) => d.id !== dept.id);
    if (!fallbackDept) return;
    const movedCount = draft.members.filter((m) => m.section === dept.name).length;
    commitDraftUpdate((cur) => {
      cur.departments = cur.departments.filter((d) => d.id !== dept.id);
      cur.members = cur.members.map((m) => ({
        ...m,
        section: m.section === dept.name ? fallbackDept.name : m.section,
        managedSections: m.managedSections?.filter((s) => s !== dept.name),
      }));
      return cur;
    }, true);
    setLatestChangeLog([
      movedCount > 0
        ? `已删除部门「${dept.name}」，原 ${movedCount} 位成员平滑转入「${fallbackDept.name}」`
        : `已删除空部门「${dept.name}」`,
    ]);
  };

  const selectedMember = useMemo(
    () => draft?.members.find((m) => m.id === selectedMemberId) ?? draft?.members[0] ?? null,
    [draft, selectedMemberId],
  );

  const updateSelectedMember = (updater: (m: OrgMemberDraft) => OrgMemberDraft) => {
    if (!selectedMember) return;
    const targetId = selectedMember.id;
    commitDraftUpdate((cur) => {
      const prevMember = cur.members.find((x) => x.id === targetId);
      const oldName = prevMember?.name;
      cur.members = cur.members.map((m) => {
        if (m.id !== targetId) {
          // 若当前成员被设为全局总主控，保持草案内部唯一主控
          return m;
        }
        return updater(m);
      });
      const updated = cur.members.find((x) => x.id === targetId);
      if (updated?.isMaster) {
        cur.members = cur.members.map((m) => (m.id === targetId ? m : { ...m, isMaster: false }));
      }
      if (updated && oldName && oldName !== updated.name) {
        cur.members = cur.members.map((m) => ({
          ...m,
          boundary: {
            ...m.boundary,
            handoffTo: m.boundary.handoffTo.map((n) => (n === oldName ? updated.name : n)),
          },
        }));
        cur.groups = cur.groups.map((g) => ({
          ...g,
          memberNames: g.memberNames.map((n) => (n === oldName ? updated.name : n)),
        }));
        cur.routines = cur.routines.map((r) => (r.botName === oldName ? { ...r, botName: updated.name } : r));
        cur.pipelines = cur.pipelines.map((p) => ({
          ...p,
          steps: p.steps.map((st) => (st.botName === oldName ? { ...st, botName: updated.name } : st)),
        }));
      }
      if (updated && updated.section.trim() && updated.section.trim() !== UNASSIGNED_SECTION_PLACEHOLDER) {
        updated.unassignedSection = false;
      }
      // 若修改到了新部门名，自动补齐部门容器
      if (updated && updated.section.trim() && !cur.departments.some((d) => d.name === updated.section.trim())) {
        cur.departments.push({
          id: `dept-custom-${Date.now().toString(36)}`,
          name: updated.section.trim(),
          mission: `负责「${updated.section.trim()}」专项职责履约`,
          boundaryNote: "遵循岗位权限与跨部门交接边界",
          color: "#0891b2",
        });
      }
      return cur;
    });
  };

  // 从另外两套梯度方案中提取当前方案尚未包含的特色岗位，供一键“混搭吸纳”
  const mixableCandidates = useMemo(() => {
    if (!archResult || !draft) return [];
    const curNames = new Set(draft.members.map((m) => m.name));
    const pool: OrgMemberDraft[] = [];
    for (const v of archResult.variants) {
      if (v.tier === activeTier) continue;
      for (const m of v.members) {
        if (!curNames.has(m.name) && !pool.some((p) => p.name === m.name)) {
          pool.push(m);
        }
      }
    }
    return pool;
  }, [archResult, draft, activeTier]);

  const handleAbsorbCandidate = (cand: OrgMemberDraft) => {
    commitDraftUpdate((cur) => {
      const cloned: OrgMemberDraft = {
        ...structuredClone(cand),
        id: `mem-mix-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        enabled: true,
        isMaster: false,
      };
      if (!cur.departments.some((d) => d.name === cloned.section)) {
        cur.departments.push({
          id: `dept-mix-${Date.now().toString(36)}`,
          name: cloned.section,
          mission: `承担「${cloned.section}」跨方案混搭专项职责`,
          boundaryNote: "遵循最小权限与独立交接门禁",
          color: "#6366f1",
        });
      }
      cur.members.push(cloned);
      if (cur.groups[0]) {
        cur.groups[0].memberNames = Array.from(new Set([...cur.groups[0].memberNames, cloned.name]));
      }
      setSelectedMemberId(cloned.id);
      return cur;
    }, true);
    setLatestChangeLog([`已跨方案混搭吸纳岗位「${cand.name}」（隶属 ${cand.section}）`]);
    playSound("tick", soundEnabled);
  };

  const handleAddCustomMember = (deptName: string) => {
    const newId = `mem-manual-${Date.now().toString(36)}`;
    commitDraftUpdate((cur) => {
      const idx = cur.members.length + 1;
      const name = `专项成员 ${idx}`;
      cur.members.push({
        id: newId,
        enabled: true,
        name,
        role: "专项执行与把关专员",
        persona: "严谨专注、边界清晰、结论可执行",
        section: deptName,
        reasoning: "auto",
        basePrompt: `在「${deptName}」围绕当前场景履行专项职责，严格遵守红线禁区与人工拍板节点。`,
        mergeStrategy: "create_new",
        boundary: {
          responsibilities: [`负责「${deptName}」专项任务执行与质量自检`],
          forbidden: ["严禁越出授权范围执行不可逆写操作或外发敏感数据"],
          humanGates: ["涉及关键决策或对外变更时请用户确认"],
          handoffTo: cur.members[0] ? [cur.members[0].name] : [],
          consentMode: "ask",
          readOnlyBoundary: false,
          computer: "off",
          allowBrowser: false,
          agentCwd: preferredCwd.trim() || undefined,
          disabledSkills: [],
          disabledPlugins: [],
          disabledMcpServers: [],
        },
      });
      if (cur.groups[0]) {
        cur.groups[0].memberNames = Array.from(new Set([...cur.groups[0].memberNames, name]));
      }
      return cur;
    }, true);
    setSelectedMemberId(newId);
  };

  const handleAddDepartment = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = addingDeptName.trim();
    if (!clean || !draft) return;
    commitDraftUpdate((cur) => {
      if (!cur.departments.some((d) => d.name === clean)) {
        cur.departments.push({
          id: `dept-${Date.now().toString(36)}`,
          name: clean,
          mission: `承担「${clean}」专业职能与协同把关`,
          boundaryNote: "默认最小权限隔离，跨部门事项按契约交接",
          color: "#059669",
        });
      }
      return cur;
    }, true);
    setAddingDeptName("");
    setShowAddDept(false);
    handleAddCustomMember(clean);
  };

  const handleAiRefine = async (overrideInstruction?: string) => {
    const instruction = String(overrideInstruction ?? refineInput).trim();
    if (!instruction || !draft || refining) return;
    const api = getBridge();
    if (!api?.orgArchitect?.refine) {
      pushToast({ tone: "error", title: "无法调用 AI 优化", detail: "桌面主进程未就绪" });
      return;
    }
    const reqSeq = ++requestSeqRef.current;
    setRefining(true);
    setStreamProgress(null);
    setAiError(null);
    try {
      const prevSnapshot = structuredClone(draft);
      const res = await api.orgArchitect.refine({
        scenario: scenario || archResult?.scenario || "",
        instruction,
        currentVariant: draft,
        strictIsolation,
        providerId: selectedProviderId || undefined,
      });
      if (!mountedRef.current || reqSeq !== requestSeqRef.current) return;

      setHistoryStack((prev) => [...prev.slice(-8), prevSnapshot]);
      const nextDraft = attachExistingBotMatches(res.variant, existingSummaries, {
        preserveUserChoices: true,
      });
      setDraft(nextDraft);
      setLatestChangeLog(res.changeLog || []);
      if (!overrideInstruction) setRefineInput("");
      if (!nextDraft.members.some((m) => m.id === selectedMemberId)) {
        setSelectedMemberId(nextDraft.members.find((m) => m.enabled)?.id ?? nextDraft.members[0]?.id ?? null);
      }
      playSound("tick", soundEnabled);
    } catch (err) {
      if (!mountedRef.current || reqSeq !== requestSeqRef.current) return;
      const msg = formatError(err);
      setAiError(msg);
      pushToast({ tone: "error", title: "AI 优化调整失败", detail: msg });
    } finally {
      if (mountedRef.current && reqSeq === requestSeqRef.current) {
        setRefining(false);
        setStreamProgress(null);
      }
    }
  };

  const handleUndoHistory = () => {
    if (historyStack.length === 0) return;
    const prev = historyStack[historyStack.length - 1]!;
    setHistoryStack((s) => s.slice(0, -1));
    setDraft(prev);
    setLatestChangeLog(["已撤销上一轮修改，恢复至先前版本"]);
    playSound("tick", soundEnabled);
  };

  const handleSaveAsPlaybook = () => {
    if (!draft) return;
    const activeCount = draft.members.filter((m) => m.enabled).length;
    if (activeCount === 0) {
      pushToast({ tone: "warn", title: "请至少保留 1 位启用成员后再保存剧本" });
      return;
    }
    const pkg = variantToCustomPlaybook(draft, scenario || archResult?.scenario || draft.title);
    saveCustomPlaybook(pkg);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("harness:playbooks-changed"));
    }
    playSound("chime", soundEnabled);
    pushToast({
      tone: "success",
      title: `已保存至组织剧本画廊：「${pkg.name}」`,
      detail: `含 ${pkg.members.length} 位成员护栏提示词与编排，可随时复用或导出 .harness-team.json`,
      action: {
        label: "前往剧本画廊",
        onClick: () => {
          closeOrgArchitect();
          setSpace("capabilities", "playbooks");
        },
      },
    });
  };

  const handleRestoreSnapshot = async (snap: { id: string; label: string }) => {
    const api = getBridge();
    if (!api?.orgArchitect?.restoreSnapshot || restoringSnapshotId) return;
    setRestoringSnapshotId(snap.id);
    try {
      const res = await api.orgArchitect.restoreSnapshot(snap.id);
      await Promise.all([refreshBots(), refreshGroups(), refreshSnapshots()]);
      playSound("chime", soundEnabled);
      pushToast({
        tone: "success",
        title: `已无损回滚至快照「${res.label}」`,
        detail: `已恢复 ${res.restoredBots} 位成员、${res.restoredDepartments} 个部门与 ${res.restoredGroups} 个群聊`,
      });
      setShowSnapshotsPanel(false);
      // 若当前正打开草案视图，自动同步刷新为回滚后的最新现网组织
      if (draft) {
        const exported = await api.orgArchitect.exportCurrent?.().catch(() => null);
        if (exported?.variant && exported.botCount > 0) {
          const latestBots = useAppStore
            .getState()
            .bots.filter((b) => !b.hidden)
            .map((b) => ({
              id: b.id,
              name: b.name,
              role: b.role,
              persona: b.persona,
              section: b.section,
              isMaster: b.isMaster,
            }));
          const syncedVar = attachExistingBotMatches(exported.variant, latestBots, {
            preserveUserChoices: true,
          });
          setDraft(structuredClone(syncedVar));
          setSelectedMemberId(syncedVar.members[0]?.id ?? null);
          setLatestChangeLog([`已回滚至快照「${res.label}」并同步刷新画布`]);
        }
      }
    } catch (err) {
      pushToast({ tone: "error", title: "回滚组织快照失败", detail: formatError(err) });
    } finally {
      setRestoringSnapshotId(null);
    }
  };

  // 部署前精确 Diff 影响评估（新建 / 改动现役 Bot 字段明细 / 原样复用）
  const deployDiffPlan = useMemo(() => {
    if (!draft) return null;
    const enabledMembers = draft.members.filter((m) => m.enabled);
    const botById = new Map(bots.map((b) => [b.id, b]));

    const toCreate: Array<{ name: string; role: string; section: string; readOnly: boolean }> = [];
    const toAlign: Array<{ name: string; existingName: string; changes: string[] }> = [];
    const toKeep: string[] = [];

    for (const m of enabledMembers) {
      const matched = m.matchedExistingBotId ? botById.get(m.matchedExistingBotId) : undefined;
      if (!matched || m.mergeStrategy === "create_new") {
        toCreate.push({
          name: m.name,
          role: m.role,
          section: m.section,
          readOnly: Boolean(m.boundary.readOnlyBoundary),
        });
        continue;
      }
      if (m.mergeStrategy === "reuse_keep") {
        toKeep.push(matched.name);
        continue;
      }
      const changes: string[] = [];
      const effectiveNextSec =
        (m.unassignedSection && m.section === UNASSIGNED_SECTION_PLACEHOLDER) ||
        m.section === UNASSIGNED_SECTION_PLACEHOLDER ||
        m.section === "未分组协作池"
          ? ""
          : m.section.trim();
      const prevSec = (matched.section || "").trim();
      if (effectiveNextSec !== prevSec) {
        changes.push(`部门: ${prevSec || "未分组"} → ${effectiveNextSec || "未分组"}`);
      }
      if (m.role.trim() !== (matched.role || "").trim()) {
        changes.push(`角色: ${m.role.trim()}`);
      }
      if (Boolean(m.boundary.readOnlyBoundary) !== Boolean(matched.readOnlyBoundary)) {
        changes.push(m.boundary.readOnlyBoundary ? "开启物理只读隔离" : "开放工程读写");
      }
      if (Boolean(m.isMaster) && !matched.isMaster) {
        changes.push("升任总主控");
      }
      if (Boolean(m.chiefOfStaff) !== Boolean(matched.chiefOfStaff)) {
        changes.push(m.chiefOfStaff ? "设为部门主管" : "取消主管");
      }
      if ((m.boundary.agentCwd || "") !== (matched.agentCwd || "")) {
        changes.push(m.boundary.agentCwd ? "更新工作目录" : "清除专属目录");
      }
      const nextPrompt = compileMemberSystemPrompt(m).trim();
      if (nextPrompt !== (matched.systemPrompt || "").trim()) {
        changes.push("更新护栏提示词");
      }
      changes.push(`审批: ${CONSENT_META[m.boundary.consentMode].label}`);
      toAlign.push({
        name: m.name,
        existingName: matched.name,
        changes,
      });
    }

    return { toCreate, toAlign, toKeep };
  }, [draft, bots]);

  const executeDeploy = async () => {
    const api = getBridge();
    if (!api || !draft || deploying) return;
    const activeMembers = draft.members.filter((m) => m.enabled);
    if (activeMembers.length === 0) {
      pushToast({ tone: "warn", title: "请至少勾选 1 位要部署的部门成员" });
      return;
    }

    setDeploying(true);
    setShowDeployConfirm(false);
    try {
      const currentBots = useAppStore.getState().bots;

      // 0. 若工作台已有现役智能体，落盘前自动拍摄一份完整可逆组织快照（支持随时一键无损回滚）
      let createdSnapshotLabel = "";
      if (currentBots.length > 0 && api.orgArchitect?.createSnapshot) {
        const snapRes = await api.orgArchitect
          .createSnapshot(`重组前自动快照 · ${draft.title}`)
          .catch(() => null);
        if (snapRes?.ok) {
          createdSnapshotLabel = snapRes.label;
        }
      }

      // 仅记录本次草案已启用并实际落盘/复用的岗位，绝不将未勾选成员的同名存量 Bot 静默卷入群聊或流水线
      const deployedIdByName = new Map<string, string>();
      // 记录草案岗位名 → 实际落盘后的真实 Bot 名称（解决 create_new 自动避重名变成 "XXX 2" 后 handoffTo 断链问题）
      const actualNameByDraftName = new Map<string, string>();
      const pass2Updates: Array<{
        draftMember: OrgMemberDraft;
        botId: string;
        isNew: boolean;
      }> = [];

      let createdBots = 0;
      let alignedBots = 0;
      let reusedKeptBots = 0;
      let syncedGroups = 0;
      let createdRoutines = 0;
      let createdPipelines = 0;
      let installedPlugins = 0;

      const syncBrowserCapability = async (botId: string, allowBrowser: boolean) => {
        try {
          if (allowBrowser) {
            await api.consent?.grant?.(botId, "browser:open", { note: "org-architect:browser" });
          } else {
            await api.consent?.revoke?.(botId, "browser:open");
          }
        } catch {
          /* ignore */
        }
      };

      const computeEffectiveDisabledMcps = (m: OrgMemberDraft): string[] => {
        const set = new Set(m.boundary.disabledMcpServers);
        if (m.boundary.computer === "off" || m.boundary.readOnlyBoundary) {
          set.add("computer");
        } else {
          set.delete("computer");
        }
        return Array.from(set);
      };

      // 第一阶段（Pass 1）：完成全部启用成员的 ID 锁定与新建避重名分配，拿到每个岗位的真实最终名称
      for (const m of activeMembers) {
        const matchedBot =
          m.matchedExistingBotId ? currentBots.find((b) => b.id === m.matchedExistingBotId) : undefined;

        if (matchedBot && m.mergeStrategy === "reuse_keep") {
          deployedIdByName.set(m.name, matchedBot.id);
          actualNameByDraftName.set(m.name, matchedBot.name);
          reusedKeptBots++;
          continue;
        }

        if (matchedBot && m.mergeStrategy === "reuse_align") {
          const canRename =
            m.name.trim() &&
            m.name.trim() !== matchedBot.name &&
            !currentBots.some((b) => b.id !== matchedBot.id && b.name === m.name.trim());
          const finalName = canRename ? m.name.trim() : matchedBot.name;
          deployedIdByName.set(m.name, matchedBot.id);
          actualNameByDraftName.set(m.name, finalName);
          pass2Updates.push({ draftMember: m, botId: matchedBot.id, isNew: false });
          alignedBots++;
          continue;
        }

        // create_new（若与现有同名，主进程 bots:create 会自动加序号避重名，绝不覆盖原智能体）
        const created = await api.bots.create(`${m.name}，${m.role}，${m.persona}`, {
          name: m.name,
          role: m.role,
          persona: m.persona,
          permissionMode: m.boundary.consentMode,
        });
        if (created?.id) {
          const realName = String(created.name || m.name).trim() || m.name;
          deployedIdByName.set(m.name, created.id);
          actualNameByDraftName.set(m.name, realName);
          pass2Updates.push({ draftMember: m, botId: created.id, isNew: true });
          createdBots++;
        }
      }

      // 第二阶段（Pass 2）：用真实最终名称编译交接契约 System Prompt，并写入解耦后的只读/GUI/模型与权限
      const providerOptions = envCtx.providers ?? [];
      for (const item of pass2Updates) {
        const m = item.draftMember;
        const targetBotId = item.botId;
        const realSelfName = actualNameByDraftName.get(m.name) || m.name;
        const rewrittenHandoffs = m.boundary.handoffTo.map((peer) => actualNameByDraftName.get(peer) || peer);
        const isSyntheticUnassigned =
          (m.unassignedSection && m.section === UNASSIGNED_SECTION_PLACEHOLDER) ||
          m.section === UNASSIGNED_SECTION_PLACEHOLDER ||
          m.section === "未分组协作池";
        const effectiveSection = isSyntheticUnassigned ? null : m.section.trim() || null;

        const compiledPrompt = compileMemberSystemPrompt({
          ...m,
          name: realSelfName,
          section: effectiveSection || "",
          boundary: {
            ...m.boundary,
            handoffTo: rewrittenHandoffs,
          },
        });

        const resolvedHint = resolveProviderAndModelFromHint(
          {
            providerId: m.providerId,
            modelHint: m.modelHint,
            agentCli: m.boundary.agentCli,
          },
          providerOptions,
        );
        const effectiveReadOnly = Boolean(m.boundary.readOnlyBoundary);
        const effectiveComputer: OrgComputerMode = effectiveReadOnly ? "off" : m.boundary.computer;
        const effectiveDisabledMcps = computeEffectiveDisabledMcps(m);

        await api.bots.update(targetBotId, {
          ...(realSelfName ? { name: realSelfName } : {}),
          role: m.role,
          persona: m.persona,
          systemPrompt: compiledPrompt,
          section: effectiveSection,
          ...(m.isMaster ? { isMaster: true } : {}),
          chiefOfStaff: Boolean(m.chiefOfStaff && effectiveSection),
          managedSections: m.managedSections?.length
            ? m.managedSections.filter((s) => s !== UNASSIGNED_SECTION_PLACEHOLDER && s !== "未分组协作池")
            : null,
          ...(item.isNew && resolvedHint.providerId ? { providerId: resolvedHint.providerId } : {}),
          ...(item.isNew && resolvedHint.model ? { model: resolvedHint.model } : {}),
          readOnlyBoundary: effectiveReadOnly,
          roleKind: m.roleKind ?? null,
          activationTags: m.activationTags?.length ? m.activationTags : null,
          computer: effectiveComputer,
          reasoning: m.reasoning,
          agentCli: resolvedHint.agentCli ?? (item.isNew ? undefined : null),
          agentCwd: m.boundary.agentCwd ?? (item.isNew ? undefined : null),
          applySmartPermissions: true,
          permissionMode: m.boundary.consentMode,
          disabledSkills: m.boundary.disabledSkills,
          disabledPlugins: m.boundary.disabledPlugins,
          disabledMcpServers: effectiveDisabledMcps,
        });
        await api.consent?.setMode?.(targetBotId, m.boundary.consentMode).catch(() => {});
        await syncBrowserCapability(targetBotId, m.boundary.allowBrowser);
      }

      // 3. 持久化一等公民部门元数据（使命 mission、边界准则 boundaryNote、配色 color、默认目录）
      const realDepts = draft.departments.filter(
        (d) =>
          d.name.trim() &&
          d.name.trim() !== UNASSIGNED_SECTION_PLACEHOLDER &&
          d.name.trim() !== "未分组协作池",
      );
      if (realDepts.length > 0 && api.orgArchitect?.syncDepartments) {
        await api.orgArchitect
          .syncDepartments(
            realDepts.map((d) => ({
              name: d.name.trim(),
              mission: d.mission,
              boundaryNote: d.boundaryNote,
              color: d.color,
              defaultCwd: preferredCwd.trim() || undefined,
            })),
          )
          .catch(() => {});
      }

      // 同步本地团队地图空部门壳列表
      try {
        const rawSaved = localStorage.getItem("harness_empty_depts");
        const parsed = rawSaved ? JSON.parse(rawSaved) : [];
        const mergedDepts = Array.from(
          new Set([
            ...(Array.isArray(parsed) ? parsed : []),
            ...realDepts.map((d) => d.name.trim()),
          ]),
        );
        localStorage.setItem("harness_empty_depts", JSON.stringify(mergedDepts));
      } catch {
        /* ignore */
      }

      // 4. 部署协同群聊（严格限制单群上限 16 人，防止 17+ 智能体团队建群报错中断）
      let firstDeployedGroupId: string | null = null;
      const currentGroups = useAppStore.getState().groups;
      for (const g of draft.groups.filter((x) => x.enabled)) {
        const memberIds = Array.from(
          new Set(g.memberNames.map((n) => deployedIdByName.get(n)).filter((id): id is string => !!id)),
        ).slice(0, 16);
        if (memberIds.length < 2) continue;
        const safeMaxTurns = Math.max(2, Math.min(30, g.maxTurns || 6));
        const existingGroup = currentGroups.find((x) => x.name === g.name);
        if (!existingGroup) {
          const createdGrp = await api.groups.create(g.name, memberIds, {
            settings: { goal: g.goal, relay: true, maxTurns: safeMaxTurns },
          });
          if (createdGrp?.id && !firstDeployedGroupId) firstDeployedGroupId = createdGrp.id;
          syncedGroups++;
        } else {
          const merged = Array.from(new Set([...existingGroup.members, ...memberIds])).slice(0, 16);
          await api.groups.update(existingGroup.id, {
            members: merged,
            settings: {
              ...existingGroup.settings,
              goal: g.goal || existingGroup.settings?.goal,
              relay: true,
              maxTurns: safeMaxTurns,
            },
          });
          if (!firstDeployedGroupId) firstDeployedGroupId = existingGroup.id;
          syncedGroups++;
        }
      }

      // 5. 部署可选定时例行（幂等防重）
      if (api.tasks?.create) {
        const existingTasks = ((await api.tasks.list?.().catch(() => [])) ?? []) as Array<{
          id?: string;
          name?: string;
          botId?: string;
        }>;
        for (const r of draft.routines.filter((x) => x.enabled)) {
          const botId = deployedIdByName.get(r.botName);
          if (!botId) continue;
          const matchedTask = existingTasks.find(
            (t) => (r.existingRoutineId && t.id === r.existingRoutineId) || (t.name === r.name && t.botId === botId),
          );
          if (matchedTask?.id) {
            await api.tasks.setEnabled?.(matchedTask.id, Boolean(r.activateImmediately)).catch(() => {});
            continue;
          }
          try {
            const createdTask = await api.tasks.create({
              botId,
              name: r.name,
              cron: r.cron,
              prompt: r.prompt,
              kind: "cron",
            });
            if (createdTask?.id && !r.activateImmediately) {
              await api.tasks.setEnabled?.(createdTask.id, false);
            }
            createdRoutines++;
          } catch {
            /* 单条失败不阻塞全局落盘 */
          }
        }
      }

      // 6. 部署事件驱动流水线（按 existingPipelineId 或同名流水线原地幂等更新，杜绝重复堆积）
      if (api.pipelines?.upsert) {
        const existingPipes = ((await api.pipelines.list?.().catch(() => [])) ?? []) as Array<{
          id?: string;
          name?: string;
        }>;
        for (const p of draft.pipelines.filter((x) => x.enabled)) {
          const resolvedSteps = p.steps
            .map((st, idx) => {
              const botId = deployedIdByName.get(st.botName) ?? Array.from(deployedIdByName.values())[0] ?? "";
              if (!botId) return null;
              return {
                id: st.id || `st_${idx + 1}`,
                title: st.title,
                botId,
                promptTemplate: st.promptTemplate,
              };
            })
            .filter((x): x is NonNullable<typeof x> => !!x);
          if (resolvedSteps.length === 0) continue;
          const matchedPipeId =
            p.existingPipelineId ||
            existingPipes.find((ep) => ep.name?.trim().toLowerCase() === p.name.trim().toLowerCase())?.id;
          try {
            await api.pipelines.upsert({
              ...(matchedPipeId ? { id: matchedPipeId } : {}),
              name: p.name,
              description: p.description,
              enabled: Boolean(p.activateImmediately),
              trigger: p.trigger,
              steps: resolvedSteps,
              createIssueOnFinish: p.createIssueOnFinish,
            });
            createdPipelines++;
          } catch {
            /* 单条流水线异常不阻塞 */
          }
        }
      }

      // 7. 安装勾选的推荐插件
      if (draft.recommendedPlugins.length > 0 && api.plugins?.install) {
        for (const pid of draft.recommendedPlugins) {
          try {
            const pr = await api.plugins.install(pid);
            if (pr?.ok) installedPlugins++;
          } catch {
            /* ignore */
          }
        }
      }

      // 8. 若 AI 已为本场景生成首份可执行交付契约草案，自动冻结契约并支持一键进入总控开工
      let kickoffSessionId: string | null = null;
      let kickoffBotId: string | null = null;
      if (draft.initialContract && api.extreme?.missionInitFromDraft) {
        const leadDraft =
          draft.members.find((m) => m.enabled && (m.isMaster || m.roleKind === "coordinator")) ??
          draft.members.find((m) => m.enabled);
        const leadId = leadDraft ? deployedIdByName.get(leadDraft.name) : undefined;
        if (leadId) {
          const sid = `s-kickoff-${Date.now().toString(36)}`;
          const initRes = await api.extreme
            .missionInitFromDraft({
              sessionId: sid,
              botId: leadId,
              workspaceDir: preferredCwd.trim() || undefined,
              autoStartAutopilot: false,
              draft: draft.initialContract,
            })
            .catch(() => null);
          if (initRes?.ok) {
            kickoffSessionId = sid;
            kickoffBotId = leadId;
          }
        }
      }

      await refreshSnapshots();
      playSound("chime", soundEnabled);

      const parts = [
        createdBots > 0 ? `新建 ${createdBots} 位成员` : null,
        alignedBots > 0 ? `对齐更新 ${alignedBots} 位` : null,
        reusedKeptBots > 0 ? `原样保留 ${reusedKeptBots} 位` : null,
        realDepts.length > 0 ? `持久化 ${realDepts.length} 个部门` : null,
        syncedGroups > 0 ? `${syncedGroups} 个作战群` : null,
        createdRoutines > 0 ? `${createdRoutines} 条例行` : null,
        createdPipelines > 0 ? `${createdPipelines} 条流水线` : null,
        installedPlugins > 0 ? `配齐 ${installedPlugins} 款插件` : null,
        kickoffSessionId ? `已冻结首份交付契约（${draft.initialContract?.deliverables.length ?? 0} 项）` : null,
        createdSnapshotLabel ? "已存可回滚快照" : null,
      ].filter(Boolean);

      closeOrgArchitect();
      pushToast({
        tone: "success",
        title: `已按边界组建「${draft.title}」`,
        detail: parts.join(" · ") || "部门与权限护栏已生效",
        action: kickoffBotId && kickoffSessionId
          ? {
              label: draft.executionHorizon === "long_running" ? "进入总控 · 开启长程开工" : "进入总控立即开工",
              onClick: () => {
                setSpace("chat");
                void useAppStore.getState().selectBot(kickoffBotId!);
              },
            }
          : firstDeployedGroupId
            ? {
                label: "进入作战群开干",
                onClick: () => {
                  setSpace("chat");
                  void selectGroup(firstDeployedGroupId!);
                },
              }
            : {
                label: "查看团队地图",
                onClick: () => {
                  setHoloViewMode("org");
                  setSpace("mission");
                },
              },
      });
    } catch (err) {
      pushToast({ tone: "error", title: "部署部门与搭配失败", detail: formatError(err) });
    } finally {
      // 无论全部成功还是中途某步失败，均刷新前端 bots/groups 状态，保证半成品可见且重跑幂等
      await Promise.all([refreshBots(), refreshGroups()]).catch(() => {});
      setDeploying(false);
    }
  };

  const handleDeploy = async () => {
    if (!draft || deploying) return;
    const activeMembers = draft.members.filter((m) => m.enabled);
    if (activeMembers.length === 0) {
      pushToast({ tone: "warn", title: "请至少勾选 1 位要部署的部门成员" });
      return;
    }
    // 若本次落盘会修改现役智能体配置（reuse_align > 0），先弹出变更影响 Diff 确认清单
    if ((deployDiffPlan?.toAlign.length ?? 0) > 0 && !showDeployConfirm) {
      setShowDeployConfirm(true);
      return;
    }
    await executeDeploy();
  };

  // 部署前实时统计摘要
  const deployStats = useMemo(() => {
    if (!draft) return null;
    const enabledMembers = draft.members.filter((m) => m.enabled);
    const deptNames = new Set(enabledMembers.map((m) => m.section));
    const newCount = enabledMembers.filter(
      (m) => !m.matchedExistingBotId || m.mergeStrategy === "create_new",
    ).length;
    const reuseCount = enabledMembers.length - newCount;
    const groupCount = draft.groups.filter((g) => g.enabled && g.memberNames.length >= 2).length;
    const routineCount = draft.routines.filter((r) => r.enabled).length;
    const pipelineCount = draft.pipelines.filter((p) => p.enabled).length;
    return {
      deptCount: Math.max(deptNames.size, draft.departments.length),
      memberCount: enabledMembers.length,
      newCount,
      reuseCount,
      groupCount,
      routineCount,
      pipelineCount,
    };
  }, [draft]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="AI 场景组织架构师"
      data-occludes-webview="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-md sm:p-5"
      onClick={() => {
        if (!deploying) handleSafeClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="craft-float flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] shadow-2xl"
      >
        {/* 顶栏 */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Building2 className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-sm font-semibold text-[var(--fg-primary)]">
                  AI 场景组织架构师 · 智能部门与边界搭配台
                </h2>
                {archResult && (
                  <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-medium text-violet-500 dark:text-violet-300">
                    {archResult.providerName === "现网工作台快照" ? "现网诊断" : "AI 实时生成"} ·{" "}
                    {archResult.modelLabel || archResult.providerName} · {archResult.domainLabel}
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-[var(--fg-muted)]">
                描述任务或业务场景 → AI 生成多梯度部门与工具搭配 → 边界体检 & 可视化架构图确认 → AI 增量调优后一键落盘
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {snapshots.length > 0 && (
              <button
                type="button"
                onClick={() => setShowSnapshotsPanel((v) => !v)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  showSnapshotsPanel
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                }`}
              >
                <RotateCcw className="h-3 w-3" />
                <span>快照回滚 ({snapshots.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleSafeClose}
              aria-label="关闭组织架构师"
              className="cursor-pointer rounded-xl p-1.5 text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 可折叠历史组织快照一键回滚抽屉 */}
        {showSnapshotsPanel && snapshots.length > 0 && (
          <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 px-5 py-3 text-xs">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold text-[var(--fg-primary)]">
                现网组织备份快照（每次重组落盘前自动保存，点击可一键无损还原成员、权限、部门与群聊）
              </span>
              <button
                type="button"
                onClick={() => setShowSnapshotsPanel(false)}
                className="cursor-pointer text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
              >
                收起
              </button>
            </div>
            <div className="grid max-h-40 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              {snapshots.slice(0, 6).map((snap) => (
                <div
                  key={snap.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-medium text-[var(--fg-primary)]">{snap.label}</div>
                    <div className="mt-0.5 text-[10px] text-[var(--fg-muted)]">
                      {new Date(snap.createdAt).toLocaleString("zh-CN", {
                        month: "2-digit",
                        day: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}{" "}
                      · {snap.botCount} 成员 · {snap.departmentCount} 部门
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(restoringSnapshotId)}
                    onClick={() => void handleRestoreSnapshot(snap)}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2 py-1 text-[10.5px] font-semibold text-[var(--accent)] hover:opacity-90 disabled:opacity-40"
                  >
                    {restoringSnapshotId === snap.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RotateCcw className="h-3 w-3" />
                    )}
                    <span>回滚</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 主体滚动区 */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* 第一层：场景描述与生成控制面板 */}
          <div className="specular-card space-y-3 rounded-2xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--fg-primary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>1. 描述你的任务或业务场景</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {SCENARIO_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setScenario(p.prompt);
                      void runGenerate(p.prompt);
                    }}
                    className="cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[10.5px] text-[var(--fg-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <textarea
              rows={2}
              value={scenario}
              onChange={(e) => setScenario(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void runGenerate();
                }
              }}
              placeholder="例如：我们要做一个跨平台研发与上线任务，需要架构师拆单、执行手改代码跑测试、独立红队安全审阅官把关，且未经我确认不能推送外部或删改原件…（⌘Enter 立即生成）"
              className="w-full resize-none rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-[11px]">
                {/* 可选工作目录绑定 */}
                <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1">
                  <FolderOpen className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                  <input
                    value={preferredCwd}
                    onChange={(e) => setPreferredCwd(e.target.value)}
                    placeholder="可选：绑定本地仓库/工作目录"
                    className="w-44 bg-transparent font-mono text-[11px] text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)]"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const picked = await getBridge()?.coding?.pickDir?.();
                      if (picked) setPreferredCwd(picked);
                    }}
                    className="cursor-pointer rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                  >
                    浏览
                  </button>
                </div>

                {/* 高敏严格边界预设开关 */}
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[var(--fg-secondary)] select-none">
                  <input
                    type="checkbox"
                    checked={strictIsolation}
                    onChange={(e) => setStrictIsolation(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <Lock className="h-3 w-3 text-amber-500" />
                  <span>高敏严格隔离（默认每次询问 + 最小权限）</span>
                </label>

                {/* 用于生成的 AI 模型 / CLI 选择器（纯 AI 驱动，无本地硬编码造数） */}
                <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1">
                  <Cpu className="h-3.5 w-3.5 text-[var(--accent)]" />
                  {(envCtx.providers?.length ?? 0) > 0 ? (
                    <select
                      value={selectedProviderId}
                      onChange={(e) => setSelectedProviderId(e.target.value)}
                      className="max-w-44 bg-transparent text-[11px] font-medium text-[var(--fg-primary)] outline-none"
                    >
                      {(envCtx.providers ?? []).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                          {p.model ? ` · ${p.model}` : p.cliName ? ` (${p.cliName})` : ""}
                          {p.isDefault ? " [默认]" : ""}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        closeOrgArchitect();
                        setSpace("settings", "models");
                      }}
                      className="cursor-pointer text-[11px] font-medium text-amber-600 hover:underline dark:text-amber-300"
                    >
                      未配置 AI 模型，点击前往设置
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {bots.length > 0 && !generating && (
                  <button
                    type="button"
                    disabled={loadingCurrent}
                    onClick={() => void handleLoadCurrentWorkspace()}
                    title="导出当前工作台已有部门、智能体与权限，进行边界健康体检并由 AI 增量重组"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--fg-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
                  >
                    {loadingCurrent ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                    <span>载入现有组织重组</span>
                  </button>
                )}

                {generating ? (
                  <button
                    type="button"
                    onClick={() => {
                      requestSeqRef.current += 1;
                      void getBridge()?.orgArchitect?.cancel?.();
                      setGenerating(false);
                      setStreamProgress(null);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/12 px-4 py-2 text-xs font-semibold text-rose-500 hover:bg-rose-500/20"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>取消生成</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!scenario.trim() || (envCtx.providers?.length ?? 0) === 0}
                    onClick={() => void runGenerate()}
                    className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{archResult ? "AI 重新生成最优活编制" : "AI 生成最优活编制与契约"}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* AI 错误提示与一键重试/配置模型引导 */}
          {aiError && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs">
              <div className="flex min-w-0 items-center gap-2 text-rose-700 dark:text-rose-200">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" />
                <span className="leading-relaxed">{aiError}</span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    closeOrgArchitect();
                    setSpace("settings", "models");
                  }}
                  className="cursor-pointer rounded-lg border border-rose-500/35 bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
                >
                  配置 AI 模型
                </button>
                {scenario.trim() && (envCtx.providers?.length ?? 0) > 0 && (
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => void runGenerate()}
                    className="cursor-pointer rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-40"
                  >
                    重新由 AI 生成
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 生成中实时流式进度与取消按钮 */}
          {(generating || refining) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--accent)]/35 bg-[var(--accent-soft)]/20 px-4 py-3 text-xs">
              <div className="flex items-center gap-2.5">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" />
                <div>
                  <div className="font-semibold text-[var(--fg-primary)]">
                    {streamProgress?.phase === "generating"
                      ? `AI 正在输出部门搭配方案 JSON（已生成 ${streamProgress.outputChars} 字符）…`
                      : streamProgress?.phase === "thinking"
                        ? `AI 正在深度构思部门分工与边界（已思考 ${streamProgress.thinkingChars} 字符）…`
                        : `正在连接 ${streamProgress?.providerLabel || "AI 模型"} 并流式推演…`}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                    {streamProgress?.providerLabel ? `${streamProgress.providerLabel} · ` : ""}
                    {streamProgress ? `已耗时 ${Math.max(1, Math.round(streamProgress.elapsedMs / 1000))} 秒` : "流式通道已建立，实时接收模型输出"}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  requestSeqRef.current += 1;
                  void getBridge()?.orgArchitect?.cancel?.();
                  setGenerating(false);
                  setRefining(false);
                  setStreamProgress(null);
                }}
                className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--fg-secondary)] hover:border-rose-500 hover:text-rose-500"
              >
                取消
              </button>
            </div>
          )}

          {/* 空态引导 */}
          {!draft && !generating && !aiError && (
            <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)]/45 px-6 py-10 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                <Layers className="h-5 w-5" />
              </div>
              <div className="mt-3 text-sm font-semibold text-[var(--fg-primary)]">
                输入场景或点选上方灵感示例，由 AI 实时定制 3 套梯度部门与能力搭配
              </div>
              <p className="mx-auto mt-1 max-w-xl text-xs leading-relaxed text-[var(--fg-muted)]">
                所有部门划分、岗位职责红线、本机终端权限、Coding CLI、MCP/插件隔离、协同作战群与例行/流水线均由你配置的 AI 模型按场景专属生成，不使用固定模板凑数。
              </p>
              {bots.length > 0 && (
                <button
                  type="button"
                  disabled={loadingCurrent}
                  onClick={() => void handleLoadCurrentWorkspace()}
                  className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3.5 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  {loadingCurrent ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  <span>或载入当前工作台已有 {bots.length} 位智能体做边界体检与 AI 重组</span>
                </button>
              )}
            </div>
          )}

          {/* 第二层：多套搭配方案切换 + 跨方案混搭吸纳 */}
          {archResult && draft && (
            <>
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--fg-primary)]">
                    <Layers className="h-3.5 w-3.5 text-[var(--accent)]" />
                    <span>2. 智能推荐活编制{archResult.variants.length > 1 ? "（支持跨梯度自由混搭）" : "（极速最优单方案）"}</span>
                    {draft.executionHorizon && (
                      <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                        {draft.executionHorizon === "long_running"
                          ? "🚀 长程无人值守 Autopilot"
                          : draft.executionHorizon === "recurring"
                            ? "🔄 周期常驻运营"
                            : "⚡ 高效单次快战"}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {archResult.variants.length === 1 && !generating && (
                      <button
                        type="button"
                        onClick={() => void runGenerate(undefined, { allTiers: true })}
                        className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      >
                        按需展开 3 套梯度对比
                      </button>
                    )}
                    <span className="text-[11px] text-[var(--fg-muted)]">{archResult.rationale}</span>
                  </div>
                </div>
                {draft.initialContract && (
                  <div className="rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)]/15 px-3.5 py-2.5 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--fg-primary)]">
                        📋 首份可执行交付契约草案：{draft.initialContract.title}（{draft.initialContract.deliverables.length} 项）
                      </span>
                      <span className="text-[10.5px] text-[var(--fg-muted)]">部署时自动冻结，一键进入总控开工</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {draft.initialContract.deliverables.map((d) => (
                        <span key={d.id} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--fg-secondary)]">
                          [{d.id}] {d.title}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
                  {archResult.variants.map((v) => {
                    const isSelected = activeTier === v.tier;
                    const isRec = archResult.recommendedTier === v.tier;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => handleSwitchTier(v.tier)}
                        className={`cursor-pointer rounded-2xl border p-3.5 text-left transition-all ${
                          isSelected
                            ? "border-[var(--accent)] bg-[var(--accent-soft)]/35 shadow-sm ring-1 ring-[var(--accent)]/40"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 hover:border-[var(--border-strong)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="truncate text-xs font-semibold text-[var(--fg-primary)]">{v.title}</span>
                          {isRec && (
                            <span className="shrink-0 rounded-full bg-[var(--accent)] px-2 py-0.5 text-[9.5px] font-semibold text-white">
                              推荐
                            </span>
                          )}
                        </div>
                        <div className="mt-1 font-mono text-[10.5px] text-[var(--accent)]">{v.badge}</div>
                        <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[var(--fg-muted)]">
                          {v.summary}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* 跨方案混搭吸纳池 */}
                {mixableCandidates.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 px-3 py-2 text-[11px]">
                    <span className="font-medium text-[var(--fg-secondary)]">跨方案混搭吸纳：</span>
                    {mixableCandidates.map((cand) => (
                      <button
                        key={cand.name}
                        type="button"
                        onClick={() => handleAbsorbCandidate(cand)}
                        title={`吸纳「${cand.section} · ${cand.role}」加入当前编制`}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10.5px] text-[var(--fg-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      >
                        <Plus className="h-3 w-3 text-[var(--accent)]" />
                        <span>{cand.name}</span>
                        <span className="text-[var(--fg-muted)]">({cand.section})</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 实时边界健康体检雷达条 */}
              {auditReport && (
                <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-3.5 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                          auditReport.grade === "excellent"
                            ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-600 dark:text-emerald-300"
                            : auditReport.grade === "good"
                              ? "border-sky-500/40 bg-sky-500/12 text-sky-600 dark:text-sky-300"
                              : auditReport.riskCount > 0
                                ? "border-rose-500/40 bg-rose-500/12 text-rose-600 dark:text-rose-300"
                                : "border-amber-500/40 bg-amber-500/12 text-amber-600 dark:text-amber-300"
                        }`}
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        边界健康分 {auditReport.score}/100
                      </span>
                      <span className="text-[11px] text-[var(--fg-muted)]">
                        {auditReport.riskCount > 0 && (
                          <span className="mr-2 font-semibold text-rose-500">{auditReport.riskCount} 项越权/高风险</span>
                        )}
                        {auditReport.warnCount > 0 && (
                          <span className="mr-2 font-medium text-amber-500">{auditReport.warnCount} 项边界提醒</span>
                        )}
                        <span className="text-emerald-600 dark:text-emerald-400">{auditReport.passCount} 项护栏达标</span>
                      </span>
                    </div>

                    {auditReport.items.some((i) => i.fixable) && (
                      <button
                        type="button"
                        onClick={handleHardenBoundaries}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/12 px-2.5 py-1 text-[11px] font-semibold text-amber-700 transition-colors hover:bg-amber-500/20 dark:text-amber-200"
                      >
                        <Zap className="h-3.5 w-3.5" />
                        一键收紧越权与补齐红线
                      </button>
                    )}
                  </div>

                  {auditReport.items.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {auditReport.items.map((item) => {
                        const clickable = Boolean(item.memberId);
                        const styleClass =
                          item.level === "risk"
                            ? "border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-200"
                            : item.level === "warn"
                              ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-200"
                              : "border-emerald-500/25 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300";
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={!clickable}
                            title={item.detail}
                            onClick={() => {
                              if (item.memberId) setSelectedMemberId(item.memberId);
                            }}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] transition-opacity ${styleClass} ${
                              clickable ? "cursor-pointer hover:opacity-85" : "cursor-default"
                            }`}
                          >
                            <span>
                              {item.level === "risk" ? "⛔" : item.level === "warn" ? "⚠" : "✓"}
                            </span>
                            <span>{item.title}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* 全宽展开态 SVG 架构大图 */}
              {leftTab === "graph" && graphExpanded && (
                <OrgBlueprintTopologySvg
                  variant={draft}
                  auditReport={auditReport}
                  selectedMemberId={selectedMember?.id ?? null}
                  expanded={true}
                  onToggleExpanded={() => setGraphExpanded(false)}
                  onSelectMember={(id) => setSelectedMemberId(id)}
                />
              )}

              {/* 第三层：左「部门拓扑与组合资产」+ 右「逐岗职责禁区与系统权限边界确认台」 */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                {/* 左栏（5列）：部门与组合资产清单 */}
                <div className="flex flex-col space-y-3 lg:col-span-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          setLeftTab("topology");
                          setGraphExpanded(false);
                        }}
                        className={`cursor-pointer rounded-lg px-2 py-1 font-medium transition-colors ${
                          leftTab === "topology"
                            ? "bg-[var(--accent)] text-white"
                            : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                        }`}
                      >
                        部门列表 ({draft.members.filter((m) => m.enabled).length}/{draft.members.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setLeftTab("graph")}
                        className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 font-medium transition-colors ${
                          leftTab === "graph"
                            ? "bg-[var(--accent)] text-white"
                            : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                        }`}
                      >
                        <Network className="h-3 w-3" />
                        架构图
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setLeftTab("combos");
                          setGraphExpanded(false);
                        }}
                        className={`cursor-pointer rounded-lg px-2 py-1 font-medium transition-colors ${
                          leftTab === "combos"
                            ? "bg-[var(--accent)] text-white"
                            : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                        }`}
                      >
                        群聊·例行·插件
                      </button>
                    </div>

                    {leftTab === "topology" && (
                      <button
                        type="button"
                        onClick={() => setShowAddDept((v) => !v)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      >
                        <Plus className="h-3 w-3" />
                        新建部门
                      </button>
                    )}
                  </div>

                  {showAddDept && leftTab === "topology" && (
                    <form
                      onSubmit={handleAddDepartment}
                      className="flex items-center gap-1.5 rounded-xl border border-[var(--accent)] bg-[var(--bg-surface)] p-2"
                    >
                      <input
                        autoFocus
                        value={addingDeptName}
                        onChange={(e) => setAddingDeptName(e.target.value)}
                        placeholder="输入新部门名称，如：法务合规部"
                        className="flex-1 bg-transparent px-1.5 text-xs text-[var(--fg-primary)] outline-none"
                      />
                      <button
                        type="submit"
                        className="cursor-pointer rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white"
                      >
                        添加
                      </button>
                    </form>
                  )}

                  {leftTab === "graph" ? (
                    graphExpanded ? (
                      <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)]/50 p-4 text-center text-[11px] text-[var(--fg-muted)]">
                        架构图已展开至上方全宽视图，点击任意节点可在右侧实时编辑边界；点击上方「还原分栏视图」可收起回左栏。
                      </div>
                    ) : (
                      <OrgBlueprintTopologySvg
                        variant={draft}
                        auditReport={auditReport}
                        selectedMemberId={selectedMember?.id ?? null}
                        expanded={false}
                        onToggleExpanded={() => setGraphExpanded(true)}
                        onSelectMember={(id) => setSelectedMemberId(id)}
                      />
                    )
                  ) : leftTab === "topology" ? (
                    <div className="space-y-3">
                      {draft.departments.map((dept: OrgDepartmentSpec) => {
                        const deptMembers = draft.members.filter((m) => m.section === dept.name);
                        const isRenaming = renamingDeptId === dept.id;
                        return (
                          <div
                            key={dept.id}
                            className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 p-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: dept.color }}
                                  />
                                  {isRenaming ? (
                                    <form
                                      onSubmit={(e) => {
                                        e.preventDefault();
                                        handleRenameDepartment(dept.id, dept.name, renamingDeptName);
                                      }}
                                      className="flex min-w-0 flex-1 items-center gap-1"
                                    >
                                      <input
                                        autoFocus
                                        value={renamingDeptName}
                                        onChange={(e) => setRenamingDeptName(e.target.value)}
                                        onBlur={() => handleRenameDepartment(dept.id, dept.name, renamingDeptName)}
                                        className="min-w-0 flex-1 rounded border border-[var(--accent)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-xs font-semibold text-[var(--fg-primary)] outline-none"
                                      />
                                    </form>
                                  ) : (
                                    <span className="truncate text-xs font-semibold text-[var(--fg-primary)]">
                                      {dept.name}
                                    </span>
                                  )}
                                  <span className="rounded-full bg-[var(--bg-elevated)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--fg-muted)]">
                                    {deptMembers.filter((m) => m.enabled).length} 人
                                  </span>
                                </div>
                                <input
                                  value={dept.boundaryNote}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    commitDraftUpdate((cur) => {
                                      cur.departments = cur.departments.map((d) =>
                                        d.id === dept.id ? { ...d, boundaryNote: val } : d,
                                      );
                                      return cur;
                                    });
                                  }}
                                  title="点击可直接修改部门权限与交接边界准则"
                                  className="mt-1 w-full truncate bg-transparent text-[10.5px] text-[var(--fg-muted)] outline-none focus:text-[var(--fg-primary)]"
                                />
                              </div>

                              <div className="flex shrink-0 items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenamingDeptId(dept.id);
                                    setRenamingDeptName(dept.name);
                                  }}
                                  title={`重命名部门「${dept.name}」`}
                                  className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleAddCustomMember(dept.name)}
                                  title={`在「${dept.name}」新增岗位`}
                                  className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--accent)]"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                                {draft.departments.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteDepartment(dept)}
                                    title={
                                      deptMembers.length > 0
                                        ? `删除部门「${dept.name}」（其成员将转入其他部门）`
                                        : `删除空部门「${dept.name}」`
                                    }
                                    className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-rose-500/10 hover:text-rose-500"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="mt-2.5 space-y-1.5">
                              {deptMembers.map((m) => {
                                const isSel = selectedMember?.id === m.id;
                                const consentInfo = CONSENT_META[m.boundary.consentMode];
                                return (
                                  <div
                                    key={m.id}
                                    onClick={() => setSelectedMemberId(m.id)}
                                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-2 transition-all ${
                                      isSel
                                        ? "border-[var(--accent)] bg-[var(--accent-soft)]/40 shadow-xs"
                                        : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 hover:border-[var(--border-strong)]"
                                    } ${!m.enabled ? "opacity-50" : ""}`}
                                  >
                                    <div className="flex min-w-0 items-center gap-2">
                                      <input
                                        type="checkbox"
                                        checked={m.enabled}
                                        onClick={(e) => e.stopPropagation()}
                                        onChange={(e) => {
                                          const checked = e.target.checked;
                                          commitDraftUpdate((cur) => {
                                            cur.members = cur.members.map((x) =>
                                              x.id === m.id ? { ...x, enabled: checked } : x,
                                            );
                                            return cur;
                                          });
                                        }}
                                        className="accent-[var(--accent)]"
                                      />
                                      <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-1">
                                          <span className="truncate text-xs font-semibold text-[var(--fg-primary)]">
                                            {m.name}
                                          </span>
                                          {m.isMaster && (
                                            <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.2 text-[9.5px] font-semibold text-amber-600 dark:text-amber-300">
                                              <Crown className="h-2.5 w-2.5" />
                                              总主控
                                            </span>
                                          )}
                                          {!m.isMaster && m.chiefOfStaff && (
                                            <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.2 text-[9.5px] font-medium text-[var(--accent)]">
                                              主管
                                            </span>
                                          )}
                                          {m.matchedExistingBotId && m.mergeStrategy !== "create_new" && (
                                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.2 text-[9.5px] font-medium text-emerald-600 dark:text-emerald-300">
                                              复用现有
                                            </span>
                                          )}
                                        </div>
                                        <div className="truncate text-[10.5px] text-[var(--fg-muted)]">{m.role}</div>
                                      </div>
                                    </div>

                                    <div className="flex shrink-0 items-center gap-1">
                                      {m.boundary.readOnlyBoundary && (
                                        <span
                                          title="物理只读隔离（内核沙箱禁改外部源码）"
                                          className="rounded bg-amber-500/15 p-1 text-amber-500"
                                        >
                                          <Lock className="h-3 w-3" />
                                        </span>
                                      )}
                                      {!m.boundary.readOnlyBoundary && m.boundary.computer !== "off" && (
                                        <span
                                          title={`已挂载桌面 GUI 操控 (${m.boundary.computer})`}
                                          className="rounded bg-[var(--bg-elevated)] p-1 text-emerald-500"
                                        >
                                          <Terminal className="h-3 w-3" />
                                        </span>
                                      )}
                                      {m.boundary.allowBrowser && (
                                        <span title="启用专属活体浏览器" className="rounded bg-[var(--bg-elevated)] p-1 text-sky-500">
                                          <Globe className="h-3 w-3" />
                                        </span>
                                      )}
                                      <span className={`rounded-md border px-1.5 py-0.5 text-[9.5px] font-medium ${consentInfo.badgeClass}`}>
                                        {consentInfo.label}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                              {deptMembers.length === 0 && (
                                <div className="py-2 text-center text-[11px] text-[var(--fg-muted)]">
                                  暂无成员，点击右上角 + 添加岗位
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    /* 协同群聊 · 定时例行 · 事件流水线 · 推荐插件搭配页 */
                    <div className="space-y-3 text-xs">
                      {/* 协同作战群聊 */}
                      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                            <Users className="h-3.5 w-3.5 text-[var(--accent)]" />
                            <span>协同作战群聊 ({draft.groups.filter((g) => g.enabled).length})</span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              commitDraftUpdate((cur) => {
                                cur.groups.push({
                                  id: `grp-${Date.now().toString(36)}`,
                                  enabled: true,
                                  name: `专项协作群 ${cur.groups.length + 1}`,
                                  goal: "跨部门接力执行与质量复核",
                                  memberNames: cur.members
                                    .filter((m) => m.enabled)
                                    .map((m) => m.name)
                                    .slice(0, 16),
                                  maxTurns: 8,
                                });
                                return cur;
                              })
                            }
                            className="cursor-pointer text-[11px] font-medium text-[var(--accent)] hover:underline"
                          >
                            + 新增协同群
                          </button>
                        </div>
                        {draft.groups.map((g) => (
                          <div key={g.id} className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex min-w-0 flex-1 items-center gap-1.5 font-medium text-[var(--fg-primary)]">
                                <input
                                  type="checkbox"
                                  checked={g.enabled}
                                  onChange={(e) => {
                                    const on = e.target.checked;
                                    commitDraftUpdate((cur) => {
                                      cur.groups = cur.groups.map((x) => (x.id === g.id ? { ...x, enabled: on } : x));
                                      return cur;
                                    });
                                  }}
                                  className="accent-[var(--accent)]"
                                />
                                <input
                                  value={g.name}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    commitDraftUpdate((cur) => {
                                      cur.groups = cur.groups.map((x) => (x.id === g.id ? { ...x, name: val } : x));
                                      return cur;
                                    });
                                  }}
                                  className="min-w-0 flex-1 bg-transparent outline-none focus:underline"
                                />
                              </label>
                              <label className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-[var(--fg-muted)]">
                                <span>上限</span>
                                <select
                                  value={g.maxTurns}
                                  onChange={(e) => {
                                    const nextTurns = Number(e.target.value) || 6;
                                    commitDraftUpdate((cur) => {
                                      cur.groups = cur.groups.map((x) =>
                                        x.id === g.id ? { ...x, maxTurns: nextTurns } : x,
                                      );
                                      return cur;
                                    });
                                  }}
                                  className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1 py-0.5 text-[10px] text-[var(--fg-primary)] outline-none"
                                >
                                  {[4, 6, 8, 10, 12, 16, 20, 24, 30].map((n) => (
                                    <option key={n} value={n}>
                                      {n} 轮
                                    </option>
                                  ))}
                                </select>
                              </label>
                            </div>
                            <input
                              value={g.goal}
                              onChange={(e) => {
                                const val = e.target.value;
                                commitDraftUpdate((cur) => {
                                  cur.groups = cur.groups.map((x) => (x.id === g.id ? { ...x, goal: val } : x));
                                  return cur;
                                });
                              }}
                              className="w-full bg-transparent text-[11px] text-[var(--fg-muted)] outline-none focus:text-[var(--fg-primary)]"
                            />
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {draft.members
                                .filter((m) => m.enabled)
                                .map((m) => {
                                  const inGrp = g.memberNames.includes(m.name);
                                  return (
                                    <button
                                      key={m.id}
                                      type="button"
                                      onClick={() =>
                                        commitDraftUpdate((cur) => {
                                          cur.groups = cur.groups.map((x) =>
                                            x.id !== g.id
                                              ? x
                                              : {
                                                  ...x,
                                                  memberNames: inGrp
                                                    ? x.memberNames.filter((n) => n !== m.name)
                                                    : [...x.memberNames, m.name],
                                                },
                                          );
                                          return cur;
                                        })
                                      }
                                      className={`cursor-pointer rounded-md px-1.5 py-0.5 text-[10px] transition-colors ${
                                        inGrp
                                          ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                                          : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                                      }`}
                                    >
                                      {inGrp ? "✓ " : "+ "}
                                      {m.name}
                                    </button>
                                  );
                                })}
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* 定时例行模板 */}
                      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 p-3.5 space-y-2">
                        <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                          <Clock className="h-3.5 w-3.5 text-amber-500" />
                          <span>定时例行巡检搭配 ({draft.routines.filter((r) => r.enabled).length})</span>
                        </div>
                        {draft.routines.length === 0 ? (
                          <p className="text-[11px] text-[var(--fg-muted)]">
                            当前精简方案未附带定时例行；可在下方 AI 调优框输入“加一条每天早9点巡检例行”自动配齐。
                          </p>
                        ) : (
                          draft.routines.map((r) => (
                            <div key={r.id} className="space-y-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <label className="flex items-center gap-1.5 font-medium text-[var(--fg-primary)]">
                                  <input
                                    type="checkbox"
                                    checked={r.enabled}
                                    onChange={(e) => {
                                      const on = e.target.checked;
                                      commitDraftUpdate((cur) => {
                                        cur.routines = cur.routines.map((x) => (x.id === r.id ? { ...x, enabled: on } : x));
                                        return cur;
                                      });
                                    }}
                                    className="accent-[var(--accent)]"
                                  />
                                  <span>{r.name}</span>
                                </label>
                                <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-secondary)]">
                                  {r.cron} · @{r.botName}
                                </span>
                              </div>
                              <p className="text-[10.5px] text-[var(--fg-muted)]">{r.prompt}</p>
                              <label className="inline-flex cursor-pointer items-center gap-1.5 pt-0.5 text-[10.5px] text-[var(--fg-secondary)]">
                                <input
                                  type="checkbox"
                                  checked={r.activateImmediately}
                                  onChange={(e) => {
                                    const act = e.target.checked;
                                    commitDraftUpdate((cur) => {
                                      cur.routines = cur.routines.map((x) =>
                                        x.id === r.id ? { ...x, activateImmediately: act } : x,
                                      );
                                      return cur;
                                    });
                                  }}
                                  className="accent-[var(--accent)]"
                                />
                                <span>部署后立即开启定时（不勾选则以安全暂停态落盘）</span>
                              </label>
                            </div>
                          ))
                        )}
                      </div>

                      {/* 事件驱动流水线草稿 */}
                      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 p-3.5 space-y-2">
                        <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                          <Workflow className="h-3.5 w-3.5 text-emerald-500" />
                          <span>事件驱动流水线搭配 ({draft.pipelines.filter((p) => p.enabled).length})</span>
                        </div>
                        {draft.pipelines.length === 0 ? (
                          <p className="text-[11px] text-[var(--fg-muted)]">
                            未附带事件流水线；可在下方输入“增加一条监听 Git 提交或下载文件夹的流水线”自动生成。
                          </p>
                        ) : (
                          draft.pipelines.map((p) => (
                            <div key={p.id} className="space-y-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <label className="flex items-center gap-1.5 font-medium text-[var(--fg-primary)]">
                                  <input
                                    type="checkbox"
                                    checked={p.enabled}
                                    onChange={(e) => {
                                      const on = e.target.checked;
                                      commitDraftUpdate((cur) => {
                                        cur.pipelines = cur.pipelines.map((x) => (x.id === p.id ? { ...x, enabled: on } : x));
                                        return cur;
                                      });
                                    }}
                                    className="accent-[var(--accent)]"
                                  />
                                  <span>{p.name}</span>
                                </label>
                                <span className="rounded bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[10px] text-emerald-600 dark:text-emerald-300">
                                  {p.trigger.kind}
                                </span>
                              </div>
                              <p className="text-[10.5px] text-[var(--fg-muted)]">{p.description}</p>
                              <div className="text-[10px] text-[var(--fg-secondary)]">
                                串联：{p.steps.map((s) => `${s.botName}(${s.title})`).join(" → ")}
                              </div>
                            </div>
                          ))
                        )}
                      </div>

                      {/* 推荐插件搭配 */}
                      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 p-3.5 space-y-2">
                        <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                          <Blocks className="h-3.5 w-3.5 text-violet-500" />
                          <span>场景推荐官方插件配齐</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {["@harness/context-guard", "@harness/git-radar", "@harness/diagram-architect", "@harness/sqlite-studio", "@harness/focus-sprint"].map(
                            (pid) => {
                              const active = draft.recommendedPlugins.includes(pid);
                              return (
                                <button
                                  key={pid}
                                  type="button"
                                  onClick={() =>
                                    commitDraftUpdate((cur) => {
                                      cur.recommendedPlugins = active
                                        ? cur.recommendedPlugins.filter((x) => x !== pid)
                                        : [...cur.recommendedPlugins, pid];
                                      return cur;
                                    })
                                  }
                                  className={`cursor-pointer rounded-lg border px-2 py-1 font-mono text-[10.5px] transition-colors ${
                                    active
                                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                                      : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--fg-muted)]"
                                  }`}
                                >
                                  {active ? "✓ " : "+ "}
                                  {pid}
                                </button>
                              );
                            },
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* 右栏（7列）：当前选中岗位的职责红线 & 运行沙箱边界确认器 */}
                <div className="lg:col-span-7">
                  {selectedMember ? (
                    <div className="specular-card space-y-4 rounded-2xl p-4 text-xs">
                      {/* 岗位身份与冲突合并策略头 */}
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <Shield className="h-4 w-4 text-[var(--accent)]" />
                            <span className="text-[13px] font-semibold text-[var(--fg-primary)]">
                              3. 岗位职责与安全边界确认：{selectedMember.name}
                            </span>
                          </div>
                          <p className="text-[11px] text-[var(--fg-muted)]">
                            修改下方职责范围、红线禁区或审批级别后，会自动实时编译进该智能体的护栏提示词与运行时沙箱
                          </p>
                        </div>

                        {draft.members.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const delId = selectedMember.id;
                              const delName = selectedMember.name;
                              const nextSelected = draft.members.find((m) => m.id !== delId)?.id ?? null;
                              commitDraftUpdate((cur) => {
                                cur.members = cur.members.filter((m) => m.id !== delId);
                                const fallbackOwner =
                                  cur.members.find((m) => m.enabled && m.isMaster)?.name ??
                                  cur.members.find((m) => m.enabled)?.name ??
                                  cur.members[0]?.name ??
                                  "";
                                cur.members = cur.members.map((m) => ({
                                  ...m,
                                  boundary: {
                                    ...m.boundary,
                                    handoffTo: m.boundary.handoffTo.filter((n) => n !== delName),
                                  },
                                }));
                                cur.groups = cur.groups.map((g) => ({
                                  ...g,
                                  memberNames: g.memberNames.filter((n) => n !== delName),
                                }));
                                cur.routines = cur.routines.map((r) =>
                                  r.botName === delName
                                    ? { ...r, botName: fallbackOwner, enabled: Boolean(fallbackOwner) && r.enabled }
                                    : r,
                                );
                                cur.pipelines = cur.pipelines.map((p) => ({
                                  ...p,
                                  steps: p.steps.map((st) =>
                                    st.botName === delName && fallbackOwner ? { ...st, botName: fallbackOwner } : st,
                                  ),
                                }));
                                return cur;
                              }, true);
                              setSelectedMemberId(nextSelected);
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-rose-500 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            移除该岗
                          </button>
                        )}
                      </div>

                      {/* 现有同名/同职能智能体冲突与复用边界 */}
                      {selectedMember.matchedExistingBotId && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px]">
                          <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-200">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                            <span>
                              检测到工作台已有{selectedMember.matchedReason === "exact_name" ? "同名" : "同职能"}智能体「
                              <strong>{selectedMember.matchedExistingBotName}</strong>」：
                            </span>
                          </div>
                          <select
                            value={selectedMember.mergeStrategy}
                            onChange={(e) =>
                              updateSelectedMember((m) => ({
                                ...m,
                                mergeStrategy: e.target.value as OrgMemberMergeStrategy,
                              }))
                            }
                            className="rounded-lg border border-amber-500/40 bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--fg-primary)] outline-none"
                          >
                            <option value="reuse_align">复用并按当前边界更新职责与护栏</option>
                            <option value="reuse_keep">仅拉入部门协同群，保留原配置不动</option>
                            <option value="create_new">完全隔离：新建独立智能体（自动避重名）</option>
                          </select>
                        </div>
                      )}

                      {/* 基础信息与汇报线 */}
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        <div>
                          <label className="mb-1 block text-[10.5px] font-medium text-[var(--fg-muted)]">岗位名称</label>
                          <input
                            value={selectedMember.name}
                            onChange={(e) => updateSelectedMember((m) => ({ ...m, name: e.target.value }))}
                            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs font-medium text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10.5px] font-medium text-[var(--fg-muted)]">专业角色头衔</label>
                          <input
                            value={selectedMember.role}
                            onChange={(e) => updateSelectedMember((m) => ({ ...m, role: e.target.value }))}
                            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10.5px] font-medium text-[var(--fg-muted)]">所属部门 (Section)</label>
                          <input
                            list="architect-dept-options"
                            value={selectedMember.section}
                            onChange={(e) => updateSelectedMember((m) => ({ ...m, section: e.target.value }))}
                            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                          />
                          <datalist id="architect-dept-options">
                            {draft.departments.map((d) => (
                              <option key={d.id} value={d.name} />
                            ))}
                          </datalist>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg-surface)] px-3 py-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-3">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--fg-primary)]">
                            <input
                              type="checkbox"
                              checked={Boolean(selectedMember.isMaster)}
                              onChange={(e) => updateSelectedMember((m) => ({ ...m, isMaster: e.target.checked }))}
                              className="accent-[var(--accent)]"
                            />
                            <span>设为全局总主控</span>
                            {selectedMember.isMaster &&
                              existingSummaries.some((b) => b.isMaster && b.id !== selectedMember.matchedExistingBotId) && (
                                <span className="rounded bg-amber-500/15 px-1.5 py-0.2 text-[9.5px] font-medium text-amber-600 dark:text-amber-300">
                                  部署后将接替现有主控
                                </span>
                              )}
                          </label>
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--fg-primary)]">
                            <input
                              type="checkbox"
                              checked={Boolean(selectedMember.chiefOfStaff)}
                              onChange={(e) => updateSelectedMember((m) => ({ ...m, chiefOfStaff: e.target.checked }))}
                              className="accent-[var(--accent)]"
                            />
                            <span>设为本部门主管 (Chief)</span>
                          </label>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <span className="text-[var(--fg-muted)]">推理深度：</span>
                          <select
                            value={selectedMember.reasoning}
                            onChange={(e) =>
                              updateSelectedMember((m) => ({ ...m, reasoning: e.target.value as OrgReasoningMode }))
                            }
                            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] outline-none"
                          >
                            <option value="auto">智能按需推理 (auto)</option>
                            <option value="always">深度严谨推理 (always)</option>
                            <option value="off">极速直出 (off)</option>
                          </select>
                        </div>
                      </div>

                      {/* A. 职责范围 · 红线禁区 · 人工拍板门禁 */}
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {/* 核心职责 */}
                        <div className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 p-3">
                          <div className="flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-400">
                            <ShieldCheck className="h-3.5 w-3.5" />
                            <span>授权职责范围（做什么）</span>
                          </div>
                          <div className="space-y-1">
                            {selectedMember.boundary.responsibilities.map((item, idx) => (
                              <div
                                key={idx}
                                className="flex items-start justify-between gap-1.5 rounded-lg bg-[var(--bg-canvas)] px-2 py-1 text-[11px]"
                              >
                                <span className="text-[var(--fg-primary)]">• {item}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateSelectedMember((m) => ({
                                      ...m,
                                      boundary: {
                                        ...m.boundary,
                                        responsibilities: m.boundary.responsibilities.filter((_, i) => i !== idx),
                                      },
                                    }))
                                  }
                                  className="cursor-pointer text-[var(--fg-muted)] hover:text-rose-500"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              const v = newRespText.trim();
                              if (!v) return;
                              updateSelectedMember((m) => ({
                                ...m,
                                boundary: {
                                  ...m.boundary,
                                  responsibilities: [...m.boundary.responsibilities, v],
                                },
                              }));
                              setNewRespText("");
                            }}
                            className="flex gap-1 pt-1"
                          >
                            <input
                              value={newRespText}
                              onChange={(e) => setNewRespText(e.target.value)}
                              placeholder="+ 补充一条职责边界…"
                              className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] outline-none focus:border-[var(--accent)]"
                            />
                            <button
                              type="submit"
                              className="cursor-pointer rounded-lg bg-[var(--bg-elevated)] px-2 py-1 text-[10.5px] font-medium hover:text-[var(--accent)]"
                            >
                              添加
                            </button>
                          </form>
                        </div>

                        {/* 严禁越界红线 */}
                        <div className="space-y-1.5 rounded-xl border border-rose-500/25 bg-rose-500/[0.04] p-3">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-1.5 font-semibold text-rose-600 dark:text-rose-400">
                              <ShieldAlert className="h-3.5 w-3.5" />
                              <span>红线禁区（严禁越界做什么）</span>
                            </div>
                          </div>
                          <div className="space-y-1">
                            {selectedMember.boundary.forbidden.map((item, idx) => (
                              <div
                                key={idx}
                                className="flex items-start justify-between gap-1.5 rounded-lg bg-[var(--bg-canvas)] px-2 py-1 text-[11px]"
                              >
                                <span className="text-rose-700 dark:text-rose-300">⛔ {item}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateSelectedMember((m) => ({
                                      ...m,
                                      boundary: {
                                        ...m.boundary,
                                        forbidden: m.boundary.forbidden.filter((_, i) => i !== idx),
                                      },
                                    }))
                                  }
                                  className="cursor-pointer text-[var(--fg-muted)] hover:text-rose-500"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {QUICK_FORBIDDEN_SNIPPETS.filter((s) => !selectedMember.boundary.forbidden.includes(s))
                              .slice(0, 2)
                              .map((snip) => (
                                <button
                                  key={snip}
                                  type="button"
                                  onClick={() =>
                                    updateSelectedMember((m) => ({
                                      ...m,
                                      boundary: { ...m.boundary, forbidden: [...m.boundary.forbidden, snip] },
                                    }))
                                  }
                                  className="cursor-pointer rounded border border-rose-500/25 px-1.5 py-0.5 text-[10px] text-rose-600 hover:bg-rose-500/10 dark:text-rose-300"
                                >
                                  + {snip.slice(0, 14)}…
                                </button>
                              ))}
                          </div>
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              const v = newForbidText.trim();
                              if (!v) return;
                              updateSelectedMember((m) => ({
                                ...m,
                                boundary: { ...m.boundary, forbidden: [...m.boundary.forbidden, v] },
                              }));
                              setNewForbidText("");
                            }}
                            className="flex gap-1 pt-1"
                          >
                            <input
                              value={newForbidText}
                              onChange={(e) => setNewForbidText(e.target.value)}
                              placeholder="+ 添加严禁越界红线…"
                              className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] outline-none focus:border-rose-500"
                            />
                            <button
                              type="submit"
                              className="cursor-pointer rounded-lg bg-[var(--bg-elevated)] px-2 py-1 text-[10.5px] font-medium hover:text-rose-500"
                            >
                              添加
                            </button>
                          </form>
                        </div>
                      </div>

                      {/* 人工拍板门禁 + 上下游交接对象 */}
                      <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.04] p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-amber-700 dark:text-amber-300">
                            ✋ 必须人工拍板/审批的门禁节点（Human-in-the-Loop）
                          </span>
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              const v = newGateText.trim();
                              if (!v) return;
                              updateSelectedMember((m) => ({
                                ...m,
                                boundary: { ...m.boundary, humanGates: [...m.boundary.humanGates, v] },
                              }));
                              setNewGateText("");
                            }}
                            className="flex items-center gap-1"
                          >
                            <input
                              value={newGateText}
                              onChange={(e) => setNewGateText(e.target.value)}
                              placeholder="+ 新增人工拍板节点…"
                              className="w-44 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] outline-none focus:border-amber-500"
                            />
                            <button
                              type="submit"
                              className="cursor-pointer rounded-md bg-[var(--bg-elevated)] px-2 py-0.5 text-[10.5px]"
                            >
                              添加
                            </button>
                          </form>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {selectedMember.boundary.humanGates.map((g, idx) => (
                            <span
                              key={idx}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--fg-primary)]"
                            >
                              <span>{g}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  updateSelectedMember((m) => ({
                                    ...m,
                                    boundary: {
                                      ...m.boundary,
                                      humanGates: m.boundary.humanGates.filter((_, i) => i !== idx),
                                    },
                                  }))
                                }
                                className="cursor-pointer text-[var(--fg-muted)] hover:text-rose-500"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>

                        {/* 交接契约对象 */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10.5px]">
                          <span className="text-[var(--fg-muted)]">上下游标准交接岗位：</span>
                          {draft.members
                            .filter((m) => m.id !== selectedMember.id && m.enabled)
                            .map((peer) => {
                              const linked = selectedMember.boundary.handoffTo.includes(peer.name);
                              return (
                                <button
                                  key={peer.id}
                                  type="button"
                                  onClick={() =>
                                    updateSelectedMember((m) => ({
                                      ...m,
                                      boundary: {
                                        ...m.boundary,
                                        handoffTo: linked
                                          ? m.boundary.handoffTo.filter((x) => x !== peer.name)
                                          : [...m.boundary.handoffTo, peer.name],
                                      },
                                    }))
                                  }
                                  className={`cursor-pointer rounded-md px-1.5 py-0.5 transition-colors ${
                                    linked
                                      ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                                      : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                                  }`}
                                >
                                  {linked ? "⇄ " : "+ "}
                                  {peer.name}
                                </button>
                              );
                            })}
                        </div>
                      </div>

                      {/* B. 系统运行权限与工具沙箱物理边界 */}
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 p-3 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--fg-primary)]">
                            系统权限、终端沙箱与外挂工具边界（运行时硬约束）
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updateSelectedMember((m) => ({
                                ...m,
                                boundary: {
                                  ...m.boundary,
                                  consentMode: "ask",
                                  readOnlyBoundary: true,
                                  computer: "off",
                                  allowBrowser: false,
                                },
                              }))
                            }
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10.5px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                          >
                            <Lock className="h-3 w-3" />
                            一键设为纯只读最小权限
                          </button>
                        </div>

                        {/* 三档审批模式选择 */}
                        <div className="grid grid-cols-3 gap-2">
                          {(["ask", "auto", "always"] as OrgConsentMode[]).map((mode) => {
                            const active = selectedMember.boundary.consentMode === mode;
                            const meta = CONSENT_META[mode];
                            return (
                              <button
                                key={mode}
                                type="button"
                                onClick={() =>
                                  updateSelectedMember((m) => ({
                                    ...m,
                                    boundary: { ...m.boundary, consentMode: mode },
                                  }))
                                }
                                className={`cursor-pointer rounded-xl border p-2 text-left transition-all ${
                                  active
                                    ? "border-[var(--accent)] bg-[var(--accent-soft)]/40"
                                    : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
                                }`}
                              >
                                <div className="text-[11px] font-semibold text-[var(--fg-primary)]">{meta.label}</div>
                                <div className="mt-0.5 text-[10px] text-[var(--fg-muted)]">{meta.desc}</div>
                              </button>
                            );
                          })}
                        </div>

                        {/* 物理只读边界 / 桌面 GUI 操控 / Coding CLI / 浏览器（彻底解耦） */}
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                          <div>
                            <label className="mb-1 block text-[10px] text-[var(--fg-muted)]">工程代码与终端读写边界</label>
                            <select
                              value={selectedMember.boundary.readOnlyBoundary ? "readonly" : "readwrite"}
                              onChange={(e) => {
                                const ro = e.target.value === "readonly";
                                updateSelectedMember((m) => ({
                                  ...m,
                                  boundary: {
                                    ...m.boundary,
                                    readOnlyBoundary: ro,
                                    ...(ro ? { computer: "off" as OrgComputerMode } : {}),
                                  },
                                }));
                              }}
                              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] outline-none"
                            >
                              <option value="readwrite">工程与终端读写（受上方审批保护）</option>
                              <option value="readonly">物理只读隔离（内核沙箱 · 禁改源码）</option>
                            </select>
                          </div>

                          <div>
                            <label className="mb-1 block text-[10px] text-[var(--fg-muted)]">桌面屏幕 GUI 键鼠操控</label>
                            <select
                              value={selectedMember.boundary.computer}
                              disabled={Boolean(selectedMember.boundary.readOnlyBoundary)}
                              onChange={(e) =>
                                updateSelectedMember((m) => ({
                                  ...m,
                                  boundary: { ...m.boundary, computer: e.target.value as OrgComputerMode },
                                }))
                              }
                              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] outline-none disabled:opacity-50"
                            >
                              <option value="off">关闭屏幕键鼠（推荐 · 省 Token）</option>
                              <option value="host">挂载本机桌面 GUI (host)</option>
                              {(selectedMember.boundary.computer === "desktop-local" ||
                                selectedMember.boundary.computer === "desktop-cloud") && (
                                <option value={selectedMember.boundary.computer}>
                                  容器/云桌面 ({selectedMember.boundary.computer})
                                </option>
                              )}
                            </select>
                          </div>

                          <div>
                            <label className="mb-1 block text-[10px] text-[var(--fg-muted)]">偏好 Coding CLI 引擎</label>
                            <select
                              value={selectedMember.boundary.agentCli || ""}
                              disabled={Boolean(selectedMember.boundary.readOnlyBoundary)}
                              onChange={(e) =>
                                updateSelectedMember((m) => ({
                                  ...m,
                                  boundary: { ...m.boundary, agentCli: e.target.value || undefined },
                                }))
                              }
                              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] outline-none disabled:opacity-50"
                            >
                              <option value="">自动 / 不指定 CLI</option>
                              {(envCtx.installedClis && envCtx.installedClis.length > 0
                                ? envCtx.installedClis
                                : [
                                    { id: "claude", label: "Claude Code", installed: true },
                                    { id: "codex", label: "Codex CLI", installed: true },
                                    { id: "cursor", label: "Cursor Agent", installed: true },
                                    { id: "agy", label: "Antigravity (agy)", installed: true },
                                  ]
                              ).map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.label} ({c.id})
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="flex items-end pb-1">
                            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--fg-primary)]">
                              <input
                                type="checkbox"
                                checked={selectedMember.boundary.allowBrowser}
                                onChange={(e) =>
                                  updateSelectedMember((m) => ({
                                    ...m,
                                    boundary: { ...m.boundary, allowBrowser: e.target.checked },
                                  }))
                                }
                                className="accent-[var(--accent)]"
                              />
                              <Globe className="h-3.5 w-3.5 text-sky-500" />
                              <span>启用专属活体浏览器</span>
                            </label>
                          </div>
                        </div>

                        {/* 逐岗专属工作目录边界（多仓库/前后端隔离） */}
                        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11px]">
                          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                          <span className="shrink-0 text-[10.5px] text-[var(--fg-muted)]">专属工作目录：</span>
                          <input
                            value={selectedMember.boundary.agentCwd || ""}
                            onChange={(e) =>
                              updateSelectedMember((m) => ({
                                ...m,
                                boundary: { ...m.boundary, agentCwd: e.target.value.trim() || undefined },
                              }))
                            }
                            placeholder={preferredCwd ? `默认继承全局目录：${preferredCwd}` : "未限定（默认使用工作台主目录）"}
                            className="min-w-0 flex-1 bg-transparent font-mono text-[10.5px] text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)]"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              const picked = await getBridge()?.coding?.pickDir?.();
                              if (picked) {
                                updateSelectedMember((m) => ({
                                  ...m,
                                  boundary: { ...m.boundary, agentCwd: picked },
                                }));
                              }
                            }}
                            className="cursor-pointer rounded-md bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                          >
                            浏览
                          </button>
                          {selectedMember.boundary.agentCwd && (
                            <button
                              type="button"
                              onClick={() =>
                                updateSelectedMember((m) => ({
                                  ...m,
                                  boundary: { ...m.boundary, agentCwd: undefined },
                                }))
                              }
                              title="清空该岗专属目录"
                              className="cursor-pointer rounded-md p-0.5 text-[var(--fg-muted)] hover:text-rose-500"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>

                        {/* 按角色精准启停本机已安装的 MCP / 插件 / 共享技能 */}
                        {((envCtx.mcpServers?.length ?? 0) > 0 ||
                          (envCtx.installedPlugins?.length ?? 0) > 0 ||
                          (envCtx.skills?.length ?? 0) > 0) && (
                          <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2">
                            <div className="text-[10.5px] font-medium text-[var(--fg-secondary)]">
                              按岗位隔离本机插件 / MCP / 技能（点击可对该岗单独屏蔽）：
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {(envCtx.mcpServers ?? [])
                                .filter((s) => s.enabled !== false)
                                .map((srv) => {
                                  const blocked = selectedMember.boundary.disabledMcpServers.includes(srv.id);
                                  return (
                                    <button
                                      key={`mcp-${srv.id}`}
                                      type="button"
                                      onClick={() =>
                                        updateSelectedMember((m) => ({
                                          ...m,
                                          boundary: {
                                            ...m.boundary,
                                            disabledMcpServers: blocked
                                              ? m.boundary.disabledMcpServers.filter((x) => x !== srv.id)
                                              : [...m.boundary.disabledMcpServers, srv.id],
                                          },
                                        }))
                                      }
                                      className={`cursor-pointer rounded-md border px-1.5 py-0.5 text-[10px] transition-colors ${
                                        blocked
                                          ? "border-rose-500/30 bg-rose-500/10 text-rose-500 line-through"
                                          : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                                      }`}
                                    >
                                      MCP:{srv.name}
                                    </button>
                                  );
                                })}
                              {(envCtx.installedPlugins ?? [])
                                .filter((p) => p.enabled)
                                .map((plg) => {
                                  const blocked = selectedMember.boundary.disabledPlugins.includes(plg.id);
                                  return (
                                    <button
                                      key={`plg-${plg.id}`}
                                      type="button"
                                      onClick={() =>
                                        updateSelectedMember((m) => ({
                                          ...m,
                                          boundary: {
                                            ...m.boundary,
                                            disabledPlugins: blocked
                                              ? m.boundary.disabledPlugins.filter((x) => x !== plg.id)
                                              : [...m.boundary.disabledPlugins, plg.id],
                                          },
                                        }))
                                      }
                                      className={`cursor-pointer rounded-md border px-1.5 py-0.5 text-[10px] transition-colors ${
                                        blocked
                                          ? "border-rose-500/30 bg-rose-500/10 text-rose-500 line-through"
                                          : "border-violet-500/30 bg-violet-500/10 text-violet-600 dark:text-violet-300"
                                      }`}
                                    >
                                      插件:{plg.name}
                                    </button>
                                  );
                                })}
                              {(envCtx.skills ?? []).slice(0, 8).map((sk) => {
                                const blocked = selectedMember.boundary.disabledSkills.includes(sk.key);
                                return (
                                  <button
                                    key={`sk-${sk.key}`}
                                    type="button"
                                    onClick={() =>
                                      updateSelectedMember((m) => ({
                                        ...m,
                                        boundary: {
                                          ...m.boundary,
                                          disabledSkills: blocked
                                            ? m.boundary.disabledSkills.filter((x) => x !== sk.key)
                                            : [...m.boundary.disabledSkills, sk.key],
                                        },
                                      }))
                                    }
                                    className={`cursor-pointer rounded-md border px-1.5 py-0.5 text-[10px] transition-colors ${
                                      blocked
                                        ? "border-rose-500/30 bg-rose-500/10 text-rose-500 line-through"
                                        : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--fg-secondary)]"
                                    }`}
                                  >
                                    技能:{sk.name || sk.key}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* C. 实时编译后的护栏 System Prompt 预览与可选手动覆写 */}
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-2.5">
                        <div className="flex items-center justify-between">
                          <button
                            type="button"
                            onClick={() => setShowPromptPreview((v) => !v)}
                            className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                          >
                            {showPromptPreview ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                            <span>
                              预览自动合成的护栏 System Prompt
                              {selectedMember.customSystemPrompt ? "（已手动覆写）" : "（随上方边界实时同步）"}
                            </span>
                          </button>
                          {selectedMember.customSystemPrompt && (
                            <button
                              type="button"
                              onClick={() => updateSelectedMember((m) => ({ ...m, customSystemPrompt: undefined }))}
                              className="inline-flex cursor-pointer items-center gap-1 text-[10.5px] text-[var(--accent)] hover:underline"
                            >
                              <RotateCcw className="h-3 w-3" />
                              恢复随边界自动合成
                            </button>
                          )}
                        </div>
                        {showPromptPreview && (
                          <div className="mt-2 space-y-2">
                            <div>
                              <label className="mb-1 block text-[10px] font-medium text-[var(--fg-muted)]">
                                岗位基础指令正文（修改此处仍会动态拼接上方职责与红线护栏）
                              </label>
                              <textarea
                                rows={2}
                                value={selectedMember.basePrompt}
                                onChange={(e) =>
                                  updateSelectedMember((m) => ({ ...m, basePrompt: e.target.value }))
                                }
                                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 text-[11px] leading-relaxed text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[10px] font-medium text-[var(--fg-muted)]">
                                最终落盘完整 System Prompt（即使完全手改，缺失的红线禁区与人工拍板节点也会强制兜底追加）
                              </label>
                              <textarea
                                rows={6}
                                value={compileMemberSystemPrompt(selectedMember)}
                                onChange={(e) =>
                                  updateSelectedMember((m) => ({ ...m, customSystemPrompt: e.target.value }))
                                }
                                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 font-mono text-[10.5px] leading-relaxed text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </>
          )}
        </div>

        {/* 底部固定栏：AI 对话式增量优化 + 变更摘要 + 一键部署 */}
        {draft && (
          <div className="shrink-0 space-y-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 px-5 py-3.5">
            {/* 最新一轮 AI 优化变更记录 */}
            {latestChangeLog.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                  <span>本轮优化：</span>
                  <span>{latestChangeLog.join("；")}</span>
                </div>
                {historyStack.length > 0 && (
                  <button
                    type="button"
                    onClick={handleUndoHistory}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--fg-primary)] hover:text-[var(--accent)]"
                  >
                    <Undo2 className="h-3 w-3" />
                    撤销 ({historyStack.length})
                  </button>
                )}
              </div>
            )}

            {/* AI 对话式微调栏 */}
            <div className="flex flex-wrap items-center gap-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAiRefine();
                }}
                className="flex min-w-[280px] flex-1 items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 focus-within:border-[var(--accent)]"
              >
                <Wand2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <input
                  value={refineInput}
                  onChange={(e) => setRefineInput(e.target.value)}
                  placeholder="4. 让 AI 继续优化当前方案或调整边界（如：加个独立合规审计岗且禁止改代码 / 复用现有成员 / 全部设为每次询问）…"
                  className="min-w-0 flex-1 bg-transparent text-xs text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)]"
                />
                <button
                  type="submit"
                  disabled={!refineInput.trim() || refining}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)] transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  {refining ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />}
                  <span>{refining ? "调优中…" : "AI 增量优化"}</span>
                </button>
              </form>

              <div className="hidden flex-wrap items-center gap-1 xl:flex">
                {QUICK_REFINE_CHIPS.slice(0, 2).map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={refining}
                    onClick={() => void handleAiRefine(chip)}
                    className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[10.5px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    {chip.slice(0, 18)}…
                  </button>
                ))}
              </div>
            </div>

            {/* 落盘前变更影响 Diff 确认清单（当会改动现役智能体配置时弹出核对，防误改） */}
            {showDeployConfirm && deployDiffPlan && (
              <div className="space-y-2 rounded-2xl border border-amber-500/40 bg-amber-500/[0.08] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-200">
                    <ShieldCheck className="h-4 w-4 text-amber-500" />
                    <span>
                      落盘变更影响预览（执行前将自动保存一份现网完整快照，随时可一键无损回滚）
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowDeployConfirm(false)}
                    className="cursor-pointer text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                  >
                    返回继续微调
                  </button>
                </div>

                <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1 text-[11px]">
                  {deployDiffPlan.toCreate.length > 0 && (
                    <div className="rounded-xl bg-[var(--bg-canvas)]/90 px-2.5 py-1.5">
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                        + 新建 {deployDiffPlan.toCreate.length} 位智能体：
                      </span>{" "}
                      <span className="text-[var(--fg-primary)]">
                        {deployDiffPlan.toCreate
                          .map((c) => `${c.name}(${c.section}${c.readOnly ? "·只读" : ""})`)
                          .join("、")}
                      </span>
                    </div>
                  )}
                  {deployDiffPlan.toAlign.length > 0 && (
                    <div className="space-y-1 rounded-xl bg-[var(--bg-canvas)]/90 px-2.5 py-1.5">
                      <div className="font-semibold text-sky-600 dark:text-sky-400">
                        ↻ 对齐更新 {deployDiffPlan.toAlign.length} 位现役智能体：
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {deployDiffPlan.toAlign.map((a) => (
                          <span
                            key={a.existingName}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px]"
                          >
                            <strong className="text-[var(--fg-primary)]">{a.existingName}</strong>
                            <span className="text-[var(--fg-muted)]">({a.changes.slice(0, 3).join(" · ")})</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {deployDiffPlan.toKeep.length > 0 && (
                    <div className="rounded-xl bg-[var(--bg-canvas)]/90 px-2.5 py-1.5 text-[var(--fg-muted)]">
                      <span>○ 原样保留不改配置（{deployDiffPlan.toKeep.length} 位）：</span>
                      <span>{deployDiffPlan.toKeep.join("、")}</span>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setShowDeployConfirm(false)}
                    className="cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1 text-[11px] font-medium text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={deploying}
                    onClick={() => void executeDeploy()}
                    className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1 text-[11px] font-semibold"
                  >
                    {deploying ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                    <span>确认无误，自动存快照并立即落盘</span>
                  </button>
                </div>
              </div>
            )}

            {/* 落地确认汇总条 */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--fg-muted)]">
                {deployStats && (
                  <span>
                    即将生效：<strong className="text-[var(--fg-primary)]">{deployStats.deptCount}</strong> 个部门 ·{" "}
                    <strong className="text-[var(--fg-primary)]">{deployStats.memberCount}</strong> 位成员（新建{" "}
                    {deployStats.newCount}
                    {deployStats.reuseCount > 0 ? ` / 复用 ${deployStats.reuseCount}` : ""}）·{" "}
                    <strong className="text-[var(--fg-primary)]">{deployStats.groupCount}</strong> 个协同群
                    {deployStats.routineCount > 0 ? ` · ${deployStats.routineCount} 条例行` : ""}
                    {deployStats.pipelineCount > 0 ? ` · ${deployStats.pipelineCount} 条流水线` : ""}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {historyStack.length > 0 && latestChangeLog.length === 0 && (
                  <button
                    type="button"
                    onClick={handleUndoHistory}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                    撤销修改
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSaveAsPlaybook}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
                >
                  <BookmarkPlus className="h-3.5 w-3.5 text-[var(--accent)]" />
                  另存为组织剧本
                </button>
                <button
                  type="button"
                  disabled={deploying}
                  onClick={() => void handleDeploy()}
                  className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold shadow-sm disabled:opacity-45"
                >
                  {deploying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  <span>{deploying ? "正在按边界组建部门…" : "确认边界并一键组建部门"}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
