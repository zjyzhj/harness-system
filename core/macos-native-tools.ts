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
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

export function escapeAppleScriptString(input: string): string {
  return String(input ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, "\\n");
}

/** 将 ISO / 自然日期字符串解析为相对当前时间的秒数偏移（用于跨 locale 稳健构造 AppleScript date） */
export function parseDateOffsetSeconds(input: unknown, fallbackSeconds: number): number {
  if (typeof input === "number" && Number.isFinite(input)) return Math.round(input);
  const raw = String(input ?? "").trim();
  if (!raw) return fallbackSeconds;
  const ts = Date.parse(raw);
  if (Number.isNaN(ts)) return fallbackSeconds;
  return Math.round((ts - Date.now()) / 1000);
}

/** 构造 AppleScript 的相对日期表达式（避免不同 macOS 系统区域设置导致 date "2026-..." 解析失败） */
function appleScriptRelativeDateExpr(offsetSeconds: number): string {
  const sec = Math.round(offsetSeconds);
  return sec >= 0 ? `(current date) + ${sec}` : `(current date) - ${Math.abs(sec)}`;
}

async function runExec(
  bin: string,
  args: string[],
  timeoutMs = 12_000,
): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync(bin, args, {
    timeout: timeoutMs,
    maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, LANG: "en_US.UTF-8" },
  });
  return { stdout: String(stdout ?? "").trim(), stderr: String(stderr ?? "").trim() };
}

