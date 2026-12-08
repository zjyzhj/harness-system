/**
 * macOS 原生应用零门槛桥接（无需 OAuth，走本机 osascript / shortcuts / mdfind）：
 * - Apple 备忘录（Notes）
 * - Apple 提醒事项（Reminders）
 * - Apple 日历（Calendar）
 * - Apple 快捷指令（Shortcuts）
 * - Apple 邮件（Mail 未读摘要）
 * - Spotlight 极速全盘检索（mdfind）
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type MacosNativeModuleId =
  | "macos_notes"
  | "macos_reminders"
  | "macos_calendar"
  | "macos_shortcuts"
  | "macos_mail"
  | "macos_spotlight";

export interface MacosActionResult {
  ok: boolean;
  module: MacosNativeModuleId;
  action: string;
  output: string;
  items?: string[];
  latencyMs: number;
  error?: string;
}

export function isMacosPlatform(): boolean {
  return process.platform === "darwin";
}

function escapeAppleScriptString(input: string): string {
  return String(input ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, "\\n");
}

async function runExec(
  bin: string,
  args: string[],
  timeoutMs = 12_000,
): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync(bin, args, {
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024,
    env: { ...process.env, LANG: "en_US.UTF-8" },
  });
  return { stdout: String(stdout ?? "").trim(), stderr: String(stderr ?? "").trim() };
}

async function runAppleScript(script: string, timeoutMs = 12_000): Promise<string> {
  if (!isMacosPlatform()) throw new Error("仅支持 macOS 系统");
  const { stdout } = await runExec("/usr/bin/osascript", ["-e", script], timeoutMs);
  return stdout;
}

export async function runMacosNativeAction(
  module: MacosNativeModuleId,
  action: string,
  args: Record<string, unknown> = {},
): Promise<MacosActionResult> {
  const t0 = Date.now();
  if (!isMacosPlatform()) {
    return {
      ok: false,
      module,
      action,
      output: "",
      latencyMs: Date.now() - t0,
      error: "当前系统非 macOS，无法调用原生套件",
    };
  }

  try {
    switch (module) {
      case "macos_notes": {
        if (action === "create") {
          const title = escapeAppleScriptString(String(args.title || "Harness 笔记"));
          const body = escapeAppleScriptString(String(args.body || ""));
          const folder = escapeAppleScriptString(String(args.folder || ""));
          const htmlBody = `<h1>${title}</h1><p>${body.replace(/\\n/g, "<br>")}</p>`;
          const script = folder
            ? `tell application "Notes" to make new note at folder "${folder}" with properties {body:"${htmlBody}"}`
            : `tell application "Notes" to make new note with properties {body:"${htmlBody}"}`;
          await runAppleScript(script);
          return {
            ok: true,
            module,
            action,
            output: `已创建 Apple 备忘录：「${String(args.title || "Harness 笔记")}」`,
            latencyMs: Date.now() - t0,
          };
        }
        const limit = Math.min(Math.max(Number(args.limit) || 12, 1), 30);
        const q = String(args.query || "").trim().toLowerCase();
        const script = `
tell application "Notes"
  set outList to {}
  set idx to 0
  repeat with n in notes
    set idx to idx + 1
    if idx > ${limit * 3} then exit repeat
    set end of outList to (name of n as string)
  end repeat
  set AppleScript's text item delimiters to linefeed
  return outList as string
end tell`;
        const raw = await runAppleScript(script);
        let items = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        if (q) items = items.filter((s) => s.toLowerCase().includes(q));
        items = items.slice(0, limit);
        return {
          ok: true,
          module,
          action: action || "list",
          items,
          output: items.length
            ? `Apple 备忘录（共命中 ${items.length} 条）：\n${items.map((x, i) => `${i + 1}. ${x}`).join("\n")}`
            : "Apple 备忘录连通正常（未匹配到条目）",
          latencyMs: Date.now() - t0,
        };
      }

      case "macos_reminders": {
        if (action === "create") {
          const title = escapeAppleScriptString(String(args.title || "Harness 提醒"));
          const notes = escapeAppleScriptString(String(args.notes || ""));
          const listName = escapeAppleScriptString(String(args.list || ""));
          const script = listName
            ? `tell application "Reminders" to make new reminder at list "${listName}" with properties {name:"${title}", body:"${notes}"}`
            : `tell application "Reminders" to make new reminder with properties {name:"${title}", body:"${notes}"}`;
          await runAppleScript(script);
          return {
            ok: true,
            module,
            action,
            output: `已创建提醒事项：「${String(args.title || "Harness 提醒")}」`,
            latencyMs: Date.now() - t0,
          };
        }
        const limit = Math.min(Math.max(Number(args.limit) || 15, 1), 30);
        const script = `
tell application "Reminders"
  set outList to {}
  set remList to (name of reminders whose completed is false)
  set totalCnt to count of remList
  if totalCnt > ${limit} then set totalCnt to ${limit}
  repeat with i from 1 to totalCnt
    set end of outList to (item i of remList as string)
  end repeat
  set AppleScript's text item delimiters to linefeed
  return outList as string
end tell`;
        const raw = await runAppleScript(script);
        const items = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        return {
          ok: true,
          module,
          action: action || "list",
          items,
          output: items.length
            ? `未完成提醒事项（${items.length} 条）：\n${items.map((x, i) => `${i + 1}. ${x}`).join("\n")}`
            : "Apple 提醒事项连通正常（当前无未完成项）",
          latencyMs: Date.now() - t0,
        };
      }

      case "macos_calendar": {
        if (action === "create") {
          const summary = escapeAppleScriptString(String(args.title || "Harness 日程"));
          const startMinutesFromNow = Number(args.startMinutesFromNow ?? 60);
          const durationMin = Math.max(15, Number(args.durationMin ?? 60));
          const script = `
tell application "Calendar"
  set targetCal to first calendar
  set startDt to (current date) + (${Math.round(startMinutesFromNow)} * minutes)
  set endDt to startDt + (${Math.round(durationMin)} * minutes)
  tell targetCal
    make new event at end with properties {summary:"${summary}", start date:startDt, end date:endDt}
  end tell
  return name of targetCal
end tell`;
          const calName = await runAppleScript(script);
          return {
            ok: true,
            module,
            action,
            output: `已在日历「${calName || "默认"}」创建日程：「${String(args.title || "Harness 日程")}」`,
            latencyMs: Date.now() - t0,
          };
        }
        const script = `
tell application "Calendar"
  set calNames to name of calendars
  set AppleScript's text item delimiters to linefeed
  return calNames as string
end tell`;
        const raw = await runAppleScript(script);
        const items = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        return {
          ok: true,
          module,
          action: action || "list",
          items,
          output: items.length
            ? `已连通 Apple 日历（${items.length} 个日历源）：${items.slice(0, 8).join("、")}`
            : "Apple 日历已连通",
          latencyMs: Date.now() - t0,
        };
      }

      case "macos_shortcuts": {
        if (action === "run") {
          const name = String(args.name || "").trim();
          if (!name) throw new Error("请提供要执行的快捷指令名称（name）");
          const cliArgs = ["run", name];
          const { stdout } = await runExec("/usr/bin/shortcuts", cliArgs, 30_000);
          return {
            ok: true,
            module,
            action,
            output: stdout || `已触发 Apple 快捷指令：「${name}」`,
            latencyMs: Date.now() - t0,
          };
        }
        const { stdout } = await runExec("/usr/bin/shortcuts", ["list"], 10_000);
        const items = stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        return {
          ok: true,
          module,
          action: action || "list",
          items,
          output: items.length
            ? `已探测到 ${items.length} 条 Apple 快捷指令：${items.slice(0, 10).join("、")}${items.length > 10 ? "…" : ""}`
            : "Apple 快捷指令 CLI 可用（当前列表为空）",
          latencyMs: Date.now() - t0,
        };
      }

      case "macos_mail": {
        const script = `
tell application "Mail"
  set cnt to unread count of inbox
  return cnt as string
end tell`;
        const raw = await runAppleScript(script);
        return {
          ok: true,
          module,
          action: action || "unread",
          output: `Apple Mail 已连通，收件箱未读邮件数：${raw || "0"}`,
          latencyMs: Date.now() - t0,
        };
      }

      case "macos_spotlight": {
        const query = String(args.query || "").trim();
        const scope = String(args.dir || "").trim();
        if (!query) {
          return {
            ok: true,
            module,
            action: "probe",
            output: "macOS Spotlight (mdfind) 引擎就绪，支持全盘毫秒级文件检索",
            latencyMs: Date.now() - t0,
          };
        }
        const cliArgs = scope ? ["-onlyin", scope, query] : [query];
        const { stdout } = await runExec("/usr/bin/mdfind", cliArgs, 10_000);
        const items = stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 25);
        return {
          ok: true,
          module,
          action: "search",
          items,
          output: items.length
            ? `Spotlight 检索「${query}」命中 ${items.length} 项：\n${items.join("\n")}`
            : `Spotlight 未检索到匹配「${query}」的文件`,
          latencyMs: Date.now() - t0,
        };
      }
    }
  } catch (e) {
    const rawMsg = e instanceof Error ? e.message : String(e);
    const hint = /not authorized|1743|Not permitted/i.test(rawMsg)
      ? "请在「系统设置 → 隐私与安全性 → 自动化」中允许 Harness 控制该应用"
      : rawMsg;
    return {
      ok: false,
      module,
      action,
      output: "",
      latencyMs: Date.now() - t0,
      error: hint.slice(0, 240),
    };
  }
}
