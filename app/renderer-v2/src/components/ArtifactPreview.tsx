import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Download,
  ArrowUpDown,
  Monitor,
  Tablet,
  Smartphone,
  RotateCw,
  Bug,
  Search,
  Maximize2,
  FolderOpen,
  ExternalLink,
  ChevronsDownUp,
  ChevronsUpDown,
  Sparkles,
  X,
  ListTree,
  Printer,
  FileDown,
  Wand2,
  Send,
  CheckSquare,
  FileText,
  Film,
  Volume2,
} from "lucide-react";
import { useAppStore, type ArtifactItem } from "../store/appStore";
import { normalizeLocalFilePath, toFileUrl } from "../lib/canvasArtifacts";
import { parseMermaidDiagram } from "../lib/mermaidLite";
import { highlightRawCode } from "../lib/highlight";
import {
  buildStandaloneMarkdownHtml,
  computeMarkdownStats,
  extractMarkdownHeadings,
  renderMarkdownSegmentHtml,
  splitMarkdownSegments,
} from "../lib/markdownCanvas";
import { getBridge } from "../lib/bridge";

export type ArtifactViewMode = "preview" | "split" | "source";
export type HtmlViewport = "desktop" | "tablet" | "mobile";

export interface CanvasConsoleLog {
  id: number;
  level: "error" | "warn" | "log";
  message: string;
  at: number;
}

const CANVAS_BRIDGE_SCRIPT = `<script>
(function(){
  if (window.__harnessCanvasBridge) return;
  window.__harnessCanvasBridge = true;
  function send(level, parts) {
    try {
      var msg = parts.map(function(p){
        if (p instanceof Error) return p.stack || p.message;
        if (typeof p === 'object') { try { return JSON.stringify(p); } catch(_) { return String(p); } }
        return String(p);
      }).join(' ');
      window.parent.postMessage({ __harnessCanvasLog: true, level: level, message: msg.slice(0, 600) }, '*');
    } catch (_) {}
  }
  window.addEventListener('error', function(e){
    send('error', [e.message + (e.lineno ? ' (L' + e.lineno + ')' : '')]);
  });
  window.addEventListener('unhandledrejection', function(e){
    send('error', ['UnhandledRejection:', e.reason]);
  });
  var origErr = console.error;
  console.error = function(){ send('error', Array.prototype.slice.call(arguments)); return origErr.apply(console, arguments); };
  var origWarn = console.warn;
  console.warn = function(){ send('warn', Array.prototype.slice.call(arguments)); return origWarn.apply(console, arguments); };
})();
</script>`;

function injectCanvasBridge(html: string): string {
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}\n${CANVAS_BRIDGE_SCRIPT}`);
  }
  if (/<html[^>]*>/i.test(html)) {
    return html.replace(/<html[^>]*>/i, (m) => `${m}\n<head>${CANVAS_BRIDGE_SCRIPT}</head>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8">${CANVAS_BRIDGE_SCRIPT}</head><body>${html}</body></html>`;
}