async function runAppleScript(script: string, timeoutMs = 14_000): Promise<string> {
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
        if (action === "read") {
          const target = String(args.title || args.query || "").trim();
          if (!target) throw new Error("读取备忘录需要提供 title 或 query");
          const escaped = escapeAppleScriptString(target);
          const script = `
tell application "Notes"
  set matchedText to ""
  set matchedName to ""
  repeat with n in notes
    set nName to (name of n as string)
    if nName is "${escaped}" or nName contains "${escaped}" then
      set matchedName to nName
      set matchedText to (plaintext of n as string)
      exit repeat
    end if
  end repeat
  if matchedName is "" then return ""
  return matchedName & linefeed & "---" & linefeed & matchedText
end tell`;
          const raw = await runAppleScript(script);
          if (!raw) {
            return {
              ok: false,
              module,
              action,
              output: "",
              error: `未找到包含「${target}」的备忘录`,
              latencyMs: Date.now() - t0,
            };
          }
          return {
            ok: true,
            module,
            action,
            output: raw.slice(0, 6000),
            latencyMs: Date.now() - t0,
          };
        }
        const limit = Math.min(Math.max(Number(args.limit) || 12, 1), 30);
        const q = String(args.query || "").trim().toLowerCase();
        const scanCap = q ? Math.max(limit * 8, 80) : limit * 3;
        const script = `
tell application "Notes"
  set outList to {}
  set idx to 0
  repeat with n in notes
    set idx to idx + 1
    if idx > ${scanCap} then exit repeat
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
          const notes = escapeAppleScriptString(String(args.notes || args.body || ""));
          const listName = escapeAppleScriptString(String(args.list || ""));
          const dueRaw = String(args.due || "").trim();
          const hasDue = Boolean(dueRaw && !Number.isNaN(Date.parse(dueRaw)));
          const dueOffset = hasDue ? parseDateOffsetSeconds(dueRaw, 3600) : 0;
          const propsExpr = hasDue
            ? `{name:"${title}", body:"${notes}", remind me date:(${appleScriptRelativeDateExpr(dueOffset)})}`
            : `{name:"${title}", body:"${notes}"}`;
          const script = listName
            ? `tell application "Reminders" to make new reminder at list "${listName}" with properties ${propsExpr}`
            : `tell application "Reminders" to make new reminder with properties ${propsExpr}`;
          await runAppleScript(script);
          return {
            ok: true,
            module,
            action,
            output: `已创建提醒事项：「${String(args.title || "Harness 提醒")}」${hasDue ? `（截止 ${dueRaw}）` : ""}`,
            latencyMs: Date.now() - t0,
          };
        }
        if (action === "complete") {
          const target = String(args.title || args.query || "").trim();
          if (!target) throw new Error("完成提醒事项需要提供 title");
          const escaped = escapeAppleScriptString(target);
          const listName = escapeAppleScriptString(String(args.list || ""));
          const scopeExpr = listName ? `reminders of list "${listName}" whose completed is false` : `reminders whose completed is false`;
          const script = `
tell application "Reminders"
  set targetList to (${scopeExpr})
  repeat with r in targetList
    set rName to (name of r as string)
    if rName is "${escaped}" or rName contains "${escaped}" then
      set completed of r to true
      return rName
    end if
  end repeat
  return ""
end tell`;
          const doneName = await runAppleScript(script);
          if (!doneName) {
            return {
              ok: false,
              module,
              action,
              output: "",
              error: `未找到未完成的提醒事项「${target}」`,
              latencyMs: Date.now() - t0,
            };
          }
          return {
            ok: true,
            module,
            action,
            output: `已标记提醒事项完成：「${doneName}」`,
            latencyMs: Date.now() - t0,
          };
        }
        const limit = Math.min(Math.max(Number(args.limit) || 15, 1), 30);
        const listName = escapeAppleScriptString(String(args.list || ""));
        const scopeExpr = listName ? `name of (reminders of list "${listName}" whose completed is false)` : `name of (reminders whose completed is false)`;
        const script = `
tell application "Reminders"
  set outList to {}
  set remList to (${scopeExpr})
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
          const calendarName = escapeAppleScriptString(String(args.calendar || ""));
          const fallbackStartSec = Math.round(Number(args.startMinutesFromNow ?? 60) * 60);
          const startSec = args.start ? parseDateOffsetSeconds(args.start, fallbackStartSec) : fallbackStartSec;
          const defaultDurSec = Math.max(15, Number(args.durationMin ?? 60)) * 60;
          const endSec = args.end
            ? Math.max(startSec + 60, parseDateOffsetSeconds(args.end, startSec + defaultDurSec))
            : startSec + defaultDurSec;
          const calTargetExpr = calendarName
            ? `set targetCal to calendar "${calendarName}"`
            : `try
    set targetCal to first calendar whose writable is true
  on error
    set targetCal to first calendar
  end try`;
          const script = `
tell application "Calendar"
  ${calTargetExpr}
  set startDt to ${appleScriptRelativeDateExpr(startSec)}
  set endDt to ${appleScriptRelativeDateExpr(endSec)}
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
        const days = Math.min(Math.max(Number(args.days) || 7, 1), 30);
        const limit = Math.min(Math.max(Number(args.limit) || 15, 1), 30);
        const calendarName = escapeAppleScriptString(String(args.calendar || ""));
        const script = `
tell application "Calendar"
  set nowDt to current date
  set endDt to nowDt + (${days} * days)
  set calNames to name of calendars
  set outLines to {}
  set evCount to 0
  repeat with c in calendars
    set cName to (name of c as string)
    if "${calendarName}" is "" or cName is "${calendarName}" then
      try
        set evs to (every event of c whose start date >= nowDt and start date <= endDt)
        repeat with ev in evs
          set evCount to evCount + 1
          if evCount > ${limit} then exit repeat
          set end of outLines to ("[" & cName & "] " & (summary of ev as string) & " @ " & ((start date of ev) as string))
        end repeat
      end try
    end if
    if evCount > ${limit} then exit repeat
  end repeat
  set AppleScript's text item delimiters to "、"
  set calSummary to calNames as string
  set AppleScript's text item delimiters to linefeed
  return "CALS:" & calSummary & linefeed & (outLines as string)
end tell`;
        const raw = await runAppleScript(script, 16_000);
        const lines = raw.split(/\r?\n/);
        const calHeader = (lines[0] || "").replace(/^CALS:/, "").trim();
        const items = lines.slice(1).map((s) => s.trim()).filter(Boolean);
        return {
          ok: true,
          module,
          action: action || "list",
          items,
          output: items.length
            ? `日历源：${calHeader || "默认"}\n未来 ${days} 天日程（${items.length} 条）：\n${items.map((x, i) => `${i + 1}. ${x}`).join("\n")}`
            : `已连通 Apple 日历（日历源：${calHeader || "默认"}），未来 ${days} 天暂无日程`,
          latencyMs: Date.now() - t0,
        };
      }

      case "macos_shortcuts": {
        if (action === "run") {
          const name = String(args.name || "").trim();
          if (!name) throw new Error("请提供要执行的快捷指令名称（name）");
          const inputText = args.input !== undefined && args.input !== null ? String(args.input) : "";
          let tmpDir: string | null = null;
          try {
            const cliArgs = ["run", name];
            if (inputText) {
              tmpDir = mkdtempSync(join(tmpdir(), "harness-sc-"));
              const inputPath = join(tmpDir, "input.txt");
              writeFileSync(inputPath, inputText, "utf8");
              cliArgs.push("-i", inputPath);
            }
            const { stdout } = await runExec("/usr/bin/shortcuts", cliArgs, 30_000);
            return {
              ok: true,
              module,
              action,
              output: stdout || `已触发 Apple 快捷指令：「${name}」`,
              latencyMs: Date.now() - t0,
            };
          } finally {
            if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
          }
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
        if (action === "draft") {
          const to = escapeAppleScriptString(String(args.to || "").trim());
          const subject = escapeAppleScriptString(String(args.subject || "Harness 邮件草稿"));
          const body = escapeAppleScriptString(String(args.body || ""));
          if (!to) throw new Error("草拟邮件需要提供收件人邮箱（to）");
          const script = `
tell application "Mail"
  set newMsg to make new outgoing message with properties {subject:"${subject}", content:"${body}", visible:true}
  tell newMsg
    make new to recipient at end of to recipients with properties {address:"${to}"}
  end tell
  activate
end tell`;
          await runAppleScript(script);
          return {
            ok: true,
            module,
            action,
            output: `已在 Apple Mail 创建草稿：收件人 ${String(args.to)}，主题「${String(args.subject || "Harness 邮件草稿")}」（未自动发送，等你审阅确认）`,
            latencyMs: Date.now() - t0,
          };
        }
        const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 25);
        const q = String(args.query || "").trim().toLowerCase();
        const scanCap = q ? Math.max(limit * 5, 40) : limit;
        const script = `
tell application "Mail"
  set unreadCnt to unread count of inbox
  set outLines to {}
  set msgs to messages of inbox
  set totalCnt to count of msgs
  if totalCnt > ${scanCap} then set totalCnt to ${scanCap}
  repeat with i from 1 to totalCnt
    set m to item i of msgs
    set flagStr to "[已读]"
    if (read status of m) is false then set flagStr to "[未读]"
    set subj to (subject of m as string)
    set sndr to (sender of m as string)
    set end of outLines to (flagStr & " " & subj & " — " & sndr)
  end repeat
  set AppleScript's text item delimiters to linefeed
  return "UNREAD:" & (unreadCnt as string) & linefeed & (outLines as string)
end tell`;
        const raw = await runAppleScript(script, 15_000);
        const lines = raw.split(/\r?\n/);
        const unreadStr = (lines[0] || "UNREAD:0").replace(/^UNREAD:/, "").trim();
        let items = lines.slice(1).map((s) => s.trim()).filter(Boolean);
        if (q) items = items.filter((s) => s.toLowerCase().includes(q));
        items = items.slice(0, limit);
        return {
          ok: true,
          module,
          action: action || "list",
          items,
          output: items.length
            ? `Apple Mail 收件箱（未读 ${unreadStr} 封，展示 ${items.length} 封）：\n${items.map((x, i) => `${i + 1}. ${x}`).join("\n")}`
            : `Apple Mail 已连通，收件箱未读 ${unreadStr} 封${q ? `（未搜索到「${args.query}」）` : ""}`,
          latencyMs: Date.now() - t0,
        };
      }

      case "macos_spotlight": {
        const query = String(args.query || "").trim();
        const scope = String(args.dir || "").trim();
        const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 60);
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
        const items = stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, limit);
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
