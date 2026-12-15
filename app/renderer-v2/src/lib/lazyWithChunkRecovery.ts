import React, { lazy } from "react";

/**
 * 捕获懒加载分包失效（例如开发或热更新重新构建替换了 dist hash 文件）并自动单次刷新恢复，避免白屏。
 */
export function lazyWithChunkRecovery<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isChunkErr =
        /dynamically imported module|module script|ChunkLoadError|Loading chunk|ERR_FILE_NOT_FOUND/i.test(msg);
      if (isChunkErr && typeof window !== "undefined") {
        const key = "harness_chunk_reload_at";
        const last = Number(sessionStorage.getItem(key) || "0");
        if (Date.now() - last > 8_000) {
          sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
          return new Promise<never>(() => {});
        }
      }
      throw err;
    }
  });
}
