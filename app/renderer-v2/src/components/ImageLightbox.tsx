import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ExternalLink,
  FolderOpen,
} from "lucide-react";
import { getBridge } from "../lib/bridge";

export interface LightboxImageItem {
  src: string;
  alt: string;
  path?: string;
  caption?: string;
}

export function ImageLightbox({
  items,
  initialIndex,
  onClose,
}: {
  items: LightboxImageItem[];
  initialIndex: number;
  onClose: () => void;
}) {
  const safeInitial = Math.min(Math.max(0, initialIndex), Math.max(0, items.length - 1));
  const [index, setIndex] = useState(safeInitial);
  const [zoom, setZoom] = useState(1);
  const thumbRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    setIndex(Math.min(Math.max(0, initialIndex), Math.max(0, items.length - 1)));
    setZoom(1);
  }, [initialIndex, items]);

  const current = items[index] ?? items[0];
  const total = items.length;
  const hasMultiple = total > 1;

  const goPrev = useCallback(() => {
    if (total <= 1) return;
    setIndex((i) => (i - 1 + total) % total);
    setZoom(1);
  }, [total]);

  const goNext = useCallback(() => {
    if (total <= 1) return;
    setIndex((i) => (i + 1) % total);
    setZoom(1);
  }, [total]);

  const zoomIn = useCallback(() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2)))), []);
  const zoomOut = useCallback(() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2)))), []);
  const resetZoom = useCallback(() => setZoom(1), []);

  // 切换图片时自动把底部对应缩略图滚到中间位置
  useEffect(() => {
    const btn = thumbRefs.current[index];
    btn?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
  }, [index]);

  // 键盘快捷键：← / → 切换，+ / - / 0 缩放，Esc 关闭
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goNext();
      } else if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        zoomIn();
      } else if (e.key === "-") {
        e.preventDefault();
        zoomOut();
      } else if (e.key === "0") {
        e.preventDefault();
        resetZoom();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, goPrev, goNext, zoomIn, zoomOut, resetZoom]);

  if (!current) return null;

  const displayName =
    current.caption ||
    (current.alt && current.alt !== "图片" ? current.alt : current.path?.split("/").pop() || `图片 ${index + 1}`);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="图片预览"
      onClick={onClose}
      className="fixed inset-0 z-50 flex flex-col bg-black/88 text-white backdrop-blur-sm select-none"
    >
      {/* 顶栏：序号、文件名、缩放与系统打开控制 */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-black/45 px-4 text-xs"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {hasMultiple && (
            <span className="shrink-0 rounded-full bg-white/15 px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums">
              {index + 1} / {total}
            </span>
          )}
          <span className="truncate font-medium text-white/95" title={current.path || displayName}>
            {displayName}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={zoomOut}
            disabled={zoom <= 0.5}
            title="缩小（-）"
            aria-label="缩小"
            className="cursor-pointer rounded-lg p-1.5 text-white/80 hover:bg-white/15 hover:text-white disabled:opacity-35"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={resetZoom}
            title="重置缩放（0）"
            className="min-w-12 cursor-pointer rounded-lg px-2 py-1 font-mono text-[11px] text-white/90 tabular-nums hover:bg-white/15"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={zoomIn}
            disabled={zoom >= 3}
            title="放大（+）"
            aria-label="放大"
            className="cursor-pointer rounded-lg p-1.5 text-white/80 hover:bg-white/15 hover:text-white disabled:opacity-35"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          {zoom !== 1 && (
            <button
              type="button"
              onClick={resetZoom}
              title="适应窗口"
              aria-label="适应窗口"
              className="cursor-pointer rounded-lg p-1.5 text-white/80 hover:bg-white/15 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}

          {current.path && (
            <>
              <div className="mx-1 h-4 w-px bg-white/15" />
              <button
                type="button"
                onClick={() => void getBridge()?.system.reveal(current.path!)}
                title="在 Finder 中定位"
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-white/85 hover:bg-white/15 hover:text-white"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Finder</span>
              </button>
              <button
                type="button"
                onClick={() => void getBridge()?.system.openPath(current.path!)}
                title="使用系统默认应用打开"
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-white/85 hover:bg-white/15 hover:text-white"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">外部打开</span>
              </button>
            </>
          )}

          <div className="mx-1 h-4 w-px bg-white/15" />
          <button
            type="button"
            onClick={onClose}
            title="关闭预览（Esc）"
            aria-label="关闭预览"
            className="cursor-pointer rounded-lg p-1.5 text-white/80 hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 主看图舞台 + 左右切换浮钮 */}
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-6"
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            if (e.deltaY < 0) zoomIn();
            else zoomOut();
          }
        }}
      >
        {hasMultiple && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            title="上一张（←）"
            aria-label="上一张"
            className="fixed left-4 top-1/2 z-20 flex h-11 w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-black/55 text-white shadow-lg backdrop-blur-md transition-all hover:scale-105 hover:bg-black/80"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}

        <img
          src={current.src}
          alt={displayName}
          draggable={false}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            setZoom((z) => (z === 1 ? 1.75 : 1));
          }}
          style={{
            transform: `scale(${zoom})`,
            transformOrigin: "center center",
          }}
          className="max-h-full max-w-full cursor-zoom-in rounded-xl border border-white/10 object-contain shadow-2xl transition-transform duration-150"
        />

        {hasMultiple && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            title="下一张（→）"
            aria-label="下一张"
            className="fixed right-4 top-1/2 z-20 flex h-11 w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-black/55 text-white shadow-lg backdrop-blur-md transition-all hover:scale-105 hover:bg-black/80"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
      </div>

      {/* 底部缩略图切换条（多图时显示） */}
      {hasMultiple && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="shrink-0 border-t border-white/10 bg-black/60 px-4 py-2.5 backdrop-blur-md"
        >
          <div className="mx-auto flex max-w-4xl items-center justify-center gap-2 overflow-x-auto pb-0.5">
            {items.map((item, i) => {
              const active = i === index;
              const label =
                item.caption ||
                (item.alt && item.alt !== "图片" ? item.alt : item.path?.split("/").pop() || `图片 ${i + 1}`);
              return (
                <button
                  key={`${item.src.slice(0, 48)}-${i}`}
                  ref={(el) => {
                    thumbRefs.current[i] = el;
                  }}
                  type="button"
                  onClick={() => {
                    setIndex(i);
                    setZoom(1);
                  }}
                  title={`${i + 1}/${total} · ${label}`}
                  aria-label={`切换到第 ${i + 1} 张：${label}`}
                  aria-current={active ? "true" : undefined}
                  className={`group relative h-14 w-14 shrink-0 cursor-pointer overflow-hidden rounded-lg border transition-all ${
                    active
                      ? "scale-105 border-[var(--accent)] ring-2 ring-[var(--accent)] opacity-100"
                      : "border-white/15 opacity-60 hover:border-white/50 hover:opacity-95"
                  }`}
                >
                  <img
                    src={item.src}
                    alt={label}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                  <span
                    className={`absolute bottom-0.5 right-0.5 rounded px-1 font-mono text-[9px] font-semibold tabular-nums ${
                      active ? "bg-[var(--accent)] text-white" : "bg-black/70 text-white/85"
                    }`}
                  >
                    {i + 1}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-1 text-center text-[10.5px] text-white/50">
            ← / → 切换图片 · 双击或 +/- 缩放 · Esc 关闭
          </div>
        </div>
      )}
    </div>
  );
}