function JsonNode({
  name,
  value,
  depth,
  forceExpand,
  query,
}: {
  name?: string;
  value: unknown;
  depth: number;
  forceExpand: boolean | null;
  query: string;
}) {
  const [open, setOpen] = useState(depth < 2);
  useEffect(() => {
    if (forceExpand !== null) setOpen(forceExpand);
  }, [forceExpand]);

  const q = query.trim().toLowerCase();
  const isMatch =
    q.length > 0 &&
    ((name !== undefined && name.toLowerCase().includes(q)) ||
      (value !== null && typeof value !== "object" && String(value).toLowerCase().includes(q)));

  if (value === null) {
    return (
      <div className={`font-mono text-[11.5px] leading-6 ${isMatch ? "rounded bg-amber-400/25 px-1" : ""}`}>
        {name !== undefined && <span className="syn-type">"{name}"</span>}
        {name !== undefined && <span className="text-[var(--fg-muted)]">: </span>}
        <span className="syn-kw">null</span>
      </div>
    );
  }
  if (typeof value !== "object") {
    const cls = typeof value === "string" ? "syn-str" : typeof value === "number" ? "syn-num" : "syn-kw";
    return (
      <div className={`font-mono text-[11.5px] leading-6 ${isMatch ? "rounded bg-amber-400/25 px-1" : ""}`}>
        {name !== undefined && <span className="syn-type">"{name}"</span>}
        {name !== undefined && <span className="text-[var(--fg-muted)]">: </span>}
        <span className={cls}>{typeof value === "string" ? JSON.stringify(value) : String(value)}</span>
      </div>
    );
  }
  const isArr = Array.isArray(value);
  const entries = isArr ? value.map((v, i) => [String(i), v] as const) : Object.entries(value as Record<string, unknown>);

  return (
    <div className="font-mono text-[11.5px] leading-6">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex cursor-pointer items-center gap-1 rounded px-0.5 hover:bg-[var(--bg-elevated)] ${isMatch ? "bg-amber-400/25" : ""}`}
      >
        {open ? <ChevronDown className="h-3 w-3 text-[var(--fg-muted)]" /> : <ChevronRight className="h-3 w-3 text-[var(--fg-muted)]" />}
        {name !== undefined && <span className="syn-type">"{name}"</span>}
        {name !== undefined && <span className="text-[var(--fg-muted)]">: </span>}
        <span className="text-[var(--fg-muted)]">{isArr ? `[${entries.length}]` : `{${entries.length}}`}</span>
      </button>
      {open && (
        <div className="ml-4 border-l border-[var(--border-subtle)] pl-2.5">
          {entries.map(([k, v]) => (
            <JsonNode key={k} name={isArr ? undefined : k} value={v} depth={depth + 1} forceExpand={forceExpand} query={query} />
          ))}
        </div>
      )}
    </div>
  );
}

function JsonTreePreview({ code }: { code: string }) {
  const [query, setQuery] = useState("");
  const [forceExpand, setForceExpand] = useState<boolean | null>(null);
  const parsed = useMemo(() => {
    try {
      return { ok: true as const, data: JSON.parse(code), error: "" };
    } catch (e) {
      return { ok: false as const, data: null, error: e instanceof Error ? e.message : "JSON 解析失败" };
    }
  }, [code]);

  if (!parsed.ok) {
    return (
      <div className="flex flex-1 flex-col bg-[var(--bg-canvas)] p-4">
        <div className="mb-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-500">
          JSON 语法校验未通过：{parsed.error}
        </div>
        <pre className="flex-1 overflow-auto font-mono text-xs leading-relaxed text-[var(--fg-primary)]">{code}</pre>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-canvas)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1">
          <Search className="h-3 w-3 shrink-0 text-[var(--fg-muted)]" />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (e.target.value.trim()) setForceExpand(true);
            }}
            placeholder="高亮检索键名或值…"
            className="min-w-0 flex-1 bg-transparent text-[11px] outline-none placeholder:text-[var(--fg-muted)]"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} className="cursor-pointer text-[var(--fg-muted)] hover:text-[var(--fg-primary)]">
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setForceExpand(true)}
            title="展开全部节点"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
          >
            <ChevronsUpDown className="h-3 w-3" /> 展开
          </button>
          <button
            type="button"
            onClick={() => setForceExpand(false)}
            title="折叠全部节点"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
          >
            <ChevronsDownUp className="h-3 w-3" /> 折叠
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-auto p-4">
        <JsonNode value={parsed.data} depth={0} forceExpand={forceExpand} query={query} />
      </div>
    </div>
  );
}

function CsvTablePreview({ code, title }: { code: string; title: string }) {
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [filterText, setFilterText] = useState("");

  const parsed = useMemo(() => {
    const lines = code.trim().split(/\r?\n/).filter(Boolean);
    if (!lines.length) return null;
    const splitRow = (line: string) => {
      const cells: string[] = [];
      let cur = "";
      let inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i]!;
        if (ch === '"') {
          if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
          else inQ = !inQ;
        } else if (ch === "," && !inQ) {
          cells.push(cur.trim());
          cur = "";
        } else {
          cur += ch;
        }
      }
      cells.push(cur.trim());
      return cells;
    };
    const headers = splitRow(lines[0]!);
    const rows = lines.slice(1).map(splitRow);
    return { headers, rows };
  }, [code]);

  const filteredSortedRows = useMemo(() => {
    if (!parsed) return [];
    const q = filterText.trim().toLowerCase();
    const base = q
      ? parsed.rows.filter((r) => r.some((cell) => cell.toLowerCase().includes(q)))
      : parsed.rows;
    if (sortCol === null) return base;
    return [...base].sort((a, b) => {
      const va = a[sortCol] ?? "";
      const vb = b[sortCol] ?? "";
      const na = Number(va);
      const nb = Number(vb);
      const cmp =
        !Number.isNaN(na) && !Number.isNaN(nb) && va !== "" && vb !== ""
          ? na - nb
          : va.localeCompare(vb, "zh-CN");
      return sortAsc ? cmp : -cmp;
    });
  }, [parsed, sortCol, sortAsc, filterText]);

  if (!parsed) return null;

  const downloadCsv = () => {
    const blob = new Blob([code], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.replace(/[^\w\u4e00-\u9fa5-]+/g, "_") || "table"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px] text-[var(--fg-muted)]">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5">
          <Search className="h-3 w-3 shrink-0" />
          <input
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="筛选表格行…"
            className="min-w-0 flex-1 bg-transparent text-[11px] text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)]"
          />
        </div>
        <span className="shrink-0 font-mono text-[10.5px] tabular-nums">
          {filteredSortedRows.length}/{parsed.rows.length} 行 × {parsed.headers.length} 列
        </span>
        <button
          type="button"
          onClick={downloadCsv}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
        >
          <Download className="h-3 w-3" /> CSV
        </button>
      </div>
      <div className="flex-1 overflow-auto p-3">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr>
              {parsed.headers.map((h, i) => (
                <th
                  key={i}
                  onClick={() => {
                    if (sortCol === i) setSortAsc((v) => !v);
                    else { setSortCol(i); setSortAsc(true); }
                  }}
                  className="sticky top-0 cursor-pointer whitespace-nowrap border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-semibold hover:text-[var(--accent)]"
                >
                  <span className="inline-flex items-center gap-1">
                    {h}
                    <ArrowUpDown className={`h-3 w-3 ${sortCol === i ? "text-[var(--accent)]" : "opacity-45"}`} />
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filteredSortedRows.slice(0, 300).map((r, ri) => (
              <tr key={ri} className="hover:bg-[var(--bg-surface)]">
                {parsed.headers.map((_, ci) => (
                  <td key={ci} className="border border-[var(--border-subtle)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--fg-secondary)]">
                    {r[ci] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MermaidDiagramPreview({ code }: { code: string }) {
  const fallbackDiagram = useMemo(() => parseMermaidDiagram(code), [code]);
  const [scale, setScale] = useState(1);
  const [renderedSvg, setRenderedSvg] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const svgWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    setRenderError(null);
    const trimmed = code.trim();
    if (!trimmed) {
      setRenderedSvg(null);
      return;
    }
    void (async () => {
      try {
        const mod = await import("mermaid");
        const mermaid = mod.default;
        const isDark = typeof document !== "undefined" && document.documentElement.classList.contains("dark");
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: isDark ? "dark" : "default",
          fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif",
        });
        const id = `harness-mm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        const { svg } = await mermaid.render(id, trimmed);
        if (alive) {
          setRenderedSvg(svg);
          setRenderError(null);
        }
      } catch (e) {
        if (alive) {
          setRenderedSvg(null);
          setRenderError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    return () => { alive = false; };
  }, [code]);

  if (!renderedSvg && !fallbackDiagram) {
    return (
      <div className="flex-1 overflow-auto bg-[var(--bg-canvas)] p-4">
        <div className="mb-2 text-[11px] text-[var(--fg-muted)]">
          Mermaid 渲染失败{renderError ? `（${renderError.slice(0, 120)}）` : ""}，已展示源码：
        </div>
        <pre className="font-mono text-xs leading-relaxed text-[var(--fg-primary)]">{code}</pre>
      </div>
    );
  }

  const downloadSvg = () => {
    const svgText = renderedSvg || svgWrapRef.current?.querySelector("svg")?.outerHTML;
    if (!svgText) return;
    const blob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "diagram.svg";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-canvas)]">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px] text-[var(--fg-muted)]">
        <span className="truncate">
          {renderedSvg
            ? "Mermaid 实时图表"
            : fallbackDiagram?.kind === "flowchart"
            ? "Mermaid 流程架构图（离线降级）"
            : "Mermaid 时序交互图（离线降级）"}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={() => setScale((s) => Math.max(0.4, Number((s - 0.15).toFixed(2))))} className="cursor-pointer rounded p-1 hover:bg-[var(--bg-elevated)]">
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={() => setScale(1)} title="重置为 100%" className="cursor-pointer rounded px-1 font-mono text-[10px] hover:bg-[var(--bg-elevated)]">
            {Math.round(scale * 100)}%
          </button>
          <button type="button" onClick={() => setScale((s) => Math.min(2.0, Number((s + 0.15).toFixed(2))))} className="cursor-pointer rounded p-1 hover:bg-[var(--bg-elevated)]">
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={downloadSvg} title="导出 SVG" className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]">
            <Download className="h-3 w-3" /> SVG
          </button>
        </div>
      </div>

      <div
        className="flex-1 overflow-auto p-4"
        style={{
          backgroundImage: "radial-gradient(var(--border-subtle) 1px, transparent 1px)",
          backgroundSize: "16px 16px",
        }}
      >
        <div ref={svgWrapRef} style={{ transform: `scale(${scale})`, transformOrigin: "0 0" }} className="inline-block">
          {renderedSvg ? (
            <div dangerouslySetInnerHTML={{ __html: renderedSvg }} />
          ) : fallbackDiagram?.kind === "flowchart" ? (
            <svg width={fallbackDiagram.width} height={fallbackDiagram.height} className="block overflow-visible">
              <defs>
                <marker id="mm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--accent)" />
                </marker>
              </defs>
              {fallbackDiagram.edges.map((e, i) => (
                <g key={i}>
                  <path
                    d={e.path}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth="1.75"
                    strokeDasharray={e.dashed ? "5 4" : undefined}
                    markerEnd="url(#mm-arrow)"
                    opacity={0.85}
                  />
                  {e.label && (
                    <g transform={`translate(${e.labelX}, ${e.labelY})`}>
                      <rect x={-e.label.length * 4 - 6} y={-10} width={e.label.length * 8 + 12} height={16} rx={6} fill="var(--bg-surface)" stroke="var(--border-subtle)" />
                      <text textAnchor="middle" y={1} fontSize="10" fill="var(--fg-secondary)">{e.label}</text>
                    </g>
                  )}
                </g>
              ))}
              {fallbackDiagram.nodes.map((n) => (
                <g key={n.id} transform={`translate(${n.x}, ${n.y})`}>
                  {n.shape === "diamond" ? (
                    <polygon
                      points={`${n.width / 2},0 ${n.width},${n.height / 2} ${n.width / 2},${n.height} 0,${n.height / 2}`}
                      fill="var(--bg-surface)"
                      stroke="var(--accent)"
                      strokeWidth="1.5"
                    />
                  ) : (
                    <rect
                      width={n.width}
                      height={n.height}
                      rx={n.shape === "pill" ? 24 : n.shape === "round" ? 14 : 8}
                      fill="var(--bg-surface)"
                      stroke="var(--border-strong)"
                      strokeWidth="1.4"
                    />
                  )}
                  <text x={n.width / 2} y={n.height / 2 + 4} textAnchor="middle" fontSize="11.5" fontWeight="600" fill="var(--fg-primary)">
                    {n.label.length > 16 ? `${n.label.slice(0, 15)}…` : n.label}
                  </text>
                </g>
              ))}
            </svg>
          ) : fallbackDiagram ? (
            <svg width={fallbackDiagram.width} height={fallbackDiagram.height} className="block overflow-visible">
              <defs>
                <marker id="seq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--accent)" />
                </marker>
              </defs>
              {fallbackDiagram.participants.map((p) => (
                <g key={p.id}>
                  <line x1={p.x} y1={52} x2={p.x} y2={fallbackDiagram.height - 20} stroke="var(--border-strong)" strokeDasharray="4 4" />
                  <rect x={p.x - 56} y={18} width={112} height={34} rx={10} fill="var(--bg-surface)" stroke="var(--accent)" strokeWidth="1.4" />
                  <text x={p.x} y={39} textAnchor="middle" fontSize="11.5" fontWeight="600" fill="var(--fg-primary)">
                    {p.label.slice(0, 12)}
                  </text>
                </g>
              ))}
              {fallbackDiagram.messages.map((m, i) => {
                const midX = (m.fromX + m.toX) / 2;
                return (
                  <g key={i}>
                    <line
                      x1={m.fromX}
                      y1={m.y}
                      x2={m.toX}
                      y2={m.y}
                      stroke="var(--accent)"
                      strokeWidth="1.7"
                      strokeDasharray={m.dashed ? "5 4" : undefined}
                      markerEnd="url(#seq-arrow)"
                    />
                    <text x={midX} y={m.y - 7} textAnchor="middle" fontSize="10.5" fill="var(--fg-secondary)">
                      {m.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function SvgCanvasPreview({ code, title }: { code: string; title: string }) {
  const [scale, setScale] = useState(1);
  const [bg, setBg] = useState<"checker" | "light" | "dark">("checker");

  const downloadSvg = () => {
    const blob = new Blob([code], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.replace(/[^\w\u4e00-\u9fa5-]+/g, "_") || "graphic"}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const bgStyle: React.CSSProperties =
    bg === "checker"
      ? {
          backgroundImage:
            "linear-gradient(45deg, rgba(128,128,128,0.12) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.12) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.12) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.12) 75%)",
          backgroundSize: "16px 16px",
          backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
        }
      : bg === "dark"
      ? { backgroundColor: "#0f172a" }
      : { backgroundColor: "#ffffff" };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[11px] text-[var(--fg-muted)]">
        <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10px]">
          {([["checker", "棋盘"], ["light", "浅底"], ["dark", "深底"]] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setBg(id)}
              className={`cursor-pointer rounded px-1.5 py-0.5 ${bg === id ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : ""}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => setScale((s) => Math.max(0.4, Number((s - 0.2).toFixed(2))))} className="cursor-pointer rounded p-1 hover:bg-[var(--bg-elevated)]">
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={() => setScale(1)} className="cursor-pointer rounded px-1 font-mono text-[10px] hover:bg-[var(--bg-elevated)]">
            {Math.round(scale * 100)}%
          </button>
          <button type="button" onClick={() => setScale((s) => Math.min(2.5, Number((s + 0.2).toFixed(2))))} className="cursor-pointer rounded p-1 hover:bg-[var(--bg-elevated)]">
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={downloadSvg} className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]">
            <Download className="h-3 w-3" /> SVG
          </button>
        </div>
      </div>
      <div className="flex flex-1 items-center justify-center overflow-auto p-4" style={bgStyle}>
        <div style={{ transform: `scale(${scale})`, transformOrigin: "center" }} className="transition-transform">
          <iframe
            title={title}
            sandbox="allow-scripts"
            srcDoc={`<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:transparent">${code}</body></html>`}
            className="h-[360px] w-[420px] max-w-full border-0 bg-transparent"
          />
        </div>
      </div>
    </div>
  );
}

function ImageCanvasPreview({ src, title, filePath }: { src: string; title: string; filePath?: string }) {
  const [scale, setScale] = useState<number | "fit">("fit");
  const [bg, setBg] = useState<"checker" | "light" | "dark">("checker");
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);

  const bgStyle: React.CSSProperties =
    bg === "checker"
      ? {
          backgroundImage:
            "linear-gradient(45deg, rgba(128,128,128,0.12) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.12) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.12) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.12) 75%)",
          backgroundSize: "16px 16px",
          backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
        }
      : bg === "dark"
      ? { backgroundColor: "#0b0d12" }
      : { backgroundColor: "#ffffff" };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[11px] text-[var(--fg-muted)]">
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10px]">
            {([["checker", "棋盘"], ["light", "浅底"], ["dark", "深底"]] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setBg(id)}
                className={`cursor-pointer rounded px-1.5 py-0.5 ${bg === id ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : ""}`}
              >
                {label}
              </button>
            ))}
          </div>
          {dims && <span className="font-mono text-[10px] tabular-nums">{dims.w}×{dims.h}</span>}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setScale((s) => (s === "fit" ? 0.75 : Math.max(0.25, Number((s - 0.25).toFixed(2)))))}
            className="cursor-pointer rounded p-1 hover:bg-[var(--bg-elevated)]"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setScale((s) => (s === "fit" ? 1 : "fit"))}
            className="cursor-pointer rounded px-1.5 py-0.5 font-mono text-[10px] hover:bg-[var(--bg-elevated)]"
            title="在适应窗口与 1:1 原始像素间切换"
          >
            {scale === "fit" ? "适应" : `${Math.round(scale * 100)}%`}
          </button>
          <button
            type="button"
            onClick={() => setScale((s) => (s === "fit" ? 1.25 : Math.min(3, Number((s + 0.25).toFixed(2)))))}
            className="cursor-pointer rounded p-1 hover:bg-[var(--bg-elevated)]"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          {filePath && (
            <>
              <button
                type="button"
                onClick={() => void getBridge()?.system.reveal(filePath)}
                title="在 Finder 中显示"
                className="cursor-pointer rounded p-1 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void getBridge()?.system.openPath(filePath)}
                title="在默认应用中打开"
                className="cursor-pointer rounded p-1 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      </div>
      <div className="flex flex-1 items-center justify-center overflow-auto p-4" style={bgStyle}>
        <img
          src={src}
          alt={title}
          onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          style={scale === "fit" ? undefined : { width: dims ? `${dims.w * scale}px` : undefined, maxWidth: "none" }}
          className={
            scale === "fit"
              ? "max-h-full max-w-full rounded-xl object-contain shadow-md"
              : "rounded-xl shadow-md"
          }
        />
      </div>
    </div>
  );
}

function HtmlSandboxPreview({
  title,
  code,
  onSendErrorsToBot,
}: {
  title: string;
  code: string;
  onSendErrorsToBot?: (logs: CanvasConsoleLog[]) => void;
}) {
  const [viewport, setViewport] = useState<HtmlViewport>("desktop");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [logs, setLogs] = useState<CanvasConsoleLog[]>([]);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const logSeqRef = useRef(0);

  // 每次源码或重新加载时清空旧控制台日志
  useEffect(() => {
    setLogs([]);
  }, [code, reloadNonce]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const d = e.data;
      if (!d || typeof d !== "object" || !d.__harnessCanvasLog) return;
      const level: "error" | "warn" | "log" = d.level === "error" ? "error" : d.level === "warn" ? "warn" : "log";
      setLogs((prev) => [...prev.slice(-39), { id: ++logSeqRef.current, level, message: String(d.message ?? ""), at: Date.now() }]);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  const srcDoc = useMemo(() => injectCanvasBridge(code), [code]);
  const errorCount = logs.filter((l) => l.level === "error").length;

  const frameWidth = viewport === "mobile" ? "390px" : viewport === "tablet" ? "768px" : "100%";

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-canvas)]">
      {/* HTML 沙箱专属控制条：视口切换 + 刷新 + 报错面板 */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px] text-[var(--fg-muted)]">
        <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
          {([
            ["desktop", "桌面", Monitor],
            ["tablet", "平板", Tablet],
            ["mobile", "手机", Smartphone],
          ] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setViewport(id)}
              title={`${label}视口`}
              className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 transition-colors ${
                viewport === id ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "hover:text-[var(--fg-primary)]"
              }`}
            >
              <Icon className="h-3 w-3" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setConsoleOpen((v) => !v)}
            title="展开/收起画布运行控制台"
            className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
              errorCount > 0
                ? "bg-rose-500/15 text-rose-500 hover:bg-rose-500/25"
                : consoleOpen
                ? "bg-[var(--bg-elevated)] text-[var(--fg-primary)]"
                : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
            }`}
          >
            <Bug className="h-3 w-3" />
            <span>控制台{logs.length > 0 ? ` (${logs.length})` : ""}</span>
          </button>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            title="重新渲染沙箱"
            className="cursor-pointer rounded-md p-1 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* iframe 渲染舞台 */}
      <div
        className={`flex min-h-0 flex-1 justify-center overflow-auto ${
          viewport === "desktop" ? "" : "p-4"
        }`}
        style={
          viewport === "desktop"
            ? undefined
            : {
                backgroundImage: "radial-gradient(var(--border-subtle) 1px, transparent 1px)",
                backgroundSize: "14px 14px",
              }
        }
      >
        <iframe
          key={reloadNonce}
          title={title}
          sandbox="allow-scripts allow-forms allow-modals"
          srcDoc={srcDoc}
          style={{ width: frameWidth, maxWidth: "100%" }}
          className={`h-full border-0 bg-white ${
            viewport === "desktop"
              ? "flex-1"
              : "rounded-2xl border border-[var(--border-strong)] shadow-lg"
          }`}
        />
      </div>

      {/* 运行时 Console & Error 抽屉 */}
      {(consoleOpen || errorCount > 0) && (
        <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px]">
            <span className={errorCount > 0 ? "font-medium text-rose-500" : "text-[var(--fg-muted)]"}>
              {errorCount > 0 ? `捕获 ${errorCount} 条运行报错` : `画布控制台 (${logs.length})`}
            </span>
            <div className="flex items-center gap-1.5">
              {errorCount > 0 && onSendErrorsToBot && (
                <button
                  type="button"
                  onClick={() => onSendErrorsToBot(logs.filter((l) => l.level === "error"))}
                  className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md bg-rose-500 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-rose-600"
                >
                  <Sparkles className="h-3 w-3" /> 让智能体修复报错
                </button>
              )}
              {logs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLogs([])}
                  className="cursor-pointer text-[10.5px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                >
                  清空
                </button>
              )}
              <button
                type="button"
                onClick={() => setConsoleOpen(false)}
                className="cursor-pointer rounded p-0.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
          {consoleOpen && (
            <div className="max-h-32 space-y-1 overflow-y-auto border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-[10.5px]">
              {logs.length === 0 ? (
                <div className="text-[var(--fg-muted)]">暂无控制台输出。</div>
              ) : (
                logs.map((l) => (
                  <div
                    key={l.id}
                    className={`break-all rounded px-1.5 py-0.5 ${
                      l.level === "error"
                        ? "bg-rose-500/10 text-rose-500"
                        : l.level === "warn"
                        ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                        : "text-[var(--fg-secondary)]"
                    }`}
                  >
                    [{l.level.toUpperCase()}] {l.message}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function PdfCanvasPreview({ src, title, filePath }: { src: string; title: string; filePath?: string }) {
  const safeSrc = src || (filePath ? toFileUrl(filePath) : "");
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-canvas)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px] text-[var(--fg-muted)]">
        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
          <FileText className="h-3.5 w-3.5 shrink-0 text-rose-500" />
          <span className="truncate font-medium text-[var(--fg-secondary)]">PDF 文档预览</span>
        </span>
        {filePath && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => void getBridge()?.system.reveal(filePath)}
              title="在 Finder 中显示"
              className="cursor-pointer rounded p-1 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void getBridge()?.system.openPath(filePath)}
              title="在默认应用中打开"
              className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>外部打开</span>
            </button>
          </div>
        )}
      </div>
      <iframe
        src={safeSrc}
        title={title}
        className="min-h-0 w-full flex-1 border-0 bg-white"
      />
    </div>
  );
}

function VideoCanvasPreview({ src, title, filePath }: { src: string; title: string; filePath?: string }) {
  const safeSrc = src || (filePath ? toFileUrl(filePath) : "");
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-canvas)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px] text-[var(--fg-muted)]">
        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
          <Film className="h-3.5 w-3.5 shrink-0 text-violet-500" />
          <span className="truncate font-medium text-[var(--fg-secondary)]">{title}</span>
        </span>
        {filePath && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => void getBridge()?.system.reveal(filePath)}
              title="在 Finder 中显示"
              className="cursor-pointer rounded p-1 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void getBridge()?.system.openPath(filePath)}
              title="在默认应用中打开"
              className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>外部打开</span>
            </button>
          </div>
        )}
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-black/90 p-4">
        <video
          controls
          preload="metadata"
          src={safeSrc}
          className="max-h-full max-w-full rounded-xl shadow-2xl"
        />
      </div>
    </div>
  );
}

