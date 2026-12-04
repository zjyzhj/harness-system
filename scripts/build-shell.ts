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
const xtermCss = join(root, "node_modules", "@xterm", "xterm", "css", "xterm.css");
if (existsSync(xtermCss)) cpSync(xtermCss, join(rendererDist, "xterm.css"));
await $`bun build ${join(root, "app/renderer/xterm-bundle.ts")} --outfile ${join(rendererDist, "xterm-bundle.js")} --format iife --target browser`.quiet();
// G14 Wave 0：状态词典 → renderer 全局 statusLabelOf
await $`bun build ${join(root, "core/status-dict.ts")} --outfile ${join(rendererDist, "status-dict.js")} --format iife --target browser`.quiet();
await $`bun build ${join(root, "core/consent-copy.ts")} --outfile ${join(rendererDist, "consent-copy.js")} --format iife --target browser`.quiet();
// G14 Wave 3：本机 QR（覆盖任意手写 qr-svg.js）
await $`bun build ${join(root, "app/renderer/qr-bundle.ts")} --outfile ${join(rendererDist, "qr-svg.js")} --format iife --target browser`.quiet();
console.log("✅ shell built → dist/");
