/**
 * 用 bun build 编译 Electron 主进程与 preload 到 dist/，并复制 renderer 静态文件。
 * 用法：bun run scripts/build-shell.ts
 */
import { $ } from "bun";
import { mkdirSync, cpSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dist = join(root, "dist");
const rendererSrc = join(root, "app", "renderer");
const rendererDist = join(dist, "renderer");

mkdirSync(dist, { recursive: true });
mkdirSync(rendererDist, { recursive: true });

// 主进程（CJS，external electron）
await $`bun build ${join(root, "app/main.ts")} --outfile ${join(dist, "main.cjs")} --format cjs --target node --external electron --external @huggingface/transformers`.quiet();
// preload（CJS）
await $`bun build ${join(root, "app/preload.ts")} --outfile ${join(dist, "preload.cjs")} --format cjs --target node --external electron`.quiet();

cpSync(rendererSrc, rendererDist, { recursive: true });
// G14 Wave 0：状态词典 → renderer 全局 statusLabelOf
await $`bun build ${join(root, "core/status-dict.ts")} --outfile ${join(rendererDist, "status-dict.js")} --format iife --target browser`.quiet();
await $`bun build ${join(root, "core/consent-copy.ts")} --outfile ${join(rendererDist, "consent-copy.js")} --format iife --target browser`.quiet();
// G14 Wave 3：本机 QR（覆盖任意手写 qr-svg.js）
await $`bun build ${join(root, "app/renderer/qr-bundle.ts")} --outfile ${join(rendererDist, "qr-svg.js")} --format iife --target browser`.quiet();
// P4：现代化 React 19 + TypeScript + Tailwind v4 前端（Strangler Fig 双轨并行）
await $`bunx vite build --config ${join(root, "app/renderer-v2/vite.config.ts")}`.quiet();
console.log("✅ shell + renderer-v2 built → dist/");