function AudioCanvasPreview({ src, title, filePath }: { src: string; title: string; filePath?: string }) {
  const safeSrc = src || (filePath ? toFileUrl(filePath) : "");
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center bg-[var(--bg-canvas)] p-6">
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-sm">
        <div className="mb-3 flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Volume2 className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-semibold text-[var(--fg-primary)]" title={filePath || title}>
              {title}
            </div>
            {filePath && (
              <div className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--fg-muted)]" title={filePath}>
                {filePath}
              </div>
            )}
          </div>
        </div>
        <audio controls preload="metadata" src={safeSrc} className="w-full" />
        {filePath && (
          <div className="mt-4 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => void getBridge()?.system.reveal(filePath)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Finder 定位
            </button>
            <button
              type="button"
              onClick={() => void getBridge()?.system.openPath(filePath)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              外部应用打开
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function canVisualPreview(lang: string): boolean {
  return ["html", "htm", "svg", "mermaid", "mmd", "json", "csv", "markdown", "md", "image", "pdf", "video", "audio"].includes(
    lang.toLowerCase(),
  );
}

function CodeEditorPane({
  code,
  lang,
  editable,
  onChange,
  onSaveShortcut,
}: {
  code: string;
  lang: string;
  editable?: boolean;
  onChange?: (next: string) => void;
  onSaveShortcut?: () => void;
}) {
  const highlightedSource = useMemo(() => highlightRawCode(code, lang), [code, lang]);
  const lineCount = useMemo(() => code.split("\n").length, [code]);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const isMd = lang === "markdown" || lang === "md";

  const insertMdSnippet = (prefix: string, suffix = "", placeholder = "") => {
    const ta = taRef.current;
    if (!ta || !onChange) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const selected = code.slice(start, end) || placeholder;
    const next = `${code.slice(0, start)}${prefix}${selected}${suffix}${code.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      ta.focus();
      const cursorStart = start + prefix.length;
      ta.selectionStart = cursorStart;
      ta.selectionEnd = cursorStart + selected.length;
    });
  };

  if (editable && onChange) {
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-canvas)]">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 px-3 py-1 text-[10.5px] text-[var(--fg-muted)]">
          {isMd ? (
            <div className="flex items-center gap-1 overflow-x-auto">
              {[
                ["H2", "\n## ", "", "章节标题"],
                ["粗体", "**", "**", "重点内容"],
                ["列表", "\n- ", "", "列表项"],
                ["待办", "\n- [ ] ", "", "待办事项"],
                ["代码", "\n```\n", "\n```\n", "code"],
                ["表格", "\n| 列1 | 列2 |\n| --- | --- |\n| ", " | 值2 |\n", "值1"],
              ].map(([label, pre, suf, ph]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => insertMdSnippet(pre, suf, ph)}
                  className="shrink-0 cursor-pointer whitespace-nowrap rounded px-1.5 py-0.5 font-medium text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <span className="font-mono text-[10px] uppercase">{lang} 编辑中 · ⌘S 保存</span>
          )}
          <span className="shrink-0 font-mono text-[10px] tabular-nums">{lineCount} 行</span>
        </div>
        <textarea
          ref={taRef}
          value={code}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
              e.preventDefault();
              onSaveShortcut?.();
              return;
            }
            if (e.key === "Tab") {
              e.preventDefault();
              const target = e.currentTarget;
              const start = target.selectionStart;
              const end = target.selectionEnd;
              const next = `${code.slice(0, start)}  ${code.slice(end)}`;
              onChange(next);
              requestAnimationFrame(() => {
                target.selectionStart = target.selectionEnd = start + 2;
              });
            }
          }}
          className="min-h-0 flex-1 resize-none overflow-auto bg-[var(--bg-canvas)] p-4 font-mono text-xs leading-relaxed text-[var(--fg-primary)] outline-none"
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-auto bg-[var(--bg-canvas)]">
      <div className="select-none border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 px-2.5 py-3.5 text-right font-mono text-[10.5px] leading-relaxed text-[var(--fg-muted)]/65 tabular-nums">
        {Array.from({ length: lineCount }, (_, i) => (
          <div key={i}>{i + 1}</div>
        ))}
      </div>
      <pre className="min-w-0 flex-1 overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-[var(--fg-primary)]">
        <code dangerouslySetInnerHTML={{ __html: highlightedSource }} />
      </pre>
    </div>
  );
}

function MarkdownDocumentPreview({
  title,
  code,
  onRewriteSelection,
}: {
  title: string;
  code: string;
  onRewriteSelection?: (selectedText: string, instruction: string) => void;
}) {
  const headings = useMemo(() => extractMarkdownHeadings(code), [code]);
  const stats = useMemo(() => computeMarkdownStats(code), [code]);
  const segments = useMemo(() => splitMarkdownSegments(code), [code]);

  const [tocOpen, setTocOpen] = useState(false);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [selectionPop, setSelectionPop] = useState<{ text: string; top: number; left: number } | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customNote, setCustomNote] = useState("");

  const hostRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const articleRef = useRef<HTMLDivElement | null>(null);
  const tocRef = useRef<HTMLDivElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  // 点击外部或按 Esc 自动收起大纲浮层与划词浮条
  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (tocOpen && tocRef.current && !tocRef.current.contains(t)) setTocOpen(false);
      if (selectionPop && popRef.current && !popRef.current.contains(t)) {
        // 允许重新在正文内拖选，mousedown 时先收起旧浮条，mouseup 会重新计算新位置
        setSelectionPop(null);
        setCustomOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setTocOpen(false);
        setSelectionPop(null);
        setCustomOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [tocOpen, selectionPop]);

  const handleJumpHeading = (id: string) => {
    setActiveHeadingId(id);
    const el = scrollRef.current?.querySelector(`#${id}`) as HTMLElement | null;
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.classList.add("md-heading-flash");
      setTimeout(() => el.classList.remove("md-heading-flash"), 1400);
    }
    setTocOpen(false);
  };

  const captureSelection = () => {
    if (!onRewriteSelection) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelectionPop(null);
      setCustomOpen(false);
      return;
    }
    const anchor = sel.anchorNode;
    if (!anchor || !articleRef.current?.contains(anchor)) return;
    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (text.length < 4) {
      setSelectionPop(null);
      return;
    }
    const hostRect = hostRef.current?.getBoundingClientRect();
    const rangeRect = sel.getRangeAt(0).getBoundingClientRect();
    if (!hostRect || (rangeRect.width === 0 && rangeRect.height === 0)) return;
    // 相对画布容器精确定位，0px 推动文档，且自动防出界
    const rawTop = rangeRect.top - hostRect.top - 44;
    const top = rawTop < 10 ? Math.min(hostRect.height - 96, rangeRect.bottom - hostRect.top + 8) : rawTop;
    const centerLeft = rangeRect.left - hostRect.left + rangeRect.width / 2;
    const left = Math.max(12, Math.min(hostRect.width - 280, centerLeft - 135));
    setSelectionPop({ text: text.slice(0, 600), top: Math.max(10, top), left });
    setCustomOpen(false);
  };

  const handleArticleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement | null;
    const copyBtn = el?.closest?.("button[data-copy-code]") as HTMLButtonElement | null;
    if (copyBtn) {
      e.preventDefault();
      e.stopPropagation();
      const raw = copyBtn.closest(".code-block-wrap")?.querySelector("pre code")?.textContent ?? "";
      if (raw) {
        void navigator.clipboard?.writeText(raw).catch(() => getBridge()?.system.copy(raw));
        const prev = copyBtn.textContent;
        copyBtn.textContent = "已复制";
        setTimeout(() => {
          copyBtn.textContent = prev || "复制";
        }, 1500);
      }
      return;
    }
    const toggleBtn = el?.closest?.("button[data-toggle-code]") as HTMLButtonElement | null;
    if (toggleBtn) {
      e.preventDefault();
      e.stopPropagation();
      const wrap = toggleBtn.closest(".code-block-wrap");
      if (wrap) {
        const collapsed = wrap.classList.toggle("code-collapsed");
        const lines = toggleBtn.dataset.lines || "";
        toggleBtn.textContent = collapsed ? `展开全部 (${lines} 行)` : "收起";
      }
      return;
    }
    const canvasBtn = el?.closest?.("button[data-open-canvas]") as HTMLButtonElement | null;
    if (canvasBtn) {
      e.preventDefault();
      e.stopPropagation();
      const raw = canvasBtn.closest(".code-block-wrap")?.querySelector("pre code")?.textContent ?? "";
      const lang = (canvasBtn.dataset.lang || "text").toLowerCase();
      if (raw.trim()) {
        useAppStore.getState().setActiveArtifact({
          id: `md-sub-${lang}-${raw.length}-${Date.now()}`,
          title: `${title} · ${lang.toUpperCase()} 片段`,
          language: lang,
          code: raw,
          source: "codeblock",
        });
      }
      return;
    }
    const appRef = el?.closest?.("a.app-ref-pill") as HTMLAnchorElement | null;
    if (appRef && appRef.dataset.refType === "file" && appRef.dataset.refId) {
      e.preventDefault();
      const targetPath = normalizeLocalFilePath(appRef.dataset.refId);
      if (targetPath) useAppStore.getState().openFileInCanvas({ path: targetPath });
      return;
    }
    const fileLink = el?.closest?.('a[href^="file://"]') as HTMLAnchorElement | null;
    if (fileLink) {
      const href = fileLink.getAttribute("href") || "";
      const targetPath = normalizeLocalFilePath(href);
      if (targetPath) {
        e.preventDefault();
        useAppStore.getState().openFileInCanvas({ path: targetPath });
      }
    }
  };

  const exportHtml = () => {
    const html = buildStandaloneMarkdownHtml(title, code);
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.replace(/[^\w\u4e00-\u9fa5.-]+/g, "_") || "document"}.html`;
    a.click();
    URL.revokeObjectURL(url);
    setTocOpen(false);
  };

  const printAsPdf = () => {
    const html = buildStandaloneMarkdownHtml(title, code);
    const frame = document.createElement("iframe");
    frame.style.position = "fixed";
    frame.style.right = "0";
    frame.style.bottom = "0";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
      setTimeout(() => {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
        setTimeout(() => frame.remove(), 1200);
      }, 150);
    } else {
      frame.remove();
    }
    setTocOpen(false);
  };

  const submitRewrite = (instruction: string) => {
    if (!selectionPop?.text || !instruction.trim() || !onRewriteSelection) return;
    onRewriteSelection(selectionPop.text, instruction.trim());
    setSelectionPop(null);
    setCustomOpen(false);
    setCustomNote("");
    window.getSelection()?.removeAllRanges();
  };

  return (
    <div ref={hostRef} className="relative flex min-h-0 flex-1 flex-col bg-[var(--bg-canvas)]">
      {/* 右上角轻盈悬浮大纲与导出胶囊（不占整行工具条空间，把完整阅读区还给内容） */}
      <div ref={tocRef} className="absolute right-3.5 top-3 z-20 flex flex-col items-end">
        <button
          type="button"
          onClick={() => setTocOpen((v) => !v)}
          title="查看文档目录、字数统计与导出 HTML / PDF"
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium shadow-xs backdrop-blur-md transition-colors ${
            tocOpen
              ? "border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--accent)]"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
          }`}
        >
          <ListTree className="h-3 w-3" />
          <span>{headings.length > 0 ? `目录 (${headings.length})` : "文档"}</span>
          {stats.tasksTotal > 0 && (
            <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
              <CheckSquare className="h-2.5 w-2.5" />
              {stats.tasksDone}/{stats.tasksTotal}
            </span>
          )}
        </button>

        {tocOpen && (
          <div className="craft-float anim-enter mt-1.5 w-64 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-popover)] shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2 text-[10.5px] text-[var(--fg-muted)]">
              <span className="font-mono tabular-nums">{stats.words} 字 · 约 {stats.readMinutes} 分钟</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={exportHtml}
                  title="导出独立 HTML"
                  className="inline-flex cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                >
                  <FileDown className="h-3 w-3" /> HTML
                </button>
                <button
                  type="button"
                  onClick={printAsPdf}
                  title="打印或另存 PDF"
                  className="inline-flex cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                >
                  <Printer className="h-3 w-3" /> PDF
                </button>
              </div>
            </div>
            {headings.length > 0 ? (
              <div className="max-h-60 overflow-y-auto p-1.5">
                {headings.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => handleJumpHeading(h.id)}
                    style={{ paddingLeft: `${(h.level - 1) * 11 + 8}px` }}
                    className={`block w-full cursor-pointer truncate rounded-lg py-1.5 pr-2 text-left text-[11.5px] transition-colors ${
                      activeHeadingId === h.id
                        ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                        : "text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                    }`}
                  >
                    {h.text}
                  </button>
                ))}
              </div>
            ) : (
              <div className="px-3 py-4 text-center text-[11px] text-[var(--fg-muted)]">当前文档暂无标题层级</div>
            )}
          </div>
        )}
      </div>

      {/* 真悬浮、零跳动的「划词局部改写」气泡条 */}
      {selectionPop && onRewriteSelection && (
        <div
          ref={popRef}
          style={{ top: `${selectionPop.top}px`, left: `${selectionPop.left}px` }}
          className="craft-float anim-enter absolute z-30 max-w-[300px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-popover)] p-1.5 shadow-xl"
        >
          <div className="flex items-center gap-0.5 text-[11px]">
            <span className="inline-flex items-center gap-1 px-1.5 font-medium text-[var(--accent)]">
              <Wand2 className="h-3 w-3" />
            </span>
            {[
              ["精简", "把这段内容精简提炼，保留核心结论与数据"],
              ["扩写", "对这段内容做更充分的展开说明，补足细节"],
              ["润色", "优化这段文字的表达与结构，使其更专业清晰"],
              ["翻译", "将这段内容准确翻译为地道专业的英文"],
            ].map(([label, prompt]) => (
              <button
                key={label}
                type="button"
                onClick={() => submitRewrite(prompt)}
                className="cursor-pointer whitespace-nowrap rounded-lg px-2 py-1 font-medium text-[var(--fg-primary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setCustomOpen((v) => !v)}
              className={`cursor-pointer whitespace-nowrap rounded-lg px-2 py-1 font-medium transition-colors ${
                customOpen ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              }`}
            >
              自定义
            </button>
          </div>
          {customOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitRewrite(customNote);
              }}
              className="mt-1.5 flex items-center gap-1 border-t border-[var(--border-subtle)] pt-1.5"
            >
              <input
                autoFocus
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder="输入改写要求，回车发送…"
                className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] outline-none focus:border-[var(--accent)]"
              />
              <button
                type="submit"
                disabled={!customNote.trim()}
                className="inline-flex shrink-0 cursor-pointer items-center rounded-lg bg-[var(--accent)] p-1.5 text-white hover:bg-[var(--accent-hover)] disabled:opacity-40"
              >
                <Send className="h-3 w-3" />
              </button>
            </form>
          )}
        </div>
      )}

      {/* 沉浸式文档阅读画布（宽裕边距 + 内嵌 Mermaid 实时图表） */}
      <div
        ref={scrollRef}
        onMouseUp={captureSelection}
        onKeyUp={captureSelection}
        className="flex-1 overflow-auto px-6 pb-16 pt-11"
      >
        <div ref={articleRef} onClick={handleArticleClick} className="mx-auto max-w-2xl space-y-4">
          {segments.map((seg, idx) =>
            seg.kind === "mermaid" ? (
              <div
                key={`mm-${seg.index}-${idx}`}
                className="flex min-h-[260px] flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
              >
                <MermaidDiagramPreview code={seg.code} />
              </div>
            ) : (
              <div
                key={`md-${idx}`}
                className="md-body text-sm leading-7"
                dangerouslySetInnerHTML={{ __html: renderMarkdownSegmentHtml(seg.content, seg.headingOffset) }}
              />
            ),
          )}
        </div>
      </div>
    </div>
  );
}

