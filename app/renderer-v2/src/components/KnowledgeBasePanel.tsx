import React, { useCallback, useEffect, useState } from "react";
import {
  BookOpen,
  FilePlus2,
  FileText,
  FolderOpen,
  FolderPlus,
  Loader2,
  MessageSquarePlus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  ExternalLink,
  Upload,
} from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";

interface KbSourceRow {
  id: string;
  name: string;
  path: string;
  kind?: "folder" | "file";
  projectId?: string;
  fileCount: number;
  chunkCount: number;
  extCounts?: Record<string, number>;
  watching?: boolean;
  indexedAt: number;
}

interface KbHitRow {
  folderId: string;
  folderName: string;
  path: string;
  relPath: string;
  startLine: number;
  endLine: number;
  score: number;
  matchMode?: "hybrid" | "bm25" | "semantic";
  snippet: string;
}

interface ProjectRow {
  id: string;
  name: string;
}

interface KbSemanticStatus {
  enabled: boolean;
  embedderId: string | null;
  vectorizedChunks: number;
  totalChunks: number;
}

const MATCH_BADGE: Record<string, { label: string; cls: string }> = {
  hybrid: { label: "BM25 + 语义融合", cls: "border-emerald-500/35 bg-emerald-500/12 text-emerald-400" },
  semantic: { label: "语义向量召回", cls: "border-violet-500/35 bg-violet-500/12 text-violet-300" },
  bm25: { label: "BM25 词法命中", cls: "border-sky-500/30 bg-sky-500/10 text-sky-300" },
};

function formatTimeShort(ts?: number): string {
  if (!ts) return "未索引";
  return new Date(ts).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}

