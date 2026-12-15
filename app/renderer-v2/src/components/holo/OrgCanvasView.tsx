import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Plus,
  Minus,
  Maximize2,
  MoreHorizontal,
  Monitor,
  Settings2,
  ChevronRight,
  ChevronDown,
  Users,
  Pencil,
  Trash2,
  ArrowRight,
  Sparkles,
  Check,
  X,
  GitBranch,
  AlertTriangle,
  Wallet,
  Layers,
  Upload,
  AtSign,
} from "lucide-react";
import { useAppStore, type BotItem, type CheckpointItem } from "../../store/appStore";
import { BotEmblem } from "../BotEmblem";
import { InlineApprovalGate } from "./InlineApprovalGate";
import { HoloMiniScreen } from "./HoloMiniScreen";
import {
  buildDepartmentClusters,
  buildDelegationEdges,
  resolveEmblemSpec,
  resolveLivingPulse,
  type DepartmentCluster,
  type LivingPulseState,
} from "../../lib/orgTopology";
import { computeEngineeringOverlays } from "../../lib/fleetTelemetry";
import { useLiveFleetScreens } from "../../lib/useLiveFleetScreens";
import { triggerOmnibarMention, useProviderModels } from "../../lib/useProviderModels";
import { getBridge } from "../../lib/bridge";
import { playSound } from "../../lib/soundscape";

interface OrgCanvasViewProps {
  onQuickCreateBot: (section?: string) => void;
  tokensToday?: number;
  fleetCheckpoints?: CheckpointItem[];
}

type OverlayLens = "default" | "engineering" | "cost";

const PULSE_META: Record<LivingPulseState, { label: string; dot: string; pill: string }> = {
  idle: { label: "待命", dot: "bg-slate-400/70", pill: "text-[var(--fg-muted)]" },
  thinking: { label: "思考中", dot: "bg-sky-400", pill: "text-sky-500 dark:text-sky-400" },
  working: { label: "工作中", dot: "bg-emerald-400", pill: "text-emerald-600 dark:text-emerald-400" },
  delegating: { label: "委派中", dot: "bg-violet-400", pill: "text-violet-600 dark:text-violet-400" },
  waiting: { label: "待拍板", dot: "bg-amber-400", pill: "text-amber-600 dark:text-amber-400" },
};

