import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FileDiff,
  Globe,
  Code2,
  History,
  X,
  Undo2,
  Redo2,
  RotateCcw,
  ArrowLeft,
  ArrowRight,
  RefreshCw,
  ExternalLink,
  FolderOpen,
  Copy,
  Check,
  Eye,
  Hand,
  Play,
  ShieldCheck,
  ShieldAlert,
  Bug,
  Plus,
  MessageSquarePlus,
  Columns2,
  AlignJustify,
  Activity,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Save,
  Download,
  Sparkles,
  FileCode2,
  Image as ImageIcon,
  Layers,
  AlertCircle,
  Loader2,
  Search,
  SplitSquareVertical,
  Send,
  CornerUpLeft,
  Clock,
  Cpu,
  ChevronLeft,
  MoreHorizontal,
  Maximize2,
  Minimize2,
  Pencil,
  BookOpen,
  Upload,
  FileText,
  Terminal,
  Blocks,
} from "lucide-react";
import { useAppStore, type StageTab } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";
import { DiffViewer } from "./stage/DiffViewer";
import { RunTraceWaterfall } from "./stage/RunTraceWaterfall";
import { TimeTravelReplayPanel } from "./stage/TimeTravelReplayPanel";
import { GenerativeWidgetHost, parseGenerativeWidget } from "./stage/GenerativeWidgetHost";
import { BrowserStageTab } from "./stage/BrowserStageTab";
import { TerminalStageTab } from "./stage/TerminalStageTab";
import { PluginStageTab } from "./stage/PluginStageTab";
import {
  ArtifactPreview,
  canVisualPreview,
  type ArtifactViewMode,
  type CanvasConsoleLog,
} from "./ArtifactPreview";
import {
  CANVAS_SCRATCH_TEMPLATES,
  collectSessionArtifacts,
  createFileArtifact,
  inferLanguageFromPath,
  isDirectMediaLang,
  type CanvasArtifact,
} from "../lib/canvasArtifacts";
import type { RawInspectorEvent } from "../lib/timelineBuilder";

const TABS: Array<{ id: StageTab; label: string; tooltip: string; Icon: React.ComponentType<{ className?: string }> }> = [
  { id: "diffs", label: "Diff", tooltip: "代码 Diff 审阅与回滚", Icon: FileDiff },
  { id: "browser", label: "浏览器", tooltip: "Bot 专属活体浏览器", Icon: Globe },
  { id: "terminal", label: "终端", tooltip: "Coding CLI / Shell PTY 实时终端接管", Icon: Terminal },
  { id: "artifact", label: "画布", tooltip: "实时交互预览与编辑画布", Icon: Code2 },
  { id: "plugins", label: "插件", tooltip: "自定义插件实时交互舞台", Icon: Blocks },
  { id: "timeline", label: "时间轴", tooltip: "执行轨迹瀑布流与安全审计", Icon: History },
];

type InspectorEventRow = RawInspectorEvent;

type DiskFileCacheEntry = {
  code: string;
  loading: boolean;
  error?: string;
  binary?: boolean;
  isDirectory?: boolean;
  readOnly?: boolean;
  truncated?: boolean;
  size?: number;
  fromExtractedText?: boolean;
};

