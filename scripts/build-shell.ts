/**
 * 用 bun build 编译 Electron 主进程与 preload 到 dist/，并构建现代化 React 19 前端（renderer-v2）。
 * 默认仅复制 Quickbar / Pet / Share 所需的精简运行时文件，不再把 15 MB 废弃旧版 UI 与 Live2D 样板无条件打进安装包。
 * 如需旧版前端或 Live2D 样板：HARNESS_INCLUDE_LEGACY_UI=1 / HARNESS_INCLUDE_LIVE2D=1 bun run build
 */
import { $ } from "bun";
import { mkdirSync, cpSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dist = join(root, "dist");
const rendererSrc = join(root, "app", "renderer");
const rendererDist = join(dist, "renderer");
const includeLegacyUi = process.env.HARNESS_INCLUDE_LEGACY_UI === "1";
// Live2D 运行时与内置模型是桌宠核心依赖，默认打进 dist/renderer（仅显式 HARNESS_INCLUDE_LIVE2D=0 时裁剪）
const includeLive2d = process.env.HARNESS_INCLUDE_LIVE2D !== "0";

mkdirSync(dist, { recursive: true });
rmSync(rendererDist, { recursive: true, force: true });
mkdirSync(rendererDist, { recursive: true });

// 主进程（CJS，external electron 及三大官方 ESM Coding SDK，保持原生子进程与动态升级路径完整）
await $`bun build ${join(root, "app/main.ts")} --outfile ${join(dist, "main.cjs")} --format cjs --target node --external electron --external @huggingface/transformers --external @opencode-ai/sdk --external opencode-ai --external @openai/codex-sdk --external @openai/codex --external @anthropic-ai/claude-agent-sdk`.quiet();
// preload（CJS）
await $`bun build ${join(root, "app/preload.ts")} --outfile ${join(dist, "preload.cjs")} --format cjs --target node --external electron`.quiet();
// G21 插件隔离沙箱 Worker 入口（ESM，兼容打包态 Electron Node 24）
await $`bun build ${join(root, "core/plugin-worker-entry.ts")} --outfile ${join(dist, "plugin-worker.mjs")} --format esm --target node`.quiet();

if (includeLegacyUi) {
  cpSync(rendererSrc, rendererDist, { recursive: true });
} else {
  // 仅保留仍在使用的独立小窗与共享渲染脚本（Quickbar / Pet / Share），瘦身 dist/renderer 约 90%+
  const runtimeFiles = [
    "quickbar.html",
    "quickbar.js",
    "pet.html",
    "pet.js",
    "pet.css",
    "common-render.js",
    "style.css",
    "studio-polish.css",
    "studio-theme.js",
    "inline-error.js",
    "tokens.css",
    "avatar-shapes.css",
    "avatar-shapes.js",
  ];
  for (const name of runtimeFiles) {
    const src = join(rendererSrc, name);
    if (existsSync(src)) cpSync(src, join(rendererDist, name));
  }
  if (includeLive2d) {
    for (const dir of ["live2d", "vendor"]) {
      const src = join(rendererSrc, dir);
      if (existsSync(src)) cpSync(src, join(rendererDist, dir), { recursive: true });
    }
  }
  // 灵境 2.0 本地 MediaPipe WASM 运行时（随包内置，离线 0 网络依赖，供真 52 维面捕 / 21 关节手势 / 发丝级抠像使用）
  const mpWasmSrc = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
  if (existsSync(mpWasmSrc)) {
    cpSync(mpWasmSrc, join(rendererDist, "mediapipe", "wasm"), { recursive: true });
  }
}

// 状态词典 / 授权文案 / 本机 QR
await $`bun build ${join(root, "core/status-dict.ts")} --outfile ${join(rendererDist, "status-dict.js")} --format iife --target browser`.quiet();
await $`bun build ${join(root, "core/consent-copy.ts")} --outfile ${join(rendererDist, "consent-copy.js")} --format iife --target browser`.quiet();
await $`bun build ${join(root, "app/renderer/qr-bundle.ts")} --outfile ${join(rendererDist, "qr-svg.js")} --format iife --target browser`.quiet();
// 现代化 React 19 + TypeScript + Tailwind v4 前端
await $`bunx vite build --config ${join(root, "app/renderer-v2/vite.config.ts")}`.quiet();
console.log(`✅ shell + renderer-v2 built → dist/ (legacyUi=${includeLegacyUi}, live2d=${includeLive2d})`);
