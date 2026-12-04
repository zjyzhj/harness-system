import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

/** 本机 CLI 可执行名（聊天 ask 与派工 agent 共用，避免双表漂移） */
export const CLI_BINS = {
  cursor: "cursor-agent",
  agy: "agy",
  claude: "claude",
  codex: "codex",
} as const;

export type BuiltinCliId = keyof typeof CLI_BINS;

export function builtinCliBin(id: string): string | undefined {
  return (CLI_BINS as Record<string, string>)[id];
}

/**
 * 解析本机 CLI 绝对路径：Electron GUI 进程常缺 ~/.local/bin 或 /opt/homebrew/bin，
 * 先按常见安装目录查找，找不到再回退原始命令名交由 PATH 解析。
 */
export function resolveCliBin(bin: string): string {
  if (!bin || bin.includes("/")) return bin;
  const home = process.env.HOME || homedir();
  const dirs = [
    ...(process.env.PATH ?? "").split(delimiter),
    join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(home, ".npm-global", "bin"),
  ].filter(Boolean);
  for (const d of dirs) {
    const p = join(d, bin);
    if (existsSync(p)) return p;
  }
  return bin;
}