export function ArtifactPreview({
  artifact,
  mode,
  imageSrc,
  filePath,
  editable = true,
  onChangeCode,
  onSaveShortcut,
  onSendErrorsToBot,
  onRewriteSelection,
}: {
  artifact: ArtifactItem;
  mode: ArtifactViewMode;
  imageSrc?: string;
  filePath?: string;
  editable?: boolean;
  onChangeCode?: (nextCode: string) => void;
  onSaveShortcut?: () => void;
  onSendErrorsToBot?: (logs: CanvasConsoleLog[]) => void;
  onRewriteSelection?: (selectedText: string, instruction: string) => void;
}) {
  const lang = artifact.language.toLowerCase();

  if (lang === "image") {
    return <ImageCanvasPreview src={imageSrc || artifact.code} title={artifact.title} filePath={filePath} />;
  }
  if (lang === "pdf") {
    return <PdfCanvasPreview src={imageSrc || (filePath ? toFileUrl(filePath) : "")} title={artifact.title} filePath={filePath} />;
  }
  if (lang === "video") {
    return <VideoCanvasPreview src={imageSrc || (filePath ? toFileUrl(filePath) : "")} title={artifact.title} filePath={filePath} />;
  }
  if (lang === "audio") {
    return <AudioCanvasPreview src={imageSrc || (filePath ? toFileUrl(filePath) : "")} title={artifact.title} filePath={filePath} />;
  }

  const renderVisual = () => {
    if (lang === "html" || lang === "htm") {
      return <HtmlSandboxPreview title={artifact.title} code={artifact.code} onSendErrorsToBot={onSendErrorsToBot} />;
    }
    if (lang === "svg") {
      return <SvgCanvasPreview code={artifact.code} title={artifact.title} />;
    }
    if (lang === "mermaid" || lang === "mmd") {
      return <MermaidDiagramPreview code={artifact.code} />;
    }
    if (lang === "json") {
      return <JsonTreePreview code={artifact.code} />;
    }
    if (lang === "csv") {
      return <CsvTablePreview code={artifact.code} title={artifact.title} />;
    }
    if (lang === "markdown" || lang === "md") {
      return (
        <MarkdownDocumentPreview
          title={artifact.title}
          code={artifact.code}
          onRewriteSelection={onRewriteSelection}
        />
      );
    }
    return (
      <CodeEditorPane
        code={artifact.code}
        lang={lang}
        editable={editable}
        onChange={onChangeCode}
        onSaveShortcut={onSaveShortcut}
      />
    );
  };

  if (mode === "split" && canVisualPreview(lang)) {
    return (
      <div className="@container/canvas flex min-h-0 flex-1 flex-col">
        <div className="grid min-h-0 flex-1 grid-rows-2 divide-y divide-[var(--border-subtle)] @[620px]/canvas:grid-cols-2 @[620px]/canvas:grid-rows-1 @[620px]/canvas:divide-x @[620px]/canvas:divide-y-0">
          <div className="flex min-h-0 flex-col">
            <CodeEditorPane
              code={artifact.code}
              lang={lang}
              editable={true}
              onChange={onChangeCode}
              onSaveShortcut={onSaveShortcut}
            />
          </div>
          <div className="flex min-h-0 flex-col">{renderVisual()}</div>
        </div>
      </div>
    );
  }

  if (mode === "preview" && canVisualPreview(lang)) {
    return <div className="relative flex min-h-0 flex-1 flex-col">{renderVisual()}</div>;
  }

  return (
    <CodeEditorPane
      code={artifact.code}
      lang={lang}
      editable={editable}
      onChange={onChangeCode}
      onSaveShortcut={onSaveShortcut}
    />
  );
}
