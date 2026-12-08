import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

/** 本机 15 大主流 Coding CLI 可执行名（聊天 ask 与派工 agent 共用，避免双表漂移） */
export const CLI_BINS = {
  cursor: "cursor-agent",
  agy: "agy",
  claude: "claude",
  codex: "codex",
  gemini: "gemini",
  opencode: "opencode",
  qwen: "qwen",
  aider: "aider",
  copilot: "copilot",
  amp: "amp",
  cline: "cline",
  kiro: "kiro-cli",
  goose: "goose",
  auggie: "auggie",
  droid: "droid",
} as const;

export type BuiltinCliId = keyof typeof CLI_BINS;

export function builtinCliBin(id: string): string | undefined {
  return (CLI_BINS as Record<string, string>)[id];
}

/** 收集 macOS / Linux 常见 CLI 安装目录（解决 Electron GUI 脱离 login shell 丢失 nvm/bun/uv/cargo/homebrew PATH 的问题） */
function candidateCliDirs(): string[] {
  const home = process.env.HOME || homedir();
  const extra: string[] = [
    ...(process.env.PATH ?? "").split(delimiter),
    join(home, ".local", "bin"),
    join(home, ".bun", "bin"),
    join(home, ".volta", "bin"),
    join(home, ".opencode", "bin"),
    join(home, ".amp", "bin"),
    join(home, ".cargo", "bin"),
    join(home, ".pyenv", "shims"),
    join(home, ".local", "share", "fnm", "aliases", "default", "bin"),
    join(home, ".npm-global", "bin"),
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
  ];

  // 自动扫描 nvm 已安装的 Node 版本（高版本优先）
  const nvmVersions = join(home, ".nvm", "versions", "node");
  if (existsSync(nvmVersions)) {
    try {
      const vers = readdirSync(nvmVersions)
        .filter((v) => v.startsWith("v"))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const v of vers.slice(0, 4)) {
        extra.push(join(nvmVersions, v, "bin"));
      }
    } catch {
      /* ignore */
    }
  }

  return [...new Set(extra.filter(Boolean))];
}

/**
 * 解析本机 CLI 绝对路径：Electron GUI 进程常缺 ~/.local/bin、nvm、bun、uv、homebrew 等目录，
 * 先按常见安装目录查找，找不到再回退原始命令名交由 PATH 解析。
 */
export function resolveCliBin(bin: string): string {
  const clean = bin.trim();
  if (!clean) return clean;
  if (clean.startsWith("~/")) {
    const home = process.env.HOME || homedir();
    return join(home, clean.slice(2));
  }
  if (clean.includes("/")) return clean;
  for (const d of candidateCliDirs()) {
    const p = join(d, clean);
    if (existsSync(p)) return p;
  }
  return clean;
}

/** 返回解析后的绝对路径及是否在磁盘可定位 */
export function locateCliBin(bin: string): { path: string; found: boolean } {
  const resolved = resolveCliBin(bin);
  if (!resolved) return { path: "", found: false };
  if (resolved.includes("/")) {
    return { path: resolved, found: existsSync(resolved) };
  }
  return { path: resolved, found: false };
}
