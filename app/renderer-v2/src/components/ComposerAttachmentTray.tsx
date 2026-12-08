import React from "react";
import {
  Camera,
  FileArchive,
  FileAudio,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Maximize2,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { getBridge } from "../lib/bridge";

export interface ComposerAttachment {
  id: string;
  type: "image" | "file";
  name: string;
  dataUrl?: string;
  path?: string;
  size?: number;
  mime?: string;
  width?: number;
  height?: number;
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileVisual(name: string, mime?: string): {
  ext: string;
  accent: string;
  bg: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  const rawExt = name.includes(".") ? name.split(".").pop()!.toUpperCase().slice(0, 5) : "FILE";
  const lower = rawExt.toLowerCase();
  if (["pdf"].includes(lower)) {
    return { ext: "PDF", accent: "text-rose-300", bg: "bg-rose-500/20 ring-rose-400/35", Icon: FileText };
  }
  if (["ts", "tsx", "js", "jsx", "py", "swift", "rs", "go", "java", "c", "cpp", "css", "html", "sh"].includes(lower)) {
    return { ext: rawExt, accent: "text-sky-300", bg: "bg-sky-500/20 ring-sky-400/35", Icon: FileCode2 };
  }
  if (["csv", "xls", "xlsx", "tsv"].includes(lower)) {
    return { ext: rawExt, accent: "text-emerald-300", bg: "bg-emerald-500/20 ring-emerald-400/35", Icon: FileSpreadsheet };
  }
  if (["zip", "tar", "gz", "rar", "7z", "dmg"].includes(lower)) {
    return { ext: rawExt, accent: "text-violet-300", bg: "bg-violet-500/20 ring-violet-400/35", Icon: FileArchive };
  }
  if (["mp3", "wav", "m4a", "ogg", "flac", "aac"].includes(lower) || mime?.startsWith("audio/")) {
    return { ext: rawExt, accent: "text-cyan-300", bg: "bg-cyan-500/20 ring-cyan-400/35", Icon: FileAudio };
  }
  if (["json", "yaml", "yml", "toml", "md", "mdx", "txt"].includes(lower)) {
    return { ext: rawExt, accent: "text-amber-300", bg: "bg-amber-500/20 ring-amber-400/35", Icon: FileText };
  }
  return { ext: rawExt, accent: "text-slate-300", bg: "bg-slate-500/20 ring-slate-400/30", Icon: FileText };
}

interface ComposerAttachmentTrayProps {
  attachments: ComposerAttachment[];
  onRemove: (id: string) => void;
  onClearAll: () => void;
  onAddMore: () => void;
  onCaptureRegion?: () => void;
  onPreviewImage: (att: ComposerAttachment) => void;
}

export function ComposerAttachmentTray({
  attachments,
  onRemove,
  onClearAll,
  onAddMore,
  onCaptureRegion,
  onPreviewImage,
}: ComposerAttachmentTrayProps) {
  if (attachments.length === 0) return null;

  const imgCount = attachments.filter((a) => a.type === "image").length;
  const fileCount = attachments.length - imgCount;
  const totalBytes = attachments.reduce((sum, a) => sum + (a.size || 0), 0);

  return (
    <div className="mb-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
      {/* 托盘轻摘要头 */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
        <div className="flex items-center gap-1.5 text-[var(--fg-secondary)]">
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-medium text-[var(--accent)]">
            {attachments.length} 个附件
          </span>
          <span className="text-[var(--fg-muted)]">
            {[
              imgCount > 0 ? `${imgCount} 张图片` : "",
              fileCount > 0 ? `${fileCount} 个文件` : "",
              totalBytes > 0 ? formatBytes(totalBytes) : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onAddMore}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-2 py-0.5 text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
          >
            <Plus className="h-3 w-3" />
            添加
          </button>
          {onCaptureRegion && (
            <button
              type="button"
              onClick={onCaptureRegion}
              title="框选屏幕任意区域并直接附带到本条消息"
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-2 py-0.5 text-[var(--fg-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <Camera className="h-3 w-3" />
              框选截屏
            </button>
          )}
          <button
            type="button"
            onClick={onClearAll}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 text-[var(--fg-muted)] transition-colors hover:bg-rose-500/15 hover:text-rose-400"
          >
            <Trash2 className="h-3 w-3" />
            清空
          </button>
        </div>
      </div>

      {/* 卡片网格：图片大画幅玻璃框 + 文件语义档案卡 */}
      <div className="flex flex-wrap gap-2">
        {attachments.map((a) => {
          if (a.type === "image" && a.dataUrl) {
            const dimLabel = a.width && a.height ? `${a.width}×${a.height}` : "";
            const sizeLabel = formatBytes(a.size);
            const metaText = [dimLabel, sizeLabel].filter(Boolean).join(" · ") || "图片";
            return (
              <div
                key={a.id}
                className="group/att relative h-[92px] w-[132px] overflow-hidden rounded-xl border border-[var(--border-strong)]/65 bg-[var(--bg-elevated)]/75 shadow-[0_6px_18px_-8px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.18)] transition-all hover:-translate-y-0.5 hover:border-[var(--holo-cyan)]"
              >
                <button
                  type="button"
                  onClick={() => onPreviewImage(a)}
                  title={`点击放大查看：${a.name}`}
                  className="relative block h-full w-full cursor-zoom-in text-left"
                >
                  <img
                    src={a.dataUrl}
                    alt={a.name}
                    className="h-full w-full object-cover transition-transform duration-200 group-hover/att:scale-105"
                  />
                  {/* 悬停中央放大镜 */}
                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 backdrop-blur-[1px] transition-opacity group-hover/att:opacity-100">
                    <span className="inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[10.5px] font-medium text-white ring-1 ring-white/25">
                      <Maximize2 className="h-3 w-3" />
                      预览
                    </span>
                  </span>
                  {/* 左上角图片徽标 */}
                  <span className="pointer-events-none absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-md bg-black/60 px-1.5 py-0.5 text-[9px] font-semibold text-sky-200 backdrop-blur-xs">
                    <ImageIcon className="h-2.5 w-2.5" />
                    IMG
                  </span>
                  {/* 底部玻璃元信息条 */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/65 to-transparent px-2 pb-1.5 pt-4">
                    <div className="truncate text-[10.5px] font-medium text-white">{a.name}</div>
                    <div className="truncate font-mono text-[9px] text-slate-300/90">{metaText}</div>
                  </div>
                </button>

                {/* 右上角精致删除圆钮 */}
                <button
                  type="button"
                  aria-label={`移除图片 ${a.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemove(a.id);
                  }}
                  className="absolute right-1.5 top-1.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full bg-black/70 text-white/90 ring-1 ring-white/25 backdrop-blur-xs transition-all hover:bg-rose-500 hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          }

          const vis = getFileVisual(a.name, a.mime);
          const FileIcon = vis.Icon;
          const hasDiskPath = !!(a.path && a.path.includes("/"));
          return (
            <div
              key={a.id}
              className="group/att relative flex h-[62px] max-w-[236px] min-w-[176px] items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/75 px-2.5 py-2 pr-7 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] transition-all hover:border-[var(--border-strong)]"
            >
              <div
                className={`flex h-9 w-9 shrink-0 flex-col items-center justify-center rounded-lg ring-1 ${vis.bg} ${vis.accent}`}
              >
                <FileIcon className="h-4 w-4" />
                <span className="mt-0.5 font-mono text-[8px] font-bold leading-none">{vis.ext}</span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11.5px] font-medium text-[var(--fg-primary)]" title={a.path || a.name}>
                  {a.name}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-[var(--fg-muted)]">
                  <span>{formatBytes(a.size) || vis.ext}</span>
                  {hasDiskPath && (
                    <button
                      type="button"
                      onClick={() => getBridge()?.system?.reveal?.(a.path!)}
                      title="在 Finder 中显示原文件"
                      className="inline-flex cursor-pointer items-center gap-0.5 font-sans text-[10px] text-[var(--accent)] hover:underline"
                    >
                      <FolderOpen className="h-2.5 w-2.5" />
                      定位
                    </button>
                  )}
                </div>
              </div>
              <button
                type="button"
                aria-label={`移除文件 ${a.name}`}
                onClick={() => onRemove(a.id)}
                className="absolute right-1.5 top-1.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-[var(--fg-muted)] transition-colors hover:bg-rose-500/20 hover:text-rose-400"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
