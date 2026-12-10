/**
 * 按需工具分组与动态裁剪：
 * 避免每轮把 40+ 个工具全量灌给模型，按 Bot 角色与当前运行时已挂载能力动态过滤。
 */
import type { Bot } from "../types";
import type { RuntimeDeps } from "./types";

export type ToolGroup =
  | "core"
  | "fs"
  | "bash"
  | "memory"
  | "web"
  | "browser"
  | "coding"
  | "team"
  | "tasks"
  | "system"
  | "mcp"
  | "webhook"
  | "kb"
  | "media"
  | "pet";

export function toolGroupOf(name: string): ToolGroup {
  if (name.startsWith("fs.") || name === "file.send") return "fs";
  if (name === "bash.run") return "bash";
  if (name.startsWith("memory.") || name === "remember") return "memory";
  if (name === "web.search" || name === "web.fetch") return "web";
  if (name.startsWith("browser.")) return "browser";
  if (name === "cli.agent" || name === "cli.term" || name.startsWith("term.")) return "coding";
  if (name === "bot.ask" || name.startsWith("group.")) return "team";
  if (name.startsWith("task.")) return "tasks";
  if (name.startsWith("sys.")) return "system";
  if (name.startsWith("mcp.")) return "mcp";
  if (name.startsWith("webhook.")) return "webhook";
  if (name.startsWith("kb.")) return "kb";
  if (name.startsWith("image.")) return "media";
  if (name.startsWith("pet.")) return "pet";
  return "core";
}

/**
 * 判断某个工具是否应对当前 Bot 暴露在系统提示 / 原生 tools 里。
 * 原则：只裁剪明确未挂载的能力组（零副作用、不破坏任何已有功能或测试）。
 */
export function buildToolFilter(bot: Bot, deps: RuntimeDeps): (name: string) => boolean {
  const hasBrowser = !!deps.browserPresence;
  const hasKb = !!deps.knowledgeBase;
  const hasMcp = !!deps.mcp;
  const hasWebhooks = !!deps.connectors;
  const hasScheduler = !!deps.tasks;
  const hasImage = !!deps.imageConfig?.();
  const hasMultiBot = deps.store.listBots().length > 1 || (deps.groups?.list(bot.id).length ?? 0) > 0;

  return (name: string): boolean => {
    if (deps.plugins) {
      const ownerPlugin = deps.plugins.ownerOfTool(name);
      if (ownerPlugin && (bot.disabledPlugins ?? []).includes(ownerPlugin)) {
        return false;
      }
    }
    const g = toolGroupOf(name);
    if (g === "browser" && !hasBrowser) return false;
    if (g === "kb" && !hasKb) return false;
    if (g === "mcp" && !hasMcp) return false;
    if (g === "webhook" && !hasWebhooks) return false;
    if (g === "tasks" && !hasScheduler) return false;
    if (g === "media" && !hasImage) return false;
    if (g === "team" && !hasMultiBot && !bot.isMaster) return false;
    return true;
  };
}