export function OrgCanvasView({ onQuickCreateBot, tokensToday = 0, fleetCheckpoints }: OrgCanvasViewProps) {
  const isMissionActive = useAppStore((s) => s.space === "mission");
  const bots = useAppStore((s) => s.bots);
  const groups = useAppStore((s) => s.groups);
  const issues = useAppStore((s) => s.issues);
  const sessionCheckpoints = useAppStore((s) => s.checkpoints);
  const checkpoints = fleetCheckpoints && fleetCheckpoints.length > 0 ? fleetCheckpoints : sessionCheckpoints;
  const botStatuses = useAppStore((s) => s.botStatuses);
  const consents = useAppStore((s) => s.consents);
  const b2bRelays = useAppStore((s) => s.b2bRelays);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const selectBot = useAppStore((s) => s.selectBot);
  const selectGroup = useAppStore((s) => s.selectGroup);
  const createGroup = useAppStore((s) => s.createGroup);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const openStage = useAppStore((s) => s.openStage);
  const setEditingBotId = useAppStore((s) => s.setEditingBotId);
  const moveBotToSection = useAppStore((s) => s.moveBotToSection);
  const renameSection = useAppStore((s) => s.renameSection);
  const deleteSection = useAppStore((s) => s.deleteSection);
  const openOrgArchitect = useAppStore((s) => s.openOrgArchitect);
  const pushToast = useAppStore((s) => s.pushToast);

  const [zoom, setZoom] = useState(0.95);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const panStartRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const [showScreens, setShowScreens] = useState(false);
  const [lens, setLens] = useState<OverlayLens>("default");

  const [dragBotId, setDragBotId] = useState<string | null>(null);
  const [dropDeptId, setDropDeptId] = useState<string | null>(null);
  const [fileDropTargetId, setFileDropTargetId] = useState<string | null>(null);
  const [openMenuDeptId, setOpenMenuDeptId] = useState<string | null>(null);
  const [renamingDept, setRenamingDept] = useState<{ from: string; value: string } | null>(null);
  const [addingDept, setAddingDept] = useState(false);
  const [newDeptName, setNewDeptName] = useState("");
  const [customEmptyDepts, setCustomEmptyDepts] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem("harness_empty_depts");
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string" && x.trim()) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("harness_empty_depts", JSON.stringify(customEmptyDepts));
    } catch { /* ignore */ }
  }, [customEmptyDepts]);

  useEffect(() => {
    const api = getBridge();
    if (!api?.sections?.list) return;
    void api.sections
      .list()
      .then((list) => {
        if (!Array.isArray(list) || list.length === 0) return;
        setCustomEmptyDepts((prev) => {
          const merged = Array.from(new Set([...prev, ...list.map((d) => String(d.name || "").trim()).filter(Boolean)]));
          return merged.length === prev.length ? prev : merged;
        });
      })
      .catch(() => {});
  }, [bots.length]);
  const [showMatrix, setShowMatrix] = useState(false);
  const [highlightBotIds, setHighlightBotIds] = useState<Set<string>>(new Set());
  const [hoveredBotId, setHoveredBotId] = useState<string | null>(null);
  const [cardAnchors, setCardAnchors] = useState<Record<string, { x: number; y: number }>>({});

  const fleetScreens = useLiveFleetScreens(showScreens);
  const { resolveBotModel } = useProviderModels();

  const clusters = useMemo(() => {
    const base = buildDepartmentClusters(bots, botStatuses, consents);
    const existing = new Set(base.map((c) => c.name));
    const extras: DepartmentCluster[] = customEmptyDepts
      .filter((name) => !existing.has(name))
      .map((name) => ({
        id: name,
        name,
        isDefaultUnassigned: false,
        bots: [],
        activeCount: 0,
        waitingCount: 0,
      }));
    return [...base, ...extras];
  }, [bots, botStatuses, consents, customEmptyDepts]);

  const edges = useMemo(
    () => buildDelegationEdges(bots, clusters, b2bRelays),
    [bots, clusters, b2bRelays],
  );

  const engOverlays = useMemo(
    () => computeEngineeringOverlays(bots.map((b) => b.id), issues, checkpoints),
    [bots, issues, checkpoints],
  );

  const clampZoom = (z: number) => Math.max(0.35, Math.min(1.45, Number(z.toFixed(2))));

  /** 真实自适应画布：测量内容尺寸与可视区域，自动缩放居中让整个团队地图一眼看全 */
  const fitToView = useCallback(() => {
    const vp = viewportRef.current;
    const ct = contentRef.current;
    if (!vp || !ct) {
      setZoom(0.9);
      setPan({ x: 0, y: 0 });
      return;
    }
    if (vp.clientWidth < 40 || vp.clientHeight < 40 || ct.scrollWidth < 10 || ct.scrollHeight < 10) {
      return;
    }
    const availW = Math.max(320, vp.clientWidth - 96);
    const availH = Math.max(240, vp.clientHeight - 176);
    const contentW = Math.max(1, ct.scrollWidth);
    const contentH = Math.max(1, ct.scrollHeight);
    const nextZoom = clampZoom(Math.min(availW / contentW, availH / contentH, 1));
    setZoom(nextZoom);
    setPan({ x: 0, y: 0 });
  }, []);

  // 点击外部或按 Esc 自动收起部门操作浮层
  useEffect(() => {
    if (!openMenuDeptId) return;
    if (!isMissionActive) {
      setOpenMenuDeptId(null);
      return;
    }
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest("[data-dept-menu='true']")) {
        setOpenMenuDeptId(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuDeptId(null);
    };
    document.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [openMenuDeptId, isMissionActive]);

  // 开关「显示屏幕」或切换透视镜后，自动重新适配画布避免溢出看不全
  useEffect(() => {
    if (!isMissionActive) return;
    const raf = requestAnimationFrame(() => fitToView());
    return () => cancelAnimationFrame(raf);
  }, [isMissionActive, showScreens, lens, bots.length, fitToView]);

  // 实时采样每张 Bot 卡片在 contentRef 局部坐标系中的锚点，用于绘制跨卡/跨部门光纤神经连线
  const measureCardAnchors = useCallback(() => {
    const ct = contentRef.current;
    if (!ct) return;
    const ctRect = ct.getBoundingClientRect();
    if (ctRect.width < 10 || ctRect.height < 10) return;
    const scale = zoom || 1;
    const next: Record<string, { x: number; y: number }> = {};
    const els = ct.querySelectorAll<HTMLElement>("[data-bot-card-id]");
    els.forEach((el) => {
      const id = el.getAttribute("data-bot-card-id");
      if (!id) return;
      const r = el.getBoundingClientRect();
      next[id] = {
        x: Math.round((r.left - ctRect.left + r.width / 2) / scale),
        y: Math.round((r.top - ctRect.top + r.height / 2) / scale),
      };
    });
    setCardAnchors(next);
  }, [zoom]);

  useEffect(() => {
    if (!isMissionActive) return;
    const t1 = requestAnimationFrame(() => measureCardAnchors());
    const t2 = window.setTimeout(() => measureCardAnchors(), 190);
    const ct = contentRef.current;
    if (!ct || typeof ResizeObserver === "undefined") {
      return () => {
        cancelAnimationFrame(t1);
        window.clearTimeout(t2);
      };
    }
    const ro = new ResizeObserver(() => measureCardAnchors());
    ro.observe(ct);
    return () => {
      cancelAnimationFrame(t1);
      window.clearTimeout(t2);
      ro.disconnect();
    };
  }, [isMissionActive, bots, clusters, showScreens, lens, zoom, measureCardAnchors]);

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      setZoom((z) => clampZoom(z - e.deltaY * 0.002));
      return;
    }
    // 像 Figma / Miro 一样：双指滚动或滚轮平滑平移整个画布，随时看全每个角落
    const target = e.target as HTMLElement;
    if (target.closest(".overflow-y-auto")) return;
    setPan((prev) => ({
      x: prev.x - e.deltaX,
      y: prev.y - e.deltaY,
    }));
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-canvas-interactive='true']")) return;
    setPanning(true);
    setOpenMenuDeptId(null);
    panStartRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!panning || !panStartRef.current) return;
    setPan({
      x: panStartRef.current.px + (e.clientX - panStartRef.current.x),
      y: panStartRef.current.py + (e.clientY - panStartRef.current.y),
    });
  };

  const handleMouseUp = () => {
    setPanning(false);
    panStartRef.current = null;
  };

  /** 空间拖拽即协作：从 Finder 直接把文件或图片扔到 Bot 卡片或部门容器立即派工（图片自动补齐 base64 dataUrl 支持视觉多模态） */
  const handleExternalFileDrop = async (files: FileList, targetBot?: BotItem, targetDept?: DepartmentCluster) => {
    if (!files || files.length === 0) return;
    const api = getBridge();
    const readAsDataUrl = (file: File) =>
      new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => resolve("");
        reader.readAsDataURL(file);
      });
    const list: Array<{ type: "image" | "file"; path?: string; name: string; dataUrl?: string }> = [];
    for (let i = 0; i < Math.min(files.length, 10); i++) {
      const f = files[i]!;
      const p = api?.files?.pathOf?.(f) || (f as unknown as { path?: string }).path || undefined;
      const isImg = f.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(f.name);
      const dataUrl = isImg ? await readAsDataUrl(f) : undefined;
      list.push({ type: isImg ? "image" : "file", path: p, name: f.name, ...(dataUrl ? { dataUrl } : {}) });
    }
    const names = list.map((x) => x.name).join("、");
    const prompt = `我通过空间拖拽向你投递了 ${list.length} 个文件（${names}），请立即分析内容并按你的职责展开处理。`;

    playSound("dispatch", soundEnabled);
    if (targetBot) {
      await selectBot(targetBot.id);
      await sendMessage(prompt, { attachments: list });
      pushToast({ tone: "success", title: `已向 ${targetBot.name} 投递 ${list.length} 个文件` });
      return;
    }
    if (targetDept && targetDept.bots.length > 0) {
      const lead = targetDept.bots.find((b) => b.id === targetDept.leadBotId) || targetDept.bots[0]!;
      await selectBot(lead.id);
      await sendMessage(`【${targetDept.name} 批处理投递】${prompt}`, { attachments: list });
      pushToast({ tone: "success", title: `已向「${targetDept.name}」投递 ${list.length} 个文件` });
    }
  };

  const handleDropOnDept = async (e: React.DragEvent, dept: DepartmentCluster) => {
    e.preventDefault();
    setDropDeptId(null);
    setFileDropTargetId(null);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await handleExternalFileDrop(e.dataTransfer.files, undefined, dept);
      return;
    }
    if (!dragBotId) return;
    const botId = dragBotId;
    setDragBotId(null);
    const targetSec = dept.isDefaultUnassigned ? null : dept.name;
    playSound("tick", soundEnabled);
    await moveBotToSection(botId, targetSec);
    setCustomEmptyDepts((prev) => prev.filter((n) => n !== dept.name));
  };

  const handleCreateDept = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newDeptName.trim();
    if (!name) return;
    if (!clusters.some((c) => c.name === name)) {
      setCustomEmptyDepts((prev) => [...prev, name]);
      playSound("tick", soundEnabled);
      pushToast({ tone: "success", title: `已创建部门「${name}」`, detail: "拖动任意智能体卡片即可归入该部门" });
    }
    setNewDeptName("");
    setAddingDept(false);
  };

  const handleOpenDeptGroup = async (dept: DepartmentCluster) => {
    setOpenMenuDeptId(null);
    if (dept.bots.length < 2) {
      pushToast({ tone: "info", title: "部门群至少需要 2 名成员", detail: "拖入更多智能体后再一键建群" });
      return;
    }
    const existing = groups.find((g) => g.name === dept.name);
    if (existing) {
      await selectGroup(existing.id);
      return;
    }
    await createGroup(
      dept.name,
      dept.bots.map((b) => b.id),
      `${dept.name} 协同工作与跨角色接力`,
    );
    playSound("dispatch", soundEnabled);
  };

  const renderBotCard = (bot: BotItem, isDeptLead = false) => {
    const pulse = resolveLivingPulse(bot.id, botStatuses, consents, b2bRelays);
    const spec = resolveEmblemSpec(bot);
    const meta = PULSE_META[pulse];
    const isHighlighted = highlightBotIds.size > 0 && highlightBotIds.has(bot.id);
    const isDimmed = highlightBotIds.size > 0 && !highlightBotIds.has(bot.id);
    const modelLabel = resolveBotModel(bot, { compact: true });
    const screen = fleetScreens[bot.id];
    const botConsent = consents.find((c) => c.botId === bot.id);
    const eng = engOverlays[bot.id];
    const isFileHover = fileDropTargetId === bot.id;
    const status = botStatuses[bot.id];
    const botIssueCount = issues.filter((iss) => iss.assigneeBotId === bot.id).length;

    return (
      <div
        key={bot.id}
        data-bot-card-id={bot.id}
        data-canvas-interactive="true"
        draggable
        onMouseEnter={() => setHoveredBotId(bot.id)}
        onMouseLeave={() => setHoveredBotId((cur) => (cur === bot.id ? null : cur))}
        onDragStart={(e) => {
          setDragBotId(bot.id);
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", bot.id);
        }}
        onDragEnd={() => {
          setDragBotId(null);
          setDropDeptId(null);
          setFileDropTargetId(null);
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            e.stopPropagation();
            if (fileDropTargetId !== bot.id) setFileDropTargetId(bot.id);
          }
        }}
        onDragLeave={() => {
          setFileDropTargetId((cur) => (cur === bot.id ? null : cur));
        }}
        onDrop={(e) => {
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            setFileDropTargetId(null);
            void handleExternalFileDrop(e.dataTransfer.files, bot);
          }
        }}
        onClick={() => {
          playSound("tick", soundEnabled);
          void selectBot(bot.id);
        }}
        className={`specular-card group relative z-10 w-[252px] cursor-pointer select-none overflow-hidden rounded-2xl p-3.5 transition-all ${
          dragBotId === bot.id ? "scale-[0.97] opacity-55" : "hover:-translate-y-1"
        } ${isFileHover ? "ring-2 ring-sky-400 bg-sky-500/10" : isHighlighted ? "ring-2 ring-[var(--accent)]" : ""} ${
          isDimmed ? "opacity-40" : ""
        }`}
      >
        {/* 卡片顶部角色专属霓虹棱镜细线 */}
        <div
          className="pointer-events-none absolute inset-x-4 top-0 h-[2px] rounded-full opacity-75 transition-opacity group-hover:opacity-100"
          style={{
            background: `linear-gradient(90deg, transparent, ${spec.primary}, ${spec.highlight}, transparent)`,
          }}
        />
        {isFileHover && (
          <div className="mb-2 flex items-center justify-center gap-1.5 rounded-xl bg-sky-500/15 py-1 text-[11px] font-medium text-sky-600 dark:text-sky-300">
            <Upload className="h-3.5 w-3.5" />
            松手立即向 {bot.name} 派发文件
          </div>
        )}

        <div className="flex items-start gap-3">
          <BotEmblem bot={bot} size="md" pulse={pulse} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-[13.5px] font-semibold text-[var(--fg-primary)]">{bot.name}</span>
                {isDeptLead && (
                  <span className="shrink-0 rounded bg-[var(--accent-soft)] px-1.5 py-0.2 text-[9.5px] font-semibold text-[var(--accent)]">
                    主管
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                <button
                  type="button"
                  aria-label={`@${bot.name} 填入指挥舱`}
                  title={`@${bot.name} 填入下方指挥舱`}
                  onClick={(e) => {
                    e.stopPropagation();
                    playSound("tick", soundEnabled);
                    triggerOmnibarMention(bot.name);
                  }}
                  className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                >
                  <AtSign className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={`配置 ${bot.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingBotId(bot.id);
                  }}
                  className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <p className="mt-0.5 line-clamp-1 text-[11.5px] text-[var(--fg-muted)]">
              {bot.role || bot.persona || "通用协作智能体"}
            </p>
          </div>
        </div>

        {/* 显示屏幕：全息活体监控屏（浏览器画面 / 终端 PTY / 专属全息雷达与代码矩阵 HUD） */}
        {showScreens && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              void selectBot(bot.id).then(() => {
                if (screen?.kind === "browser") openStage("browser");
              });
            }}
            className="mt-2.5 text-left"
          >
            <HoloMiniScreen
              bot={bot}
              screen={screen}
              pulse={pulse}
              size="sm"
              modelLabel={modelLabel}
              lastRunAt={status?.lastRunAt}
              currentTask={status?.currentTask}
              branch={eng?.branch}
              diffAdded={eng?.added}
              diffRemoved={eng?.removed}
              issueCount={botIssueCount}
            />
          </div>
        )}

        {/* 工程 Worktree Diff 透视层 */}
        {lens === "engineering" && eng && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              void selectBot(bot.id).then(() => openStage("diffs"));
            }}
            className="mt-2.5 space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2 text-[10.5px]"
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="inline-flex min-w-0 items-center gap-1 font-mono text-[var(--fg-secondary)]">
                <GitBranch className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                <span className="truncate">{eng.branch || "main 工作区"}</span>
              </span>
              <span className="shrink-0 font-mono">
                <span className="text-emerald-500">+{eng.added}</span>{" "}
                <span className="text-rose-500">-{eng.removed}</span>
              </span>
            </div>
            {eng.conflictFiles.length > 0 && (
              <div className="flex items-center gap-1 rounded-md bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-medium text-rose-500">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                <span className="truncate">多 Bot 同改冲突：{eng.conflictFiles[0]!.split("/").pop()}</span>
              </div>
            )}
          </div>
        )}

        {/* 成本与活跃负载透视层（基于当前在编智能体的真实看板任务 + 代码改动快照占比计算） */}
        {lens === "cost" && (() => {
          const activeIds = new Set(bots.map((b) => b.id));
          const botIssueCnt = issues.filter((iss) => iss.assigneeBotId === bot.id).length;
          const botCpCnt = checkpoints.filter((cp) => cp.botId === bot.id).length;
          const teamIssues = issues.filter((iss) => iss.assigneeBotId && activeIds.has(iss.assigneeBotId)).length;
          const teamCps = checkpoints.filter((cp) => cp.botId && activeIds.has(cp.botId)).length;
          const totalWork = Math.max(1, teamIssues + teamCps);
          const hasWork = botIssueCnt + botCpCnt > 0;
          const botShare = hasWork ? Math.round(((botIssueCnt + botCpCnt) / totalWork) * 100) : 0;
          const barWidth = pulse === "working" ? Math.max(35, botShare) : hasWork ? Math.max(14, botShare) : 0;
          return (
            <div className="mt-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2 text-[10.5px]">
              <div className="flex items-center justify-between text-[var(--fg-muted)]">
                <span>产出负载 ({botIssueCnt}单 · {botCpCnt}改)</span>
                <span className="font-mono text-[var(--fg-primary)]">
                  {botShare}%{tokensToday > 0 ? ` · 队 ${(tokensToday / 1000).toFixed(0)}k` : ""}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                <div
                  className={`h-full rounded-full transition-all ${pulse === "working" ? "bg-emerald-400" : "bg-[var(--accent)]"}`}
                  style={{ width: `${Math.min(100, barWidth)}%` }}
                />
              </div>
            </div>
          );
        })()}

        {/* 画布原地琥珀审批 / 浏览器接管胶囊 */}
        <InlineApprovalGate
          botId={bot.id}
          consent={botConsent}
          takeover={screen?.takeover}
          takeoverReason={screen?.takeoverReason}
        />

        <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5 text-[11px]">
          <div className={`inline-flex items-center gap-1.5 font-medium ${meta.pill}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
            <span>{meta.label}</span>
          </div>
          <div className="flex min-w-0 items-center gap-1.5">
            {bot.computer && bot.computer !== "off" && (
              <span title={`已挂载环境：${bot.computer}`} className="text-[var(--fg-muted)]">
                <Monitor className="h-3 w-3" />
              </span>
            )}
            <span className="max-w-[126px] truncate rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-secondary)]">
              {modelLabel}
            </span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      ref={viewportRef}
      className={`holo-dot-grid relative flex-1 overflow-hidden ${panning ? "cursor-grabbing" : "cursor-grab"}`}
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
    >
      {/* 顶部左上轻量画布摘要 + 新建部门 */}
      <div
        data-canvas-interactive="true"
        className="pointer-events-auto absolute left-6 top-5 z-10 flex items-center gap-2.5"
      >
        <div className="glass-panel flex items-center gap-2.5 rounded-2xl border border-[var(--border-subtle)] px-3.5 py-2 shadow-xs">
          <Users className="h-4 w-4 text-[var(--accent)]" />
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--fg-primary)]">
              <span>团队地图</span>
              <span className="font-mono text-[11px] font-normal text-[var(--fg-muted)]">{bots.length} 个智能体</span>
            </div>
            <div className="text-[11px] text-[var(--fg-muted)]">
              支持跨部门拖拽、从 Finder 拖文件直派
            </div>
          </div>
        </div>

        {addingDept ? (
          <form
            onSubmit={handleCreateDept}
            className="glass-panel flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] px-2.5 py-1.5 shadow-sm"
          >
            <input
              autoFocus
              value={newDeptName}
              onChange={(e) => setNewDeptName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setAddingDept(false);
                }
              }}
              placeholder="输入部门名称，如：工程部"
              className="w-36 bg-transparent text-xs text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)]"
            />
            <button type="submit" className="cursor-pointer rounded-md bg-[var(--accent)] p-1 text-white hover:opacity-90" aria-label="确认创建部门">
              <Check className="h-3.5 w-3.5" />
            </button>
            <button type="button" onClick={() => setAddingDept(false)} className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]" aria-label="取消">
              <X className="h-3.5 w-3.5" />
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAddingDept(true)}
            className="glass-panel inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] px-3 py-2 text-xs font-medium text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
          >
            <Plus className="h-3.5 w-3.5" />
            新建部门
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            playSound("tick", soundEnabled);
            openOrgArchitect();
          }}
          className="glass-panel inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--accent)]/45 bg-[var(--accent-soft)]/70 px-3 py-2 text-xs font-semibold text-[var(--accent)] transition-all hover:border-[var(--accent)] hover:opacity-95"
        >
          <Sparkles className="h-3.5 w-3.5" />
          AI 场景编组
        </button>
      </div>

      {/* 顶部右上：透视镜切换 + 「显示屏幕」活体监控开关 */}
      <div
        data-canvas-interactive="true"
        className="pointer-events-auto absolute right-6 top-5 z-10 flex items-center gap-2"
      >
        {/* 透视镜切换 */}
        <div className="glass-panel flex items-center gap-0.5 rounded-xl border border-[var(--border-subtle)] p-1 text-[11px]">
          {([
            { id: "default", label: "组织", Icon: Layers },
            { id: "engineering", label: "工程 Diff", Icon: GitBranch },
            { id: "cost", label: "成本", Icon: Wallet },
          ] as const).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                playSound("tick", soundEnabled);
                setLens(id);
              }}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition-all ${
                lens === id
                  ? "btn-apex-primary"
                  : "text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
              }`}
            >
              <Icon className="h-3 w-3" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* 显示屏幕 Toggle Switch（对齐并超越 OpenMausBot 右上角开关） */}
        <button
          type="button"
          role="switch"
          aria-checked={showScreens}
          onClick={() => {
            playSound("tick", soundEnabled);
            setShowScreens((v) => !v);
          }}
          className={`glass-panel inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
            showScreens
              ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg-primary)]"
              : "border-[var(--border-subtle)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
          }`}
        >
          <span
            className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
              showScreens ? "bg-[var(--accent)]" : "bg-[var(--border-strong)]"
            }`}
          >
            <span
              className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition-transform ${
                showScreens ? "translate-x-3.5" : "translate-x-0.5"
              }`}
            />
          </span>
          <Monitor className="h-3.5 w-3.5" />
          <span>显示屏幕</span>
        </button>
      </div>

      {/* 可缩放与平移的无限部门画布 */}
      <div
        className="flex min-h-full w-full items-start justify-center px-10 pb-28 pt-24 transition-transform duration-150 ease-out"
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          transformOrigin: "center top",
        }}
      >
        <div ref={contentRef} className="relative inline-flex flex-wrap items-start justify-center gap-7">
        {/* 全息光纤神经网络连线层（位于半透明玻璃卡片下方折射透光，绝不遮挡卡片文字与微屏） */}
        {edges.length > 0 && Object.keys(cardAnchors).length > 1 && (
          <svg className="pointer-events-none absolute inset-0 z-0 h-full w-full overflow-visible">
            <defs>
              <linearGradient id="org-fiber-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="var(--holo-cyan)" stopOpacity="0.65" />
                <stop offset="50%" stopColor="var(--holo-violet)" stopOpacity="0.55" />
                <stop offset="100%" stopColor="var(--holo-emerald)" stopOpacity="0.65" />
              </linearGradient>
            </defs>
            {edges.map((ed, idx) => {
              const a = cardAnchors[ed.fromId];
              const b = cardAnchors[ed.toId];
              if (!a || !b) return null;
              const isFocus =
                ed.live ||
                hoveredBotId === ed.fromId ||
                hoveredBotId === ed.toId ||
                (highlightBotIds.has(ed.fromId) && highlightBotIds.has(ed.toId));
              const dy = b.y - a.y;
              const curveOffset = Math.abs(dy) < 40 ? -36 : 0;
              const cx1 = a.x + (b.x - a.x) * 0.35;
              const cy1 = a.y + dy * 0.15 + curveOffset;
              const cx2 = a.x + (b.x - a.x) * 0.65;
              const cy2 = b.y - dy * 0.15 + curveOffset;
              const d = `M ${a.x} ${a.y} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${b.x} ${b.y}`;
              return (
                <g key={ed.id}>
                  <path
                    d={d}
                    fill="none"
                    stroke="url(#org-fiber-grad)"
                    strokeOpacity={isFocus ? 0.88 : 0.36}
                    strokeWidth={isFocus ? 2.2 : 1.35}
                    strokeDasharray={isFocus ? "6 6" : "4 7"}
                    className={isFocus ? "holo-flow-stroke" : ""}
                  />
                  {isFocus && (
                    <circle r="3.4" fill={ed.live ? "#a78bfa" : "#38bdf8"} opacity="0.95">
                      <animateMotion
                        dur={ed.live ? "1.5s" : `${2.2 + (idx % 3) * 0.4}s`}
                        begin={`${(idx * 0.35).toFixed(2)}s`}
                        repeatCount="indefinite"
                        path={d}
                      />
                    </circle>
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {bots.length === 0 && clusters.length === 0 ? (
          <div data-canvas-interactive="true" className="specular-card mt-16 max-w-md rounded-3xl p-8 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Sparkles className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-[var(--fg-primary)]">组建你的第一支 AI 团队</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--fg-muted)]">
              创建一个专属智能体，或前往「效能遥测」一键部署全栈研发、深度科研等专业小队。
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => openOrgArchitect()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-90"
              >
                <Sparkles className="h-3.5 w-3.5" />
                描述场景智能生成部门
              </button>
              <button
                type="button"
                onClick={() => onQuickCreateBot()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
              >
                <Plus className="h-3.5 w-3.5" />
                新建单个智能体
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-start justify-center gap-6">
            {clusters.map((dept) => {
              const rawLead = dept.leadBotId ? dept.bots.find((b) => b.id === dept.leadBotId) : undefined;
              const explicitLead =
                rawLead &&
                (rawLead.isMaster ||
                  rawLead.chiefOfStaff ||
                  /总控|主控|架构|主管|总监|负责人|lead|chief/i.test(`${rawLead.name} ${rawLead.role}`))
                  ? rawLead
                  : undefined;
              const subordinates = explicitLead ? dept.bots.filter((b) => b.id !== explicitLead.id) : dept.bots;
              const isDropTarget = dropDeptId === dept.id;
              const isRenaming = renamingDept?.from === dept.name;

              return (
                <section
                  key={dept.id}
                  data-canvas-interactive="true"
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dropDeptId !== dept.id) setDropDeptId(dept.id);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                      setDropDeptId((cur) => (cur === dept.id ? null : cur));
                    }
                  }}
                  onDrop={(e) => void handleDropOnDept(e, dept)}
                  className={`relative z-10 rounded-[28px] border p-5 transition-all duration-200 ${
                    isDropTarget
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]/50 shadow-lg ring-2 ring-[var(--accent)]/30"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 shadow-[var(--shadow-card)] backdrop-blur-md"
                  }`}
                >
                  {/* 空间全息边角精密准星框 */}
                  <span className="pointer-events-none absolute left-3 top-3 h-2.5 w-2.5 rounded-tl border-l-2 border-t-2 border-[var(--holo-cyan)]/45" />
                  <span className="pointer-events-none absolute right-3 top-3 h-2.5 w-2.5 rounded-tr border-r-2 border-t-2 border-[var(--holo-cyan)]/45" />
                  <span className="pointer-events-none absolute bottom-3 left-3 h-2.5 w-2.5 rounded-bl border-b-2 border-l-2 border-[var(--holo-violet)]/35" />
                  <span className="pointer-events-none absolute bottom-3 right-3 h-2.5 w-2.5 rounded-br border-b-2 border-r-2 border-[var(--holo-violet)]/35" />
                  <div className="mb-3.5 flex items-center justify-between gap-3 px-1">
                    <div className="flex min-w-0 items-center gap-2">
                      {isRenaming ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void renameSection(renamingDept.from, renamingDept.value);
                            setRenamingDept(null);
                          }}
                          className="flex items-center gap-1"
                        >
                          <input
                            autoFocus
                            value={renamingDept.value}
                            onChange={(e) => setRenamingDept({ ...renamingDept, value: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.preventDefault();
                                setRenamingDept(null);
                              }
                            }}
                            onBlur={() => setRenamingDept(null)}
                            className="w-32 rounded-md border border-[var(--accent)] bg-[var(--bg-surface)] px-2 py-0.5 text-xs font-semibold outline-none"
                          />
                        </form>
                      ) : (
                        <h3 className="truncate text-[13px] font-semibold tracking-tight text-[var(--fg-primary)]">
                          {dept.name}
                        </h3>
                      )}
                      <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--fg-muted)]">
                        {dept.bots.length}
                      </span>
                      {dept.activeCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-medium text-emerald-600 dark:text-emerald-400">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                          {dept.activeCount} 活跃
                        </span>
                      )}
                      {dept.waitingCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-600 dark:text-amber-400">
                          {dept.waitingCount} 待批
                        </span>
                      )}
                    </div>

                    <div data-dept-menu="true" className="relative flex items-center gap-1">
                      {!dept.isDefaultUnassigned && dept.bots.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            playSound("tick", soundEnabled);
                            triggerOmnibarMention(dept.name);
                          }}
                          title={`在下方指挥舱 @${dept.name} 派发部门任务`}
                          className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                        >
                          <AtSign className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onQuickCreateBot(dept.isDefaultUnassigned ? undefined : dept.name)}
                        title="在此部门新建智能体"
                        className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setOpenMenuDeptId((cur) => (cur === dept.id ? null : dept.id))}
                        aria-label={`${dept.name} 操作菜单`}
                        className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                      >
                        <MoreHorizontal className="h-3.5 w-3.5" />
                      </button>

                      {openMenuDeptId === dept.id && (
                        <div className="craft-float absolute right-0 top-7 z-30 w-40 rounded-xl p-1 text-xs">
                          <button
                            type="button"
                            onClick={() => void handleOpenDeptGroup(dept)}
                            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--fg-primary)] hover:bg-[var(--bg-elevated)]"
                          >
                            <Users className="h-3.5 w-3.5 text-[var(--accent)]" />
                            进入 / 建立部门群
                          </button>
                          {!dept.isDefaultUnassigned && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuDeptId(null);
                                  setRenamingDept({ from: dept.name, value: dept.name });
                                }}
                                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--fg-primary)] hover:bg-[var(--bg-elevated)]"
                              >
                                <Pencil className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                                重命名部门
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuDeptId(null);
                                  setCustomEmptyDepts((prev) => prev.filter((n) => n !== dept.name));
                                  void deleteSection(dept.name);
                                }}
                                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-500 hover:bg-rose-500/10"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                解散部门
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {dept.bots.length === 0 ? (
                    <div className="flex h-24 w-[248px] items-center justify-center rounded-2xl border border-dashed border-[var(--border-strong)] text-xs text-[var(--fg-muted)]">
                      拖入智能体卡片到此部门
                    </div>
                  ) : dept.isDefaultUnassigned ? (
                    <div
                      className={`grid gap-3 ${
                        dept.bots.length >= 5
                          ? "grid-cols-3"
                          : dept.bots.length >= 2
                            ? "grid-cols-2"
                            : "grid-cols-1"
                      }`}
                    >
                      {dept.bots.map((m) => renderBotCard(m))}
                    </div>
                  ) : explicitLead && subordinates.length > 0 ? (
                    <div className="flex items-start gap-4">
                      <div className="shrink-0">{renderBotCard(explicitLead, true)}</div>
                      <div className="flex flex-col items-center justify-center pt-10 text-[var(--fg-muted)]/60">
                        <div className="h-px w-6 bg-gradient-to-r from-[var(--border-strong)] to-[var(--accent)]" />
                        <ArrowRight className="-mt-[7px] ml-4 h-3.5 w-3.5 text-[var(--accent)]" />
                      </div>
                      <div className={subordinates.length >= 3 ? "grid grid-cols-2 gap-3" : "flex flex-col gap-3"}>
                        {subordinates.map((m) => renderBotCard(m))}
                      </div>
                    </div>
                  ) : (
                    <div
                      className={`grid gap-3 ${
                        dept.bots.length >= 5
                          ? "grid-cols-3"
                          : dept.bots.length >= 2
                            ? "grid-cols-2"
                            : "grid-cols-1"
                      }`}
                    >
                      {dept.bots.map((m) => renderBotCard(m))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
        </div>
      </div>

      {/* 左下角：谁把工作交给谁 */}
      <div data-canvas-interactive="true" className="absolute bottom-5 left-6 z-20 max-w-xs">
        {showMatrix && (
          <div className="craft-float anim-enter mb-2 max-h-60 overflow-y-auto rounded-2xl p-3 text-xs">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold text-[var(--fg-primary)]">协作与委派关系矩阵</span>
              <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">{edges.length} 条链路</span>
            </div>
            {edges.length === 0 ? (
              <div className="py-3 text-center text-[11px] text-[var(--fg-muted)]">暂无委派链路</div>
            ) : (
              <div className="space-y-1.5">
                {edges.map((ed) => (
                  <div
                    key={ed.id}
                    onMouseEnter={() => setHighlightBotIds(new Set([ed.fromId, ed.toId]))}
                    onMouseLeave={() => setHighlightBotIds(new Set())}
                    className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 transition-colors ${
                      ed.live
                        ? "bg-violet-500/12 text-violet-600 dark:text-violet-300"
                        : "hover:bg-[var(--bg-elevated)]"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-medium text-[var(--fg-primary)]">{ed.fromName}</span>
                      <ArrowRight className={`h-3 w-3 shrink-0 ${ed.live ? "text-violet-500" : "text-[var(--fg-muted)]"}`} />
                      <span className="truncate font-medium text-[var(--fg-primary)]">{ed.toName}</span>
                    </div>
                    <span className="shrink-0 rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">
                      {ed.live ? "实时流转" : ed.kind === "command" ? "总控派发" : ed.kind === "managed" ? "分管协同" : "部门内"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            playSound("tick", soundEnabled);
            setShowMatrix((v) => !v);
          }}
          className="glass-panel inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--fg-secondary)] shadow-xs transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
        >
          {showMatrix ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          <span>谁把工作交给谁</span>
          <span className="rounded-full bg-[var(--bg-elevated)] px-1.5 py-0.2 font-mono text-[10.5px] text-[var(--fg-muted)]">
            {edges.length}
          </span>
        </button>
      </div>

      {/* 右下角：画布缩放控制器 */}
      <div
        data-canvas-interactive="true"
        className="glass-panel absolute bottom-5 right-6 z-20 flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] p-1 shadow-xs"
      >
        <button type="button" onClick={() => setZoom((z) => clampZoom(z - 0.1))} aria-label="缩小画布" className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]">
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-[44px] text-center font-mono text-[11px] font-medium text-[var(--fg-primary)]">
          {Math.round(zoom * 100)}%
        </span>
        <button type="button" onClick={() => setZoom((z) => clampZoom(z + 0.1))} aria-label="放大画布" className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]">
          <Plus className="h-3.5 w-3.5" />
        </button>
        <div className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" />
        <button
          type="button"
          onClick={() => {
            playSound("tick", soundEnabled);
            fitToView();
          }}
          title="自动适应画布全览"
          aria-label="适应画布"
          className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