export function KnowledgeBasePanel() {
  const pushToast = useAppStore((s) => s.pushToast);
  const setSpace = useAppStore((s) => s.setSpace);

  const [sources, setSources] = useState<KbSourceRow[]>([]);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [semStatus, setSemStatus] = useState<KbSemanticStatus | null>(null);
  const [query, setQuery] = useState("");
  const [filterSourceId, setFilterSourceId] = useState("");
  const [filterProjectId, setFilterProjectId] = useState("");
  const [hits, setHits] = useState<KbHitRow[]>([]);
  const [searched, setSearched] = useState(false);
  const [searching, setSearching] = useState(false);
  const [indexingId, setIndexingId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const load = useCallback(async () => {
    const api = getBridge();
    if (!api) return;
    const [list, st, projs] = await Promise.all([
      api.kb.list().catch(() => []) as Promise<KbSourceRow[]>,
      api.kb.status().catch(() => null) as Promise<KbSemanticStatus | null>,
      api.projects?.list?.().catch(() => []) as Promise<ProjectRow[]>,
    ]);
    setSources(Array.isArray(list) ? list : []);
    setSemStatus(st);
    setProjects(Array.isArray(projs) ? projs : []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAddFolder = async () => {
    const api = getBridge();
    if (!api) return;
    const picked = await api.kb.pickFolder();
    if (!picked) return;
    setIndexingId("__new__");
    try {
      const added = (await api.kb.addFolder(picked, filterProjectId ? { projectId: filterProjectId } : undefined)) as KbSourceRow;
      await load();
      pushToast({
        tone: "success",
        title: `已索引目录「${added?.name || picked}」`,
        detail: `${added?.fileCount ?? 0} 个文件 · ${added?.chunkCount ?? 0} 个检索片段`,
      });
    } catch (e) {
      pushToast({ tone: "error", title: "添加目录失败", detail: formatError(e) });
    } finally {
      setIndexingId(null);
    }
  };

  const handleAddFiles = async () => {
    const api = getBridge();
    if (!api) return;
    const files = await api.kb.pickFiles();
    if (!files?.length) return;
    setIndexingId("__new__");
    try {
      let okCount = 0;
      for (const fp of files) {
        await api.kb.addFile(fp, filterProjectId ? { projectId: filterProjectId } : undefined);
        okCount++;
      }
      await load();
      pushToast({ tone: "success", title: `已导入并索引 ${okCount} 个本地文件` });
    } catch (e) {
      pushToast({ tone: "error", title: "添加文件失败", detail: formatError(e) });
    } finally {
      setIndexingId(null);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const api = getBridge();
    if (!api) return;
    const dropped = Array.from(e.dataTransfer.files || []);
    if (!dropped.length) return;
    setIndexingId("__new__");
    let count = 0;
    try {
      for (const f of dropped) {
        const p = api.files.pathOf(f);
        if (!p) continue;
        await api.kb.addFolder(p, filterProjectId ? { projectId: filterProjectId } : undefined);
        count++;
      }
      await load();
      if (count > 0) {
        pushToast({ tone: "success", title: `已拖入并索引 ${count} 项本地资料` });
      }
    } catch (err) {
      pushToast({ tone: "error", title: "拖入索引失败", detail: formatError(err) });
    } finally {
      setIndexingId(null);
    }
  };

  const handleReindex = async (id?: string) => {
    setIndexingId(id || "__all__");
    try {
      await getBridge()?.kb.reindex(id);
      await load();
      pushToast({ tone: "success", title: id ? "已完成增量重索引" : "全量知识库重索引完成" });
    } catch (e) {
      pushToast({ tone: "error", title: "重索引失败", detail: formatError(e) });
    } finally {
      setIndexingId(null);
    }
  };

  const runSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) {
      setHits([]);
      setSearched(false);
      return;
    }
    setSearching(true);
    setSearched(true);
    try {
      const res = (await getBridge()?.kb.search(query.trim(), {
        limit: 12,
        folderId: filterSourceId || undefined,
        projectId: filterProjectId || undefined,
      })) as KbHitRow[];
      setHits(Array.isArray(res) ? res : []);
      await load(); // 刷新向量化片段计数
    } catch (err) {
      pushToast({ tone: "error", title: "知识库检索失败", detail: formatError(err) });
    } finally {
      setSearching(false);
    }
  };

  const askWithHit = (h: KbHitRow) => {
    const prompt = `请参考本地知识库片段 [${h.relPath}:L${h.startLine}-L${h.endLine}]（路径：${h.path}）：\n\n\`\`\`\n${h.snippet.slice(0, 600)}\n\`\`\`\n\n请基于以上内容帮我分析：`;
    try {
      sessionStorage.setItem("harness_prefill_prompt", prompt);
    } catch {}
    setSpace("chat");
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("harness:prefill-composer", { detail: prompt }));
    }, 80);
    pushToast({ tone: "info", title: "已带入知识库引用到对话输入框" });
  };

  const visibleSources = sources.filter((s) => !filterProjectId || s.projectId === filterProjectId);
  const totalFiles = sources.reduce((sum, s) => sum + (s.fileCount || 0), 0);
  const totalChunks = sources.reduce((sum, s) => sum + (s.chunkCount || 0), 0);

  return (
    <div
      className="space-y-4"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => void handleDrop(e)}
    >
      {/* 顶部标题与引擎状态 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-[var(--fg-primary)]">本地知识库（混合语义 + BM25 索引）</h2>
            {semStatus?.enabled ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-0.5 font-mono text-[10.5px] text-emerald-400">
                <Sparkles className="h-3 w-3" />
                BM25 + 语义向量已联动（{semStatus.vectorizedChunks}/{semStatus.totalChunks} 片）
              </span>
            ) : (
              <span className="rounded-full bg-[var(--bg-elevated)] px-2.5 py-0.5 font-mono text-[10.5px] text-[var(--fg-muted)]">
                BM25 倒排模式（开启语义向量可升级混合召回）
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
            原生 PDFKit 提取中文 PDF、Word/Markdown/代码全本地增量索引；支持拖拽文件夹或单文件直接入库，对话自动按需召回。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {sources.length > 0 && (
            <button
              type="button"
              disabled={indexingId !== null}
              onClick={() => void handleReindex()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--fg-primary)] disabled:opacity-45"
            >
              {indexingId === "__all__" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              全量重索引
            </button>
          )}
          <button
            type="button"
            disabled={indexingId !== null}
            onClick={() => void handleAddFiles()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            添加单文件
          </button>
          <button
            type="button"
            disabled={indexingId !== null}
            onClick={() => void handleAddFolder()}
            className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-semibold disabled:opacity-45"
          >
            {indexingId === "__new__" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderPlus className="h-3.5 w-3.5" />}
            添加目录
          </button>
        </div>
      </div>

      {/* 拖拽提示高亮条 */}
      {dragOver && (
        <div className="flex items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--accent-soft)] py-5 text-xs font-medium text-[var(--accent)]">
          <Upload className="h-4 w-4" />
          松开鼠标立即将文件夹或 PDF / Word / Markdown 文件加入本地知识库
        </div>
      )}

      {/* 检索栏 + 源/项目筛选 */}
      <form onSubmit={(e) => void runSearch(e)} className="flex flex-wrap gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--fg-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入关键词或自然语言问题（如：用户身份鉴权流程、合同违约条款）…"
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] py-2 pl-8 pr-3 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
          />
        </div>
        {sources.length > 0 && (
          <select
            value={filterSourceId}
            onChange={(e) => setFilterSourceId(e.target.value)}
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--fg-secondary)] outline-none"
          >
            <option value="">全部知识源 ({sources.length})</option>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        )}
        {projects.length > 0 && (
          <select
            value={filterProjectId}
            onChange={(e) => setFilterProjectId(e.target.value)}
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--fg-secondary)] outline-none"
          >
            <option value="">全部项目空间</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>项目：{p.name}</option>
            ))}
          </select>
        )}
        <button
          type="submit"
          disabled={searching}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
        >
          {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
          混合检索
        </button>
      </form>

      {/* 搜索命中结果区（可点击打开源文件、定位 Finder、一键带去对话提问） */}
      {searched && (
        <div className="craft-card space-y-2.5 rounded-2xl p-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--fg-primary)]">
              检索结果（{hits.length} 条命中）
            </span>
            <button
              type="button"
              onClick={() => {
                setHits([]);
                setSearched(false);
                setQuery("");
              }}
              className="cursor-pointer text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
            >
              清空结果
            </button>
          </div>
          {hits.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-5 text-center text-xs text-[var(--fg-muted)]">
              未找到匹配片段。请确认对应目录或 PDF 已加入下方知识源列表。
            </div>
          ) : (
            <div className="space-y-2">
              {hits.map((h, i) => {
                const badge = MATCH_BADGE[h.matchMode || "bm25"] || MATCH_BADGE.bm25!;
                return (
                  <div key={`${h.folderId}-${h.relPath}-${h.startLine}-${i}`} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void getBridge()?.kb.openFile(h.path, false)}
                          title="点击用默认应用打开源文件"
                          className="inline-flex min-w-0 cursor-pointer items-center gap-1 font-mono text-[11.5px] font-medium text-[var(--accent)] hover:underline"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                          <span className="truncate">{h.relPath}:L{h.startLine}-{h.endLine}</span>
                        </button>
                        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] ${badge.cls}`}>
                          {badge.label}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)]">
                          score {h.score}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void getBridge()?.kb.openFile(h.path, true)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
                        >
                          <FolderOpen className="h-3 w-3" />
                          Finder
                        </button>
                        <button
                          type="button"
                          onClick={() => askWithHit(h)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-1 text-[10.5px] font-medium text-[var(--accent)] hover:opacity-90"
                        >
                          <MessageSquarePlus className="h-3 w-3" />
                          带此引用去提问
                        </button>
                      </div>
                    </div>
                    <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--bg-surface)]/65 p-2 font-mono text-[11px] leading-relaxed text-[var(--fg-secondary)]">
                      {h.snippet}
                    </pre>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 知识源统计与卡片列表 */}
      <div className="space-y-2.5">
        {sources.length > 0 && (
          <div className="flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
            <span>已接入 {sources.length} 个知识源 · 共 {totalFiles} 个文件 / {totalChunks} 个切片</span>
            <span>支持从 Finder 直接拖拽文件夹或 PDF / Word / MD 到此处入库</span>
          </div>
        )}

        {visibleSources.length === 0 ? (
          <div className="craft-card flex flex-col items-center rounded-2xl px-6 py-10 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <BookOpen className="h-5 w-5" />
            </div>
            <p className="mt-3 text-xs font-semibold text-[var(--fg-primary)]">
              将文档目录、代码仓库或单个 PDF / Word 合同接入本地知识库
            </p>
            <p className="mt-1 max-w-lg text-[11px] leading-relaxed text-[var(--fg-muted)]">
              纯本地增量倒排 + 语义向量混合召回，数据永不离机；支持 macOS 原生 PDFKit 解析中文 PDF、文档改动 1.5 秒自动增量重索引。可直接拖拽文件到此区域。
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => void handleAddFolder()}
                className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
              >
                <FolderPlus className="h-3.5 w-3.5" /> 选择本地文件夹
              </button>
              <button
                type="button"
                onClick={() => void handleAddFiles()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
              >
                <FilePlus2 className="h-3.5 w-3.5" /> 添加单个 PDF / Word / MD
              </button>
            </div>
          </div>
        ) : (
          visibleSources.map((f) => {
            const topExts = Object.entries(f.extCounts || {})
              .sort((a, b) => b[1] - a[1])
              .slice(0, 4);
            return (
              <div
                key={f.id}
                className="craft-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {f.kind === "file" ? (
                      <FileText className="h-4 w-4 shrink-0 text-amber-400" />
                    ) : (
                      <FolderOpen className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                    )}
                    <span className="font-semibold text-[var(--fg-primary)]">{f.name}</span>
                    {f.watching && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] text-emerald-400">
                        <Radio className="h-2.5 w-2.5" /> 自动监听
                      </span>
                    )}
                    {topExts.map(([ext, cnt]) => (
                      <span key={ext} className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
                        {ext} ×{cnt}
                      </span>
                    ))}
                  </div>
                  <div className="mt-1 truncate font-mono text-[11px] text-[var(--fg-muted)]">
                    {f.path} · {f.fileCount} 文件 / {f.chunkCount} 切片 · 更新于 {formatTimeShort(f.indexedAt)}
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {projects.length > 0 && (
                    <select
                      value={f.projectId || ""}
                      onChange={async (e) => {
                        await getBridge()?.kb.updateFolder(f.id, { projectId: e.target.value || null });
                        await load();
                        pushToast({ tone: "success", title: "已更新知识源归属项目" });
                      }}
                      title="绑定到特定项目空间（留空则全队会话可召回）"
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] outline-none"
                    >
                      <option value="">全局可用</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>仅项目：{p.name}</option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => void getBridge()?.kb.openFile(f.path, true)}
                    className="cursor-pointer rounded-lg border border-[var(--border-subtle)] p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                    title="在 Finder 中显示"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={indexingId === f.id}
                    onClick={() => void handleReindex(f.id)}
                    className="cursor-pointer rounded-lg border border-[var(--border-subtle)] p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] disabled:opacity-45"
                    title="增量重新索引"
                  >
                    {indexingId === f.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await getBridge()?.kb.removeFolder(f.id);
                      await load();
                      pushToast({ tone: "info", title: `已移除知识源「${f.name}」` });
                    }}
                    className="cursor-pointer rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/10"
                    title="从知识库移除（不删除原文件）"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