function formatFileSize(bytes?: number): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function CanvasStageTab({
  sessionArtifacts,
  onSendToBot,
  standalone,
}: {
  sessionArtifacts: CanvasArtifact[];
  onSendToBot: (prompt: string) => Promise<void>;
  standalone: boolean;
}) {
  const activeArtifact = useAppStore((s) => s.activeArtifact);
  const setActiveArtifact = useAppStore((s) => s.setActiveArtifact);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const stageWidth = useAppStore((s) => s.stageWidth);
  const setStageWidth = useAppStore((s) => s.setStageWidth);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const pushToast = useAppStore((s) => s.pushToast);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ArtifactViewMode>("preview");
  const [codeEditable, setCodeEditable] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [aiPopOpen, setAiPopOpen] = useState(false);
  const [wideRestore, setWideRestore] = useState<{ prevWidth: number; prevSidebar: boolean } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [fileCache, setFileCache] = useState<Record<string, DiskFileCacheEntry>>({});
  const [editedCodeByKey, setEditedCodeByKey] = useState<Record<string, string>>({});
  const [scratchItems, setScratchItems] = useState<CanvasArtifact[]>([]);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [iterateInput, setIterateInput] = useState("");

  const pickerRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const aiPopRef = useRef<HTMLDivElement | null>(null);

  // 切换会话时重置抽屉与临时编辑态
  useEffect(() => {
    setSelectedId(null);
    setEditedCodeByKey({});
    setPickerOpen(false);
    setMoreOpen(false);
    setAiPopOpen(false);
  }, [activeSessionId]);

  useEffect(() => {
    if (!pickerOpen && !moreOpen && !aiPopOpen) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (pickerOpen && pickerRef.current && !pickerRef.current.contains(target)) setPickerOpen(false);
      if (moreOpen && moreRef.current && !moreRef.current.contains(target)) setMoreOpen(false);
      if (aiPopOpen && aiPopRef.current && !aiPopRef.current.contains(target)) setAiPopOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPickerOpen(false);
        setMoreOpen(false);
        setAiPopOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [pickerOpen, moreOpen, aiPopOpen]);

  // 合并「用户点开的 activeArtifact + 会话全链路聚合产物 + 手动新建/打开本地文件」
  const allArtifacts = useMemo(() => {
    const merged: CanvasArtifact[] = [...scratchItems];
    const seenIds = new Set(merged.map((x) => x.id));
    const seenPaths = new Set(merged.map((x) => x.filePath).filter(Boolean) as string[]);

    if (activeArtifact) {
      const explicitId = activeArtifact.id || `active-${activeArtifact.language}-${activeArtifact.title}`;
      const matchExisting = sessionArtifacts.find(
        (a) =>
          (activeArtifact.filePath && a.filePath === activeArtifact.filePath) ||
          (activeArtifact.id && a.id === activeArtifact.id) ||
          (a.code && a.code === activeArtifact.code && a.language === activeArtifact.language),
      );
      const alreadyInMerged =
        seenIds.has(explicitId) || (!!activeArtifact.filePath && seenPaths.has(activeArtifact.filePath));
      if (!matchExisting && !alreadyInMerged) {
        merged.push({
          id: explicitId,
          source: (activeArtifact.source as CanvasArtifact["source"]) || "codeblock",
          title: activeArtifact.title,
          language: activeArtifact.language,
          code: activeArtifact.code,
          filePath: activeArtifact.filePath,
          imageSrc: activeArtifact.imageSrc,
          textPath: activeArtifact.textPath,
          size: activeArtifact.size,
          lazyFile: !!activeArtifact.filePath && !activeArtifact.code && !isDirectMediaLang(activeArtifact.language),
        });
        seenIds.add(explicitId);
        if (activeArtifact.filePath) seenPaths.add(activeArtifact.filePath);
      }
    }

    for (const a of sessionArtifacts) {
      if (seenIds.has(a.id)) continue;
      if (a.filePath && seenPaths.has(a.filePath)) continue;
      merged.push(a);
      seenIds.add(a.id);
      if (a.filePath) seenPaths.add(a.filePath);
    }
    return merged;
  }, [activeArtifact, sessionArtifacts, scratchItems]);

  // 当外部点击了具体代码块/消息/Diff 文件设置 activeArtifact 时，自动切换到它
  useEffect(() => {
    if (!activeArtifact) return;
    const hit = allArtifacts.find(
      (a) =>
        (activeArtifact.filePath && a.filePath === activeArtifact.filePath) ||
        (activeArtifact.id && a.id === activeArtifact.id) ||
        (a.code && a.code === activeArtifact.code && a.language === activeArtifact.language),
    );
    if (hit) setSelectedId(hit.id);
  }, [activeArtifact, allArtifacts]);

  const currentIdx = useMemo(() => {
    if (!allArtifacts.length) return -1;
    if (selectedId) {
      const idx = allArtifacts.findIndex((a) => a.id === selectedId);
      if (idx >= 0) return idx;
    }
    return 0;
  }, [selectedId, allArtifacts]);

  const current: CanvasArtifact | null = currentIdx >= 0 ? allArtifacts[currentIdx] ?? null : null;

  const selectArtifactItem = useCallback(
    (a: CanvasArtifact) => {
      setSelectedId(a.id);
      setActiveArtifact({
        id: a.id,
        title: a.title,
        language: a.language,
        code: a.code,
        filePath: a.filePath,
        imageSrc: a.imageSrc,
        textPath: a.textPath,
        size: a.size,
        source: a.source,
      });
      setPickerOpen(false);
    },
    [setActiveArtifact],
  );

  const stepArtifact = (delta: number) => {
    if (allArtifacts.length <= 1 || currentIdx < 0) return;
    const nextIdx = (currentIdx + delta + allArtifacts.length) % allArtifacts.length;
    const nextItem = allArtifacts[nextIdx];
    if (nextItem) selectArtifactItem(nextItem);
  };

  // 分组供产物抽屉展示（支持关键词搜索）
  const groupedDrawer = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    const list = q
      ? allArtifacts.filter(
          (a) =>
            a.title.toLowerCase().includes(q) ||
            a.language.toLowerCase().includes(q) ||
            (a.filePath && a.filePath.toLowerCase().includes(q)),
        )
      : allArtifacts;
    const docs: CanvasArtifact[] = [];
    const images: CanvasArtifact[] = [];
    const files: CanvasArtifact[] = [];
    for (const a of list) {
      if (a.language === "image") images.push(a);
      else if (a.source === "checkpoint" && !canVisualPreview(a.language)) files.push(a);
      else docs.push(a);
    }
    return { docs, images, files, total: list.length };
  }, [allArtifacts, pickerQuery]);

  const loadDiskFile = useCallback(async (filePath: string, force = false, textPath?: string) => {
    if (!filePath) return;
    setFileCache((prev) => {
      if (!force && prev[filePath] && (prev[filePath]!.loading || (!prev[filePath]!.error && (prev[filePath]!.code !== undefined || prev[filePath]!.binary || prev[filePath]!.isDirectory)))) {
        return prev;
      }
      return { ...prev, [filePath]: { code: prev[filePath]?.code ?? "", loading: true } };
    });
    const api = getBridge();

    const tryExtractedText = async (fileSize?: number): Promise<DiskFileCacheEntry | null> => {
      if (!textPath || !api?.system.preview) return null;
      try {
        const tr = await api.system.preview(textPath);
        if (tr && typeof tr === "object" && (tr as any).ok && typeof (tr as any).text === "string") {
          return {
            code: (tr as any).text,
            loading: false,
            readOnly: true,
            fromExtractedText: true,
            truncated: !!(tr as any).truncated,
            size: fileSize,
          };
        }
      } catch {
        /* ignore extracted fallback error */
      }
      return null;
    };

    let readErr: string | undefined;
    try {
      if (api?.system.readFile) {
        const res = await api.system.readFile(filePath);
        const text =
          typeof res === "string"
            ? res
            : res && typeof res === "object" && typeof (res as any).content === "string"
            ? (res as any).content
            : res && typeof res === "object" && typeof (res as any).text === "string"
            ? (res as any).text
            : null;
        if (text !== null && !(res && typeof res === "object" && (res as any).ok === false)) {
          if (text.includes("\0")) {
            const extracted = await tryExtractedText();
            setFileCache((prev) => ({
              ...prev,
              [filePath]: extracted ?? { code: "", loading: false, binary: true },
            }));
            return;
          }
          setFileCache((prev) => ({
            ...prev,
            [filePath]: { code: text, loading: false, readOnly: false },
          }));
          return;
        }
        if (res && typeof res === "object" && (res as any).ok === false) {
          readErr = String((res as any).error || "文件无法读取");
        }
      }
    } catch (e) {
      readErr = formatError(e);
    }

    // 兜底：若文件不在白名单目录（如聊天附件/外部目录），自动回退到只读预览接口 files:preview
    if (api?.system.preview) {
      try {
        const pr: any = await api.system.preview(filePath);
        if (pr && pr.ok && typeof pr.text === "string") {
          setFileCache((prev) => ({
            ...prev,
            [filePath]: {
              code: pr.text,
              loading: false,
              readOnly: true,
              truncated: !!pr.truncated,
              size: typeof pr.size === "number" ? pr.size : undefined,
            },
          }));
          return;
        }
        if (pr?.isDirectory) {
          setFileCache((prev) => ({
            ...prev,
            [filePath]: { code: "", loading: false, isDirectory: true, error: pr.error },
          }));
          return;
        }
        if (pr?.binary) {
          const extracted = await tryExtractedText(typeof pr.size === "number" ? pr.size : undefined);
          setFileCache((prev) => ({
            ...prev,
            [filePath]: extracted ?? {
              code: "",
              loading: false,
              binary: true,
              size: typeof pr.size === "number" ? pr.size : undefined,
            },
          }));
          return;
        }
        setFileCache((prev) => ({
          ...prev,
          [filePath]: { code: "", loading: false, error: String(pr?.error || readErr || "文件无法读取") },
        }));
        return;
      } catch (e) {
        readErr = formatError(e);
      }
    }

    setFileCache((prev) => ({
      ...prev,
      [filePath]: { code: "", loading: false, error: readErr || "文件无法读取" },
    }));
  }, []);

  // 选中磁盘落盘文件时自动读取真实内容
  useEffect(() => {
    if (current?.filePath && !isDirectMediaLang(current.language) && (current.lazyFile || !current.code)) {
      if (!fileCache[current.filePath]) {
        void loadDiskFile(current.filePath, false, current.textPath);
      }
    }
  }, [current?.id, current?.filePath, current?.textPath, current?.language, current?.lazyFile, current?.code, fileCache, loadDiskFile]);

  const currentKey = current?.id ?? "";
  const diskEntry = current?.filePath ? fileCache[current.filePath] : undefined;
  const isDirectMedia = !!current && isDirectMediaLang(current.language);
  const isSpecialDiskCard = !!(diskEntry?.binary || diskEntry?.isDirectory);
  const baseCode = current
    ? isDirectMedia
      ? current.code
      : current.filePath && (current.lazyFile || !current.code)
      ? (diskEntry?.code ?? current.code)
      : current.code
    : "";
  const effectiveCode = currentKey && editedCodeByKey[currentKey] !== undefined ? editedCodeByKey[currentKey]! : baseCode;
  const isDirty = !!current && currentKey in editedCodeByKey && editedCodeByKey[currentKey] !== baseCode;
  const canVisual = !!current && canVisualPreview(current.language) && !diskEntry?.fromExtractedText;
  const isImage = current?.language === "image";

  // 切换产物时：可视化文档默认「预览」，纯代码文件默认「高亮只读」
  useEffect(() => {
    if (!current) return;
    if (canVisualPreview(current.language)) {
      setViewMode((prev) => (prev === "split" ? "split" : "preview"));
    } else {
      setViewMode("source");
      setCodeEditable(false);
    }
  }, [current?.id]);

  const openPathIntoCanvas = useCallback(
    (fp: string) => {
      if (!fp) return;
      const item = createFileArtifact({ path: fp, id: `local-${fp}`, createdAt: Date.now() });
      setScratchItems((prev) => [item, ...prev.filter((x) => x.filePath !== item.filePath)]);
      setSelectedId(item.id);
      setPickerOpen(false);
      if (!isDirectMediaLang(item.language) && item.filePath) {
        void loadDiskFile(item.filePath, true);
      }
    },
    [loadDiskFile],
  );

  const handleCreateScratch = (kind: keyof typeof CANVAS_SCRATCH_TEMPLATES) => {
    const tpl = CANVAS_SCRATCH_TEMPLATES[kind];
    const item: CanvasArtifact = {
      ...tpl,
      id: `${tpl.id}-${Date.now()}`,
      createdAt: Date.now(),
    };
    setScratchItems((prev) => [item, ...prev]);
    setSelectedId(item.id);
    setViewMode("split");
    setPickerOpen(false);
  };

  const toggleWideFocus = () => {
    if (standalone) return;
    if (wideRestore) {
      setStageWidth(wideRestore.prevWidth);
      if (wideRestore.prevSidebar) setSidebarOpen(true);
      setWideRestore(null);
    } else {
      const targetW =
        typeof window !== "undefined" ? Math.max(680, Math.min(960, Math.round(window.innerWidth * 0.62))) : 780;
      setWideRestore({ prevWidth: stageWidth, prevSidebar: sidebarOpen });
      if (sidebarOpen) setSidebarOpen(false);
      setStageWidth(targetW);
    }
  };

  const handleCopy = async () => {
    if (!current) return;
    await navigator.clipboard?.writeText(effectiveCode).catch(() => getBridge()?.system.copy(effectiveCode));
    setCopied(true);
    pushToast({ tone: "success", title: "已复制内容到剪贴板" });
    setTimeout(() => setCopied(false), 1600);
  };

  const handleSaveToDisk = async () => {
    if (!current?.filePath || saving) return;
    setSaving(true);
    try {
      await getBridge()?.system.writeFile(current.filePath, effectiveCode);
      setFileCache((prev) => ({ ...prev, [current.filePath!]: { code: effectiveCode, loading: false } }));
      setEditedCodeByKey((prev) => {
        const next = { ...prev };
        delete next[currentKey];
        return next;
      });
      pushToast({ tone: "success", title: "已保存到磁盘", detail: current.filePath });
    } catch (e) {
      pushToast({ tone: "error", title: "保存失败", detail: formatError(e) });
    } finally {
      setSaving(false);
    }
  };

  const handleOpenLocalFile = async () => {
    const api = getBridge();
    if (!api?.system.pickFile) return;
    try {
      const picked = await api.system.pickFile({
        title: "选择本地文件在画布打开",
        filters: [
          {
            name: "文档 / 代码 / 媒体",
            extensions: [
              "md", "markdown", "mdx", "html", "htm", "svg", "mmd", "mermaid",
              "json", "csv", "txt", "pdf", "ts", "tsx", "js", "jsx", "css", "py",
              "swift", "go", "rs", "sql", "yaml", "yml", "png", "jpg", "jpeg", "webp",
              "mp4", "mov", "webm", "mp3", "wav", "m4a",
            ],
          },
          { name: "所有文件", extensions: ["*"] },
        ],
      });
      const fp = typeof picked === "string" ? picked : (picked as any)?.path || (picked as any)?.filePath;
      if (fp) openPathIntoCanvas(fp);
    } catch (e) {
      pushToast({ tone: "error", title: "打开本地文件失败", detail: formatError(e) });
    }
  };

  const handleSaveAs = async () => {
    if (!current) return;
    const ext = current.language === "markdown" ? "md" : current.language === "mermaid" ? "mmd" : current.language || "txt";
    const defaultName = `${current.title.replace(/[^\w\u4e00-\u9fa5.-]+/g, "_")}.${ext}`;
    const api = getBridge();
    if (api?.system.pickFile && api?.system.writeFile) {
      try {
        const picked = await api.system.pickFile({
          save: true,
          defaultPath: defaultName,
          title: "另存画布产物",
          filters: [
            { name: `${ext.toUpperCase()} 文件`, extensions: [ext] },
            { name: "所有文件", extensions: ["*"] },
          ],
        });
        const targetPath = typeof picked === "string" ? picked : (picked as any)?.path || (picked as any)?.filePath;
        if (targetPath) {
          await api.system.writeFile(targetPath, effectiveCode);
          pushToast({
            tone: "success",
            title: "已导出画布产物",
            detail: targetPath,
            action: { label: "Finder 查看", onClick: () => void api.system.reveal(targetPath) },
          });
          return;
        }
      } catch (e) {
        pushToast({ tone: "error", title: "另存为失败", detail: formatError(e) });
        return;
      }
    }
    const blob = new Blob([effectiveCode], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = defaultName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveShortcut = () => {
    if (current?.filePath && isDirty && !diskEntry?.readOnly) void handleSaveToDisk();
    else void handleSaveAs();
  };

  const handleRewriteSelection = async (selectedText: string, instruction: string) => {
    if (!current) return;
    const loc = current.filePath ? `（文件：${current.filePath}）` : `（Markdown 文档）`;
    await onSendToBot(
      `【画布文档局部改写 · ${current.title}】${loc}\n目标选中段落：\n> ${selectedText}\n\n改写要求：${instruction}\n请基于上述要求局部改写该段落，并给出更新后的文档内容。`,
    );
  };

  const handleSendCanvasErrors = async (logs: CanvasConsoleLog[]) => {
    if (!current) return;
    const errLines = logs.slice(0, 8).map((l) => `- ${l.message}`).join("\n");
    await onSendToBot(
      `【画布运行报错 · ${current.title}】\n在实时预览中捕获到以下运行错误，请定位原因并给出修复后的完整代码：\n${errLines}`,
    );
  };

  const handleIterateSubmit = async (e?: React.FormEvent, preset?: string) => {
    e?.preventDefault();
    const note = (preset ?? iterateInput).trim();
    if (!note || !current) return;
    setIterateInput("");
    setAiPopOpen(false);
    const loc = current.filePath ? `（文件：${current.filePath}）` : `（${current.language.toUpperCase()} 产物）`;
    const snippet =
      !isDirectMedia && !isSpecialDiskCard && effectiveCode.length <= 2400
        ? `\n\n当前画布内容：\n\`\`\`${current.language}\n${effectiveCode}\n\`\`\``
        : "";
    await onSendToBot(`【画布迭代指令 · ${current.title}】${loc}\n请按以下要求继续优化：\n${note}${snippet}`);
  };

  const handleCanvasDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    try {
      const fp = getBridge()?.files.pathOf(file);
      if (fp) {
        openPathIntoCanvas(fp);
        return;
      }
    } catch { /* fallback below */ }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      if (!text) return;
      const lang = inferLanguageFromPath(file.name);
      const item: CanvasArtifact = {
        id: `drop-${Date.now()}`,
        source: "scratch",
        title: file.name,
        language: lang,
        code: text,
        createdAt: Date.now(),
      };
      setScratchItems((prev) => [item, ...prev]);
      setSelectedId(item.id);
    };
    reader.readAsText(file);
  };

  const sourceBadge = (a: CanvasArtifact) => {
    if (a.language === "image") return { text: "图片", cls: "bg-violet-500/12 text-violet-600 dark:text-violet-400" };
    if (a.language === "pdf") return { text: "PDF", cls: "bg-rose-500/12 text-rose-600 dark:text-rose-400" };
    if (a.language === "video") return { text: "视频", cls: "bg-violet-500/12 text-violet-600 dark:text-violet-400" };
    if (a.language === "audio") return { text: "音频", cls: "bg-sky-500/12 text-sky-600 dark:text-sky-400" };
    if (a.source === "document") return { text: "文档", cls: "bg-sky-500/12 text-sky-600 dark:text-sky-400" };
    if (a.source === "checkpoint") return { text: "文件", cls: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400" };
    if (a.source === "scratch") return { text: "草稿", cls: "bg-amber-500/12 text-amber-600 dark:text-amber-400" };
    return { text: a.language.toUpperCase(), cls: "bg-[var(--accent-soft)] text-[var(--accent)]" };
  };

  if (!current) {
    return (
      <div
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes("Files")) {
            e.preventDefault();
            setDragOver(true);
          }
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleCanvasDrop}
        className={`relative flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-8 text-center transition-colors ${
          dragOver ? "bg-[var(--accent-soft)]/35" : ""
        }`}
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Layers className="h-6 w-6" />
        </div>
        <p className="mt-3 text-sm font-semibold text-[var(--fg-primary)]">实时交互画布</p>
        <p className="mt-1 max-w-xs text-xs leading-relaxed text-[var(--fg-muted)]">
          拖入任意本地 `.md` / `.html` / 图片文件，或直接新建实时草稿，边编辑边看渲染效果。
        </p>
        <div className="mt-5 grid w-full max-w-xs grid-cols-2 gap-2">
          {([
            ["markdown", "新建 Markdown 文档"],
            ["html", "新建 HTML 交互页"],
            ["mermaid", "新建 Mermaid 架构图"],
            ["svg", "新建 SVG 矢量图"],
          ] as const).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => handleCreateScratch(k)}
              className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2 text-[11px] font-medium text-[var(--fg-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => void handleOpenLocalFile()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            打开本地文件
          </button>
          <button
            type="button"
            onClick={() =>
              void onSendToBot("请用单个完整的 HTML 代码块为我生成一个可交互的仪表盘原型，以便我在右侧画布直接预览和调优。")
            }
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            让智能体生成原型
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={handleCanvasDrop}
      className="relative flex min-h-0 flex-1 flex-col"
    >
      {/* 拖拽本地文件直达画布覆盖层 */}
      {dragOver && (
        <div className="pointer-events-none absolute inset-3 z-50 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--bg-canvas)]/90 backdrop-blur-xs">
          <Upload className="h-7 w-7 text-[var(--accent)]" />
          <p className="mt-2 text-xs font-semibold text-[var(--fg-primary)]">松开鼠标在画布中直接打开</p>
        </div>
      )}

      {/* 极简单行画布头栏（强制单行不折行，把 85%+ 面积还给内容） */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-xs">
        {/* 左侧：快速翻页 + 分组产物抽屉触发器 */}
        <div ref={pickerRef} className="relative flex min-w-0 flex-1 items-center gap-1">
          {allArtifacts.length > 1 && (
            <div className="inline-flex shrink-0 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              <button
                type="button"
                onClick={() => stepArtifact(-1)}
                title="上一份产物"
                className="cursor-pointer rounded-l-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => stepArtifact(1)}
                title="下一份产物"
                className="cursor-pointer rounded-r-lg border-l border-[var(--border-subtle)] p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            className="flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-left transition-colors hover:border-[var(--border-strong)]"
          >
            <span className={`shrink-0 rounded px-1.5 py-0.25 font-mono text-[9.5px] font-semibold ${sourceBadge(current).cls}`}>
              {sourceBadge(current).text}
            </span>
            <span className="min-w-0 truncate text-[11.5px] font-medium text-[var(--fg-primary)]" title={current.filePath || current.title}>
              {current.title}
            </span>
            {isDirty && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" title="有未保存的编辑" />}
            {allArtifacts.length > 1 && (
              <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                {currentIdx + 1}/{allArtifacts.length}
              </span>
            )}
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
          </button>

          {/* 精致分组产物抽屉（搜索 + 文档/视图 + 截图缩略图画廊 + 代码文件） */}
          {pickerOpen && (
            <div className="craft-float anim-enter absolute left-0 top-10 z-40 w-[340px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-popover)] shadow-2xl">
              <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] px-2.5 py-2">
                <Search className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                <input
                  autoFocus
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder={`检索 ${allArtifacts.length} 份画布产物或文件…`}
                  className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[var(--fg-muted)]"
                />
                {pickerQuery && (
                  <button type="button" onClick={() => setPickerQuery("")} className="cursor-pointer text-[var(--fg-muted)] hover:text-[var(--fg-primary)]">
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="max-h-80 space-y-2.5 overflow-y-auto p-2">
                {groupedDrawer.total === 0 ? (
                  <div className="py-8 text-center text-xs text-[var(--fg-muted)]">没有匹配的产物</div>
                ) : (
                  <>
                    {groupedDrawer.docs.length > 0 && (
                      <div>
                        <div className="px-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                          文档与实时视图 ({groupedDrawer.docs.length})
                        </div>
                        <div className="space-y-0.5">
                          {groupedDrawer.docs.map((a) => {
                            const active = a.id === current.id;
                            const badge = sourceBadge(a);
                            return (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() => selectArtifactItem(a)}
                                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left text-xs transition-colors ${
                                  active ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-primary)] hover:bg-[var(--bg-elevated)]"
                                }`}
                              >
                                <div className="flex min-w-0 flex-1 items-center gap-2">
                                  <FileText className="h-3.5 w-3.5 shrink-0 opacity-75" />
                                  <span className="min-w-0 truncate">{a.title}</span>
                                </div>
                                <span className={`shrink-0 rounded px-1.5 py-0.25 font-mono text-[9.5px] ${badge.cls}`}>{badge.text}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {groupedDrawer.images.length > 0 && (
                      <div>
                        <div className="px-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                          图片与截图 ({groupedDrawer.images.length})
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {groupedDrawer.images.map((a) => {
                            const active = a.id === current.id;
                            return (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() => selectArtifactItem(a)}
                                className={`group flex cursor-pointer flex-col overflow-hidden rounded-xl border text-left transition-all ${
                                  active
                                    ? "border-[var(--accent)] ring-1 ring-[var(--accent)]/40"
                                    : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                                }`}
                              >
                                <div className="flex h-20 w-full items-center justify-center overflow-hidden bg-[var(--bg-canvas)]">
                                  {a.imageSrc ? (
                                    <img src={a.imageSrc} alt={a.title} className="h-full w-full object-cover transition-transform group-hover:scale-105" />
                                  ) : (
                                    <ImageIcon className="h-5 w-5 text-[var(--fg-muted)]" />
                                  )}
                                </div>
                                <div className="truncate bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--fg-primary)]">
                                  {a.title}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {groupedDrawer.files.length > 0 && (
                      <div>
                        <div className="px-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                          工作区代码文件 ({groupedDrawer.files.length})
                        </div>
                        <div className="space-y-0.5">
                          {groupedDrawer.files.map((a) => {
                            const active = a.id === current.id;
                            return (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() => selectArtifactItem(a)}
                                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left text-[11.5px] transition-colors ${
                                  active ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-primary)] hover:bg-[var(--bg-elevated)]"
                                }`}
                              >
                                <div className="flex min-w-0 flex-1 items-center gap-2 font-mono">
                                  <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                  <span className="min-w-0 truncate">{a.title}</span>
                                </div>
                                {a.diffStats ? (
                                  <span className="shrink-0 font-mono text-[10px] tabular-nums">
                                    <span className="text-emerald-500">+{a.diffStats.added}</span>
                                    {a.diffStats.removed > 0 && <span className="ml-1 text-rose-500">-{a.diffStats.removed}</span>}
                                  </span>
                                ) : (
                                  <span className="shrink-0 font-mono text-[9.5px] uppercase text-[var(--fg-muted)]">{a.language}</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="flex items-center justify-between gap-1 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => void handleOpenLocalFile()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 font-medium text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                >
                  <FolderOpen className="h-3.5 w-3.5" /> 打开本地文件
                </button>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleCreateScratch("markdown")}
                    className="cursor-pointer rounded-lg px-2 py-1 font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    + MD
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCreateScratch("html")}
                    className="cursor-pointer rounded-lg px-2 py-1 font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    + HTML
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 右侧：仅保留最高频 3 个控件（视图切换 / 宽屏专注 / 保存或更多） */}
        <div className="flex shrink-0 items-center gap-1">
          {canVisual && !isDirectMedia && !isSpecialDiskCard ? (
            <div className="inline-flex shrink-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
              <button
                type="button"
                onClick={() => setViewMode("preview")}
                title="沉浸式渲染预览"
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 transition-colors ${
                  viewMode === "preview" ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <Eye className="h-3 w-3" /> 预览
              </button>
              <button
                type="button"
                onClick={() => setViewMode("split")}
                title="实时分屏编辑（宽屏下自动左右并排）"
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 transition-colors ${
                  viewMode === "split" ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <SplitSquareVertical className="h-3 w-3" /> 分屏
              </button>
              <button
                type="button"
                onClick={() => setViewMode("source")}
                title="纯源码编辑"
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 transition-colors ${
                  viewMode === "source" ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <Code2 className="h-3 w-3" /> 源码
              </button>
            </div>
          ) : !isDirectMedia && !isSpecialDiskCard ? (
            <div className="inline-flex shrink-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
              <button
                type="button"
                onClick={() => setCodeEditable(false)}
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 ${
                  !codeEditable ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)]"
                }`}
              >
                <BookOpen className="h-3 w-3" /> 阅读
              </button>
              <button
                type="button"
                onClick={() => setCodeEditable(true)}
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 ${
                  codeEditable ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)]"
                }`}
              >
                <Pencil className="h-3 w-3" /> 编辑
              </button>
            </div>
          ) : null}

          {isDirty && (
            <>
              <button
                type="button"
                onClick={() =>
                  setEditedCodeByKey((prev) => {
                    const next = { ...prev };
                    delete next[currentKey];
                    return next;
                  })
                }
                title="还原修改"
                className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
              >
                <CornerUpLeft className="h-3.5 w-3.5" />
              </button>
              {current.filePath && !isDirectMedia && !diskEntry?.readOnly ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveToDisk()}
                  title="保存回磁盘（⌘S）"
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-[var(--accent)] px-2 py-1 text-[10.5px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  <Save className="h-3 w-3" /> {saving ? "保存中" : "保存"}
                </button>
              ) : !isDirectMedia ? (
                <button
                  type="button"
                  onClick={() => void handleSaveAs()}
                  title="当前为只读副本，另存为新文件（⌘S）"
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-[var(--accent)] px-2 py-1 text-[10.5px] font-medium text-white hover:bg-[var(--accent-hover)]"
                >
                  <Download className="h-3 w-3" /> 另存为
                </button>
              ) : null}
            </>
          )}

          {!standalone && (
            <button
              type="button"
              onClick={toggleWideFocus}
              title={wideRestore ? "还原侧栏宽度" : "宽屏专注模式（适合长文档阅读与左右分屏编辑）"}
              className={`cursor-pointer rounded-lg p-1.5 transition-colors ${
                wideRestore
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              }`}
            >
              {wideRestore ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          )}

          {/* 收纳次级动作到干净的「更多」菜单 */}
          <div ref={moreRef} className="relative">
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              title="更多画布操作（复制、另存为、打开本地文件等）"
              className={`cursor-pointer rounded-lg p-1.5 transition-colors ${
                moreOpen
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
            {moreOpen && (
              <div className="craft-float anim-enter absolute right-0 top-9 z-40 w-44 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-popover)] p-1 text-xs shadow-xl">
                {!isDirectMedia && !isSpecialDiskCard && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      void handleCopy();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5 text-[var(--fg-muted)]" />}
                    <span>复制源码</span>
                  </button>
                )}
                {!isDirectMedia && !isSpecialDiskCard && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      void handleSaveAs();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                  >
                    <Download className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                    <span>另存为文件</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    void handleOpenLocalFile();
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                  <span>打开本地文件…</span>
                </button>
                {current.filePath && (
                  <>
                    <div className="my-1 border-t border-[var(--border-subtle)]" />
                    {!isDirectMedia && (
                      <button
                        type="button"
                        onClick={() => {
                          setMoreOpen(false);
                          void loadDiskFile(current.filePath!, true, current.textPath);
                        }}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                      >
                        <RefreshCw className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                        <span>重新从磁盘读取</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        void getBridge()?.system.openPath(current.filePath!);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                      <span>在默认应用中打开</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        void getBridge()?.system.reveal(current.filePath!);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                      <span>在 Finder 中显示</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 只读提取正文 / 截断预览提示条 */}
      {!diskEntry?.loading && !diskEntry?.error && !isSpecialDiskCard && (diskEntry?.fromExtractedText || diskEntry?.truncated) && current.filePath && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-amber-500/[0.08] px-3 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
          <span className="truncate">
            {diskEntry.fromExtractedText
              ? "当前展示该文档的提取正文预览（只读）"
              : `文件较大（${formatFileSize(diskEntry.size)}），当前展示前 512 KB 预览（只读）`}
          </span>
          <button
            type="button"
            onClick={() => void getBridge()?.system.openPath(current.filePath!)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-amber-500/30 bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <ExternalLink className="h-3 w-3" /> 外部应用查看原文件
          </button>
        </div>
      )}

      {/* 主体沉浸预览 / 实时分屏编辑区 */}
      {diskEntry?.loading ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-[var(--fg-muted)]">
          <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
          <span>正在读取磁盘文件…</span>
        </div>
      ) : isSpecialDiskCard ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-xs text-[var(--fg-muted)]">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            {diskEntry?.isDirectory ? <FolderOpen className="h-6 w-6" /> : <FileText className="h-6 w-6" />}
          </div>
          <p className="mt-3 max-w-sm truncate text-sm font-semibold text-[var(--fg-primary)]" title={current.filePath || current.title}>
            {current.title}
          </p>
          <p className="mt-1 max-w-xs text-[11.5px] leading-relaxed text-[var(--fg-muted)]">
            {diskEntry?.isDirectory
              ? "这是一个本地文件夹，暂不支持直接在画布渲染目录内容。"
              : `此文件为二进制格式（${(current.language || "FILE").toUpperCase()}${
                  formatFileSize(diskEntry?.size ?? current.size) ? ` · ${formatFileSize(diskEntry?.size ?? current.size)}` : ""
                }），暂不支持在画布直接编辑预览。`}
          </p>
          {current.filePath && (
            <p className="mt-2 max-w-sm break-all rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--fg-secondary)]">
              {current.filePath}
            </p>
          )}
          {current.filePath && (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void getBridge()?.system.openPath(current.filePath!)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {diskEntry?.isDirectory ? "在 Finder 中打开文件夹" : "使用系统默认应用打开"}
              </button>
              <button
                type="button"
                onClick={() => void getBridge()?.system.reveal(current.filePath!)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                在 Finder 中定位
              </button>
            </div>
          )}
        </div>
      ) : diskEntry?.error ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-xs text-[var(--fg-muted)]">
          <AlertCircle className="h-6 w-6 text-rose-500" />
          <p className="mt-2 font-medium text-[var(--fg-primary)]">文件读取失败</p>
          <p className="mt-1 max-w-xs break-all font-mono text-[11px]">{diskEntry.error}</p>
          {current.filePath && (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void loadDiskFile(current.filePath!, true, current.textPath)}
                className="cursor-pointer rounded-lg border border-[var(--border-strong)] px-3 py-1 text-[11px] hover:bg-[var(--bg-elevated)]"
              >
                重试读取
              </button>
              <button
                type="button"
                onClick={() => void getBridge()?.system.openPath(current.filePath!)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 text-[11px] text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <ExternalLink className="h-3 w-3" /> 外部打开
              </button>
              <button
                type="button"
                onClick={() => void getBridge()?.system.reveal(current.filePath!)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 text-[11px] text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <FolderOpen className="h-3 w-3" /> Finder 定位
              </button>
            </div>
          )}
        </div>
      ) : (() => {
        const genWidget =
          (current.language === "json" || current.language === "ui-widget" || current.language === "widget") &&
          viewMode !== "source"
            ? parseGenerativeWidget(effectiveCode)
            : null;
        if (genWidget) {
          return (
            <div className="min-h-0 flex-1 overflow-y-auto bg-[var(--bg-canvas)]">
              <GenerativeWidgetHost spec={genWidget} />
            </div>
          );
        }
        return (
          <ArtifactPreview
            artifact={{ ...current, language: diskEntry?.fromExtractedText ? "text" : current.language, code: effectiveCode }}
            mode={canVisual ? viewMode : "source"}
            imageSrc={current.imageSrc}
            filePath={current.filePath}
            editable={canVisual ? !isDirectMedia : codeEditable}
            onChangeCode={(next) => setEditedCodeByKey((prev) => ({ ...prev, [currentKey]: next }))}
            onSaveShortcut={handleSaveShortcut}
            onSendErrorsToBot={(logs) => void handleSendCanvasErrors(logs)}
            onRewriteSelection={(sel, inst) => void handleRewriteSelection(sel, inst)}
          />
        );
      })()}

      {/* 底部停靠「✨ 让 AI 修改」栏（绝不浮在正文上方遮挡内容） */}
      <div ref={aiPopRef} className="relative shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 px-3 py-1.5">
        {aiPopOpen && (
          <div className="craft-float anim-enter absolute bottom-full right-3 z-30 mb-2 w-80 max-w-[calc(100%-1.5rem)] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-popover)] p-2.5 shadow-2xl">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 font-medium text-[var(--fg-primary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
                围绕「<span className="max-w-40 truncate">{current.title}</span>」让 AI 修改
              </span>
              <button
                type="button"
                onClick={() => setAiPopOpen(false)}
                className="cursor-pointer rounded p-0.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mb-2 flex flex-wrap gap-1">
              {(current.language === "markdown"
                ? ["优化结构与排版", "精简为要点版", "补全边界与风险"]
                : current.language === "html"
                ? ["美化视觉与间距", "适配深色模式", "补充交互动效"]
                : ["审查潜在问题", "补充清晰注释", "精简重构实现"]
              ).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => void handleIterateSubmit(undefined, preset)}
                  className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10.5px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  {preset}
                </button>
              ))}
            </div>
            <form onSubmit={(e) => void handleIterateSubmit(e)} className="flex items-center gap-1.5">
              <input
                autoFocus
                value={iterateInput}
                onChange={(e) => setIterateInput(e.target.value)}
                placeholder="描述你希望怎么改，回车发送…"
                className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
              />
              <button
                type="submit"
                disabled={!iterateInput.trim()}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl bg-[var(--accent)] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-40"
              >
                <Send className="h-3 w-3" /> 发送
              </button>
            </form>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--fg-muted)]">
          <span className="truncate font-mono text-[10.5px]">
            {current.filePath ? current.filePath.split(/[\\/]/).slice(-2).join("/") : `${current.language.toUpperCase()} · 画布`}
          </span>
          <button
            type="button"
            onClick={() => setAiPopOpen((v) => !v)}
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-all ${
              aiPopOpen
                ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                : "border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            }`}
          >
            <Sparkles className="h-3 w-3" />
            <span>让 AI 修改</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function LiveStage({ standalone = false }: { standalone?: boolean } = {}) {
  const stageOpen = useAppStore((s) => s.stageOpen);
  const stageTab = useAppStore((s) => s.stageTab);
  const stageWidth = useAppStore((s) => s.stageWidth);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const activeBotId = useAppStore((s) => s.activeBotId);
  const bots = useAppStore((s) => s.bots);
  const messages = useAppStore((s) => s.messages);
  const live = useAppStore((s) => (s.activeSessionId ? s.streaming[s.activeSessionId] : undefined));
  const setStageWidth = useAppStore((s) => s.setStageWidth);
  const openStage = useAppStore((s) => s.openStage);
  const closeStage = useAppStore((s) => s.closeStage);
  const checkpoints = useAppStore((s) => s.checkpoints);
  const undoCheckpoint = useAppStore((s) => s.undoCheckpoint);
  const redoCheckpoint = useAppStore((s) => s.redoCheckpoint);
  const revertHunk = useAppStore((s) => s.revertHunk);
  const undoAllSessionCheckpoints = useAppStore((s) => s.undoAllSessionCheckpoints);
  const setActiveArtifact = useAppStore((s) => s.setActiveArtifact);
  const browserState = useAppStore((s) => s.browserState);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const pushToast = useAppStore((s) => s.pushToast);

  const [diffViewMode, setDiffViewMode] = useState<"unified" | "split">("unified");
  const [diffScope, setDiffScope] = useState<"steps" | "net">("steps");
  const [netRows, setNetRows] = useState<Array<{ path: string; checkpointIds: string[]; existed: boolean; added: number; removed: number; diffLines: string[]; truncated: boolean; editCount: number; latestAt: number }>>([]);
  const [collapsedCps, setCollapsedCps] = useState<Record<string, boolean>>({});
  const [fullDiffs, setFullDiffs] = useState<Record<string, { lines: string[]; truncated: boolean }>>({});
  const [loadingFullId, setLoadingFullId] = useState<string | null>(null);
  const [timelineMode, setTimelineMode] = useState<"trace" | "replay" | "audit">("trace");
  const [auditRows, setAuditRows] = useState<Array<{ botId?: string; action?: string; cap?: string; args?: string; detail?: string; granted?: boolean; createdAt?: number; at?: number }>>([]);
  const [auditFilter, setAuditFilter] = useState<"all" | "bot" | "denied" | "high">("all");
  const [auditQuery, setAuditQuery] = useState("");
  const [traceEvents, setTraceEvents] = useState<InspectorEventRow[]>([]);
  const [diffCommentId, setDiffCommentId] = useState<string | null>(null);
  const [diffCommentText, setDiffCommentText] = useState("");
  const [resizing, setResizing] = useState(false);
  const [pluginPanelCount, setPluginPanelCount] = useState(0);
  const tabBtnRefs = useRef<Partial<Record<StageTab, HTMLButtonElement | null>>>({});

  // 实时同步可用插件舞台面板数量，便于顶部「插件」标签展示角标
  useEffect(() => {
    const api = getBridge();
    if (!api?.plugins?.snapshot) return;
    const syncCount = () => {
      void api.plugins
        .snapshot()
        .then((snap: any) => {
          let n = 0;
          for (const p of snap?.installed ?? []) {
            if (!p.enabled) continue;
            const list =
              Array.isArray(p.registeredPanels) && p.registeredPanels.length > 0
                ? p.registeredPanels
                : p.manifest?.contributes?.panels ?? [];
            n += list.filter((pan: any) => pan?.slot === "stage").length;
          }
          setPluginPanelCount(n);
        })
        .catch(() => {});
    };
    syncCount();
    const off = api.onAppChanged?.((what) => {
      if (what === "plugins") syncCount();
    });
    return () => {
      off?.();
    };
  }, []);

  // 切换标签时平滑滚动确保激活标签完全可见，避免被右侧按钮遮挡裁剪
  useEffect(() => {
    if (!stageOpen && !standalone) return;
    const btn = tabBtnRefs.current[stageTab];
    if (btn && typeof btn.scrollIntoView === "function") {
      btn.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    }
  }, [stageTab, stageOpen, standalone]);

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    setResizing(true);
    const startX = e.clientX;
    const startW = stageWidth;
    const onMove = (ev: MouseEvent) => {
      setStageWidth(startW + (startX - ev.clientX));
    };
    const onUp = () => {
      setResizing(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // 拉取审计与执行轨迹，并订阅实时 inspector:event 推送（不再需要手动点刷新）
  useEffect(() => {
    if (!(stageOpen || standalone) || stageTab !== "timeline") return;
    const api = getBridge();
    if (!api) return;
    void api.audit.list({ limit: 80 }).then((r) => setAuditRows((r as typeof auditRows) ?? [])).catch(() => {});
    if (activeSessionId) {
      void api.inspector.page(activeSessionId, 120).then((r) => setTraceEvents(r?.events ?? [])).catch(() => {});
    } else {
      setTraceEvents([]);
    }
    const off = api.onInspectorEvent?.((ev: any) => {
      if (!ev || (activeSessionId && ev.sessionId && ev.sessionId !== activeSessionId)) return;
      setTraceEvents((prev) => [...prev.slice(-149), ev as InspectorEventRow]);
    });
    return () => {
      off?.();
    };
  }, [stageOpen, standalone, stageTab, activeSessionId]);

  useEffect(() => {
    if ((stageOpen || standalone) && stageTab === "diffs" && diffScope === "net" && activeSessionId) {
      void getBridge()?.checkpoints.netBySession(activeSessionId).then((r) => setNetRows(r ?? [])).catch(() => {});
    }
  }, [stageOpen, standalone, stageTab, diffScope, activeSessionId, checkpoints]);

  // 聚合当前会话全部画布产物（代码块 + 落盘文件 + 会话截图）
  const sessionArtifacts = useMemo(
    () => collectSessionArtifacts(messages, checkpoints, live?.blocks),
    [messages, checkpoints, live?.blocks],
  );

  const botNameMap = useMemo(() => new Map(bots.map((b) => [b.id, b.name])), [bots]);

  const openFileInCanvas = useCallback(
    (filePath: string) => {
      useAppStore.getState().openFileInCanvas({ path: filePath });
    },
    [],
  );

  const jumpToChatMessage = useCallback((msgIdx: number) => {
    const node = document.getElementById(`chat-msg-${msgIdx}`);
    node?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  if (!stageOpen && !standalone) return null;

  const activeCps = checkpoints.filter((c) => !c.undone);
  const totalAdded = activeCps.reduce((n, c) => n + (c.added || 0), 0);
  const totalRemoved = activeCps.reduce((n, c) => n + (c.removed || 0), 0);

  const filteredAudits = auditRows.filter((a) => {
    const highRisk = /secret|delete|purge|webhook|fs:read|bash|shell/i.test(String(a.cap || a.action || ""));
    if (auditFilter === "bot" && activeBotId && a.botId !== activeBotId) return false;
    if (auditFilter === "denied" && a.granted !== false) return false;
    if (auditFilter === "high" && !highRisk) return false;
    const q = auditQuery.trim().toLowerCase();
    if (q) {
      const hay = `${a.action || ""} ${a.cap || ""} ${a.args || ""} ${a.detail || ""} ${botNameMap.get(a.botId || "") || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <aside
      style={standalone ? undefined : { width: `${stageWidth}px` }}
      className={`relative flex h-full flex-col bg-[var(--bg-surface)] ${standalone ? "min-w-0 flex-1" : "shrink-0 border-l border-[var(--border-subtle)]"}`}
    >
      {/* 可拖拽调节宽度的感应分隔条 */}
      {!standalone && (
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="拖动调整右侧舞台宽度"
        onMouseDown={startResize}
        className={`absolute -left-1 top-0 z-20 h-full w-2 cursor-col-resize transition-colors ${
          resizing ? "bg-[var(--accent)]/60" : "hover:bg-[var(--accent)]/35"
        }`}
      />
      )}
      {/* 舞台顶部标签栏（紧凑单行 + 隐藏丑陋滚动条 + 激活态自动滚动居中防遮挡） */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] px-2 titlebar-drag">
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto py-0.5 titlebar-no-drag">
          {TABS.map(({ id, label, tooltip, Icon }) => {
            const active = stageTab === id;
            const badgeCount =
              id === "diffs"
                ? activeCps.length
                : id === "artifact"
                  ? sessionArtifacts.length
                  : id === "plugins"
                    ? pluginPanelCount
                    : 0;
            const showLiveDot = id === "browser" && !!browserState?.open;
            return (
              <button
                key={id}
                ref={(el) => {
                  tabBtnRefs.current[id] = el;
                }}
                type="button"
                title={tooltip}
                onClick={() => openStage(id)}
                className={`relative inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11.5px] font-medium transition-all ${
                  active
                    ? "bg-[var(--bg-elevated)] text-[var(--fg-primary)] shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_2px_8px_-2px_rgba(0,0,0,0.2)] ring-1 ring-[var(--border-strong)]"
                    : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]/65 hover:text-[var(--fg-primary)]"
                }`}
              >
                <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? "text-[var(--accent)]" : ""}`} />
                <span>{label}</span>
                {badgeCount > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums ${
                      active
                        ? id === "diffs"
                          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                          : "bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                    }`}
                  >
                    {badgeCount}
                  </span>
                )}
                {showLiveDot && (
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${browserState?.takeover ? "bg-amber-500 animate-pulse" : "bg-emerald-500"}`} />
                )}
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-0.5 border-l border-[var(--border-subtle)] pl-1 titlebar-no-drag">
          {!standalone && stageTab !== "browser" && stageTab !== "terminal" && (
            <button
              type="button"
              onClick={() =>
                void getBridge()?.extreme.tearOffStage(stageTab, {
                  botId: activeBotId || undefined,
                  sessionId: activeSessionId || undefined,
                })
              }
              title="拆出到独立副屏窗口（支持双屏并行审阅）"
              className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--accent)]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          )}
          {!standalone && (
            <button
              type="button"
              onClick={closeStage}
              title="收起实时舞台"
              aria-label="收起实时舞台"
              className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Tab 1: Diff 审阅 & 时光机 */}
      {stageTab === "diffs" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs">
            <div className="flex shrink-0 items-center gap-2 whitespace-nowrap font-mono">
              <span className="font-semibold text-[var(--fg-primary)]">{activeCps.length} 文件</span>
              <span className="text-emerald-500">+{totalAdded}</span>
              <span className="text-rose-500">-{totalRemoved}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex shrink-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
                <button
                  type="button"
                  onClick={() => setDiffScope("steps")}
                  className={`cursor-pointer whitespace-nowrap rounded px-1.5 py-0.5 ${diffScope === "steps" ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)]"}`}
                >
                  逐次
                </button>
                <button
                  type="button"
                  onClick={() => setDiffScope("net")}
                  title="同一文件多次编辑合并为一份净变更 Diff"
                  className={`cursor-pointer whitespace-nowrap rounded px-1.5 py-0.5 ${diffScope === "net" ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)]"}`}
                >
                  净变更
                </button>
              </div>
              {checkpoints.length > 1 && diffScope === "steps" && (
                <button
                  type="button"
                  onClick={() => {
                    const allCollapsed = checkpoints.every((c) => collapsedCps[c.id]);
                    if (allCollapsed) setCollapsedCps({});
                    else setCollapsedCps(Object.fromEntries(checkpoints.map((c) => [c.id, true])));
                  }}
                  title="全部折叠或展开 Diff 卡片"
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                >
                  {checkpoints.every((c) => collapsedCps[c.id]) ? (
                    <><ChevronsUpDown className="h-3 w-3" /> 展开</>
                  ) : (
                    <><ChevronsDownUp className="h-3 w-3" /> 折叠</>
                  )}
                </button>
              )}
              <div className="inline-flex shrink-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
                <button
                  type="button"
                  onClick={() => setDiffViewMode("unified")}
                  title="单栏 Unified 视图"
                  className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 ${diffViewMode === "unified" ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)]"}`}
                >
                  <AlignJustify className="h-3 w-3" /> 单栏
                </button>
                <button
                  type="button"
                  onClick={() => setDiffViewMode("split")}
                  title="双栏 Split 对比视图"
                  className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 ${diffViewMode === "split" ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)]"}`}
                >
                  <Columns2 className="h-3 w-3" /> 双栏
                </button>
              </div>
              {activeCps.length > 0 && (
                <button
                  type="button"
                  onClick={() => void undoAllSessionCheckpoints()}
                  title="按最新→最旧严格倒序回滚本轮全部改动（含外部修改冲突保护）"
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-rose-600/15 px-2 py-1 text-[10.5px] font-medium text-rose-500 hover:bg-rose-600/25"
                >
                  <RotateCcw className="h-3 w-3" />
                  整轮回滚
                </button>
              )}
            </div>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {diffScope === "net" ? (
              netRows.length === 0 ? (
                <div className="mt-16 text-center text-xs text-[var(--fg-muted)]">当前会话暂无未撤销的有效文件净变更</div>
              ) : (
                netRows.map((nr) => (
                  <div key={nr.path} className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                    <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                      <div className="min-w-0 flex-1 font-mono">
                        <div className="truncate font-medium text-[var(--fg-primary)]" title={nr.path}>
                          {nr.path.split("/").slice(-2).join("/")}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[10px]">
                          <span className="text-emerald-500">+{nr.added}</span>
                          <span className="text-rose-500">-{nr.removed}</span>
                          <span className="rounded bg-[var(--bg-elevated)] px-1 text-[var(--fg-muted)]">合并 {nr.editCount} 次编辑</span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openFileInCanvas(nr.path)}
                          title="在实时画布中打开预览/编辑此文件"
                          className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                        >
                          <Code2 className="h-3 w-3" /> 画布
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await getBridge()?.checkpoints.undoBatch(nr.checkpointIds);
                            await useAppStore.getState().refreshCheckpoints();
                            pushToast({ tone: "success", title: `已将 ${nr.path.split("/").pop()} 完整回滚至最初状态` });
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-[var(--border-strong)] px-2 py-1 text-[11px] hover:bg-[var(--bg-elevated)]"
                        >
                          <Undo2 className="h-3 w-3" /> 回滚此文件
                        </button>
                      </div>
                    </div>
                    {nr.diffLines.length > 0 && (
                      <DiffViewer
                        filePath={nr.path}
                        lines={nr.diffLines}
                        viewMode={diffViewMode}
                        onInlineComment={async (lineNo, lineText, noteText) => {
                          const loc = lineNo ? `${nr.path}:L${lineNo}` : nr.path;
                          await sendMessage(`【行内 Diff 批注 · ${loc}】\n目标代码行：\`${lineText.trim()}\`\n请按以下审阅意见修改：\n${noteText}`);
                        }}
                      />
                    )}
                  </div>
                ))
              )
            ) : checkpoints.length === 0 ? (
              <div className="mt-16 text-center text-xs text-[var(--fg-muted)]">
                当前会话暂无文件改动快照。<br />当 Bot 使用 <code>fs.write</code> / <code>fs.edit</code> 改仓时，这里会自动呈现红绿 Diff。
              </div>
            ) : (
              checkpoints.map((cp) => {
                const isCollapsed = !!collapsedCps[cp.id];
                const expanded = fullDiffs[cp.id];
                const displayLines = expanded ? expanded.lines : cp.diffLines;
                const isTruncated = expanded ? expanded.truncated : !!cp.truncated;
                return (
                <div key={cp.id} className={`overflow-hidden rounded-xl border bg-[var(--bg-surface)] ${cp.undone ? "border-[var(--border-subtle)] opacity-75" : "border-[var(--border-subtle)]"}`}>
                  <div className="space-y-1.5 px-3 py-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setCollapsedCps((prev) => ({ ...prev, [cp.id]: !prev[cp.id] }))}
                      className="flex w-full min-w-0 cursor-pointer items-center gap-1.5 text-left font-mono"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                      )}
                      <span className="min-w-0 flex-1 truncate font-medium text-[var(--fg-primary)]" title={cp.path}>
                        {cp.path.split("/").slice(-2).join("/")}
                      </span>
                      {cp.undone && (
                        <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-sans text-[10px] text-[var(--fg-muted)]">
                          已撤销
                        </span>
                      )}
                    </button>
                    <div className="flex flex-wrap items-center justify-between gap-1.5 pl-5">
                      <div className="flex items-center gap-2 font-mono text-[10px]">
                        <span className="text-emerald-500">+{cp.added}</span>
                        <span className="text-rose-500">-{cp.removed}</span>
                        <span className="text-[var(--fg-muted)]">{cp.existed ? "修改" : "新建"}</span>
                        {cp.createdAt && (
                          <span className="text-[var(--fg-muted)]/80">
                            {new Date(cp.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openFileInCanvas(cp.path)}
                        title="在实时画布中打开预览或编辑此文件"
                        className="cursor-pointer rounded-md p-1 text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                      >
                        <Code2 className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void getBridge()?.system.openPath(cp.path)}
                        title="在默认编辑器中打开此文件"
                        className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void getBridge()?.system.reveal(cp.path)}
                        title="在 Finder 中定位"
                        className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                      >
                        <FolderOpen className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void getBridge()?.system.copy(cp.path);
                          pushToast({ tone: "success", title: "已复制文件路径", detail: cp.path });
                        }}
                        title="复制完整路径"
                        className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDiffCommentId(diffCommentId === cp.id ? null : cp.id)}
                        title="写文件级审阅批注并打回让 Bot 修改"
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                      >
                        <MessageSquarePlus className="h-3 w-3" />
                        批注
                      </button>
                      {cp.undone ? (
                        <button
                          type="button"
                          onClick={() => void redoCheckpoint(cp.id)}
                          title="无损重做，重新应用此次改动"
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400"
                        >
                          <Redo2 className="h-3 w-3" />
                          重做
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void undoCheckpoint(cp.id)}
                          title={cp.existed ? "撤销并恢复原文件内容（撤销后可重做）" : "撤销新建并删除该文件（撤销后可重做）"}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] px-2 py-1 text-[11px] hover:bg-[var(--bg-elevated)]"
                        >
                          <Undo2 className="h-3 w-3" />
                          撤销
                        </button>
                      )}
                      </div>
                    </div>
                  </div>
                  {diffCommentId === cp.id && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!diffCommentText.trim()) return;
                        const text = `【Diff 审阅批注 · ${cp.path}】\n请按以下审阅意见修改这个文件：\n${diffCommentText.trim()}`;
                        setDiffCommentText("");
                        setDiffCommentId(null);
                        await sendMessage(text);
                      }}
                      className="flex gap-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
                    >
                      <input
                        autoFocus
                        value={diffCommentText}
                        onChange={(e) => setDiffCommentText(e.target.value)}
                        placeholder="写一条修改意见，回车直接打回给 Bot…"
                        className="min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] outline-none focus:border-[var(--accent)]"
                      />
                      <button type="submit" className="cursor-pointer rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white">
                        返工
                      </button>
                    </form>
                  )}
                  {!isCollapsed && displayLines?.length > 0 && (
                    <>
                      <DiffViewer
                        filePath={cp.path}
                        lines={displayLines}
                        viewMode={diffViewMode}
                        onRevertHunk={!cp.undone ? async (hIdx) => {
                          await revertHunk(cp.id, hIdx);
                          setFullDiffs((prev) => {
                            const next = { ...prev };
                            delete next[cp.id];
                            return next;
                          });
                        } : undefined}
                        onInlineComment={async (lineNo, lineText, noteText) => {
                          const loc = lineNo ? `${cp.path}:L${lineNo}` : cp.path;
                          const prompt = `【行内 Diff 批注 · ${loc}】\n目标代码行：\`${lineText.trim()}\`\n请按以下审阅意见修改：\n${noteText}`;
                          if (activeBotId) {
                            void getBridge()?.extreme.evolveRecord({
                              botId: activeBotId,
                              kind: "diff_rework",
                              note: noteText,
                              path: cp.path,
                            });
                          }
                          await sendMessage(prompt);
                          pushToast({ tone: "info", title: `已发送行内返工批注（${loc.split("/").pop()}）` });
                        }}
                      />
                      {isTruncated && !expanded && (
                        <button
                          type="button"
                          disabled={loadingFullId === cp.id}
                          onClick={async () => {
                            setLoadingFullId(cp.id);
                            try {
                              const res = await getBridge()?.checkpoints.detail(cp.id);
                              if (res?.ok && Array.isArray(res.diffLines)) {
                                setFullDiffs((prev) => ({
                                  ...prev,
                                  [cp.id]: { lines: res.diffLines!, truncated: !!res.truncated },
                                }));
                              }
                            } finally {
                              setLoadingFullId(null);
                            }
                          }}
                          className="w-full cursor-pointer border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 py-1.5 text-center text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]/50 disabled:opacity-50"
                        >
                          {loadingFullId === cp.id ? "加载完整 Diff 中…" : `展开完整 Diff（共 +${cp.added} / -${cp.removed} 行）`}
                        </button>
                      )}
                    </>
                  )}
                </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Tab 2: 活体浏览器 */}
      {stageTab === "browser" && <BrowserStageTab />}

      {stageTab === "terminal" && <TerminalStageTab />}

      {stageTab === "plugins" && <PluginStageTab />}

      {/* Tab 3: Artifact 实时预览与编辑画布（打通代码块 + 落盘文件 + 截图） */}
      {stageTab === "artifact" && (
        <CanvasStageTab
          sessionArtifacts={sessionArtifacts}
          onSendToBot={async (prompt) => {
            await sendMessage(prompt);
          }}
          standalone={standalone}
        />
      )}

      {/* Tab 4: 行动时间轴（轮次瀑布流 + 安全审计） */}
      {stageTab === "timeline" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs">
            <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
              <button
                type="button"
                onClick={() => setTimelineMode("trace")}
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-0.5 font-medium transition-all ${timelineMode === "trace" ? "bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--border-strong)]/60" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"}`}
              >
                <Activity className="h-3 w-3" /> 执行瀑布流
              </button>
              <button
                type="button"
                onClick={() => setTimelineMode("replay")}
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-0.5 font-medium transition-all ${timelineMode === "replay" ? "bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--border-strong)]/60" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"}`}
              >
                <Play className="h-3 w-3" /> 黑匣子回放
              </button>
              <button
                type="button"
                onClick={() => setTimelineMode("audit")}
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-0.5 font-medium transition-all ${timelineMode === "audit" ? "bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--border-strong)]/60" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"}`}
              >
                <ShieldCheck className="h-3 w-3" /> 安全审计 ({auditRows.length})
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                void getBridge()?.audit.list({ limit: 80 }).then((r) => setAuditRows((r as typeof auditRows) ?? [])).catch(() => {});
                if (activeSessionId) {
                  void getBridge()?.inspector.page(activeSessionId, 120).then((r) => setTraceEvents(r?.events ?? [])).catch(() => {});
                }
              }}
              className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              title="刷新轨迹与审计"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
          {timelineMode === "replay" ? (
            <div className="min-h-0 flex-1 overflow-hidden">
              <TimeTravelReplayPanel />
            </div>
          ) : (
          <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
            {timelineMode === "trace" ? (
              <RunTraceWaterfall
                events={traceEvents}
                onOpenDiff={() => openStage("diffs")}
                onOpenFileInCanvas={openFileInCanvas}
                onJumpMessage={jumpToChatMessage}
              />
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[10.5px]">
                    {([
                      ["all", "全部"],
                      ["bot", "当前智能体"],
                      ["denied", "仅拦截"],
                      ["high", "高风险"],
                    ] as const).map(([f, lbl]) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setAuditFilter(f)}
                        className={`cursor-pointer whitespace-nowrap rounded-md px-2 py-0.5 ${
                          auditFilter === f ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)]"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <div className="flex min-w-32 flex-1 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px]">
                    <Search className="h-3 w-3 shrink-0 text-[var(--fg-muted)]" />
                    <input
                      value={auditQuery}
                      onChange={(e) => setAuditQuery(e.target.value)}
                      placeholder="筛选动作/命令…"
                      className="min-w-0 flex-1 bg-transparent text-[11px] outline-none placeholder:text-[var(--fg-muted)]"
                    />
                  </div>
                </div>

                {filteredAudits.length === 0 ? (
                  <div className="mt-14 text-center text-xs text-[var(--fg-muted)]">当前筛选条件下暂无安全审计记录</div>
                ) : (
                  filteredAudits.map((a, idx) => {
                    const highRisk = /secret|delete|purge|webhook|fs:read|bash|shell/i.test(String(a.cap || a.action || ""));
                    const ts = a.createdAt ?? a.at;
                    const botLabel = a.botId ? botNameMap.get(a.botId) || a.botId : "";
                    return (
                      <div key={idx} className="flex items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs">
                        {a.granted === false ? (
                          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                        ) : highRisk ? (
                          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                        ) : (
                          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono font-medium text-[var(--fg-primary)]">{a.action || a.cap}</span>
                            <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${a.granted ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-rose-500/15 text-rose-500"}`}>
                              {a.granted ? "已放行" : "已拦截"}
                            </span>
                          </div>
                          <div className="mt-0.5 break-all font-mono text-[11px] text-[var(--fg-muted)]">{a.args || a.detail || a.cap}</div>
                          {(botLabel || ts) && (
                            <div className="mt-1 flex items-center gap-2 text-[10px] text-[var(--fg-muted)]/80">
                              {botLabel && (
                                <span className="inline-flex items-center gap-0.5">
                                  <Cpu className="h-2.5 w-2.5" /> {botLabel}
                                </span>
                              )}
                              {ts && (
                                <span className="font-mono tabular-nums">
                                  {new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </>
            )}
          </div>
          )}
        </div>
      )}
    </aside>
  );
}
