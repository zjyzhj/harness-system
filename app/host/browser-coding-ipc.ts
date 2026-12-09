/**
 * Coding 终端 Presence + 内置浏览器 Presence IPC（从 app/main.ts 拆出）
 */
import { dialog, ipcMain, shell, type BrowserWindow } from "electron";
import { realpathSync } from "node:fs";
import type { BrowserPresence } from "../../core/browser-presence";
import { CliAgentPathError, resolveAgentCwd } from "../../core/cli-agent";
import { appendCodingActivity } from "../../core/coding-activity";
import type { CodingPresence, CodingPresenceView } from "../../core/coding-presence";

export interface BrowserCodingIpcDeps {
  home: string;
  codingPresence: CodingPresence;
  browserPresence: BrowserPresence;
  browserHost: {
    back?: (botId: string) => Promise<any>;
    forward?: (botId: string) => Promise<any>;
    reload?: (botId: string) => Promise<any>;
    cdpStatus?: () => Promise<any>;
    cdpConnect?: (opts?: any) => Promise<any>;
    cdpDisconnect?: () => Promise<any>;
  };
  getMainWin: () => BrowserWindow | null;
}

export function registerBrowserCodingIpc(deps: BrowserCodingIpcDeps) {
  const { home, codingPresence, browserPresence, browserHost, getMainWin } = deps;

  /** Coding 终端：仅 open→exited 记一会话，忽略 idle↔busy 抖动 */
  const codingPhaseSeen = new Map<string, CodingPresenceView["phase"]>();
  const codingSessionOpen = new Set<string>();
  codingPresence.setScreenListener((view) => {
    const key = `${view.botId}\0${view.cwd}\0${view.cli}`;
    const prev = codingPhaseSeen.get(key);
    codingPhaseSeen.set(key, view.phase);
    const alive = view.phase === "starting" || view.phase === "busy" || view.phase === "idle";
    if (alive && !codingSessionOpen.has(key) && (!prev || prev === "exited")) {
      codingSessionOpen.add(key);
      appendCodingActivity(home, {
        kind: "start",
        botId: view.botId,
        cwd: view.cwd,
        cli: view.cli,
        program: view.program?.kind === "agent" ? "agent" : "shell",
        task: view.task,
      });
    }
    if (prev && prev !== "exited" && view.phase === "exited") {
      codingSessionOpen.delete(key);
      codingPhaseSeen.delete(key);
      appendCodingActivity(home, {
        kind: "end",
        botId: view.botId,
        cwd: view.cwd,
        cli: view.cli,
        program: view.program?.kind === "agent" ? "agent" : "shell",
        reason: view.exitReason,
        durationMs: view.startedAt ? Math.max(0, (view.lastActiveAt || Date.now()) - view.startedAt) : undefined,
      });
    }
    const mainWin = getMainWin();
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("coding:screen", view);
  });

  const codingBytes = new Map<string, { botId: string; cwd: string; data: string; seq: number; timer: ReturnType<typeof setTimeout> }>();
  codingPresence.setBytesListener((e) => {
    const mainWin = getMainWin();
    if (!mainWin || mainWin.isDestroyed()) return;
    const key = `${e.botId}\0${e.cwd}`;
    const cur = codingBytes.get(key);
    if (cur) {
      cur.data += e.data;
      cur.seq = e.seq;
      return;
    }
    const slot = {
      botId: e.botId,
      cwd: e.cwd,
      data: e.data,
      seq: e.seq,
      timer: setTimeout(() => {
        const pending = codingBytes.get(key);
        codingBytes.delete(key);
        const w = getMainWin();
        if (!pending || !w || w.isDestroyed()) return;
        w.webContents.send("coding:bytes", { botId: pending.botId, cwd: pending.cwd, data: pending.data, seq: pending.seq });
      }, 80),
    };
    slot.timer.unref?.();
    codingBytes.set(key, slot);
  });

  ipcMain.handle("coding:presence", (_e, botId: string) => codingPresence.snapshot(botId) ?? null);
  ipcMain.handle("coding:list", (_e, botId: string) => codingPresence.list(botId));
  ipcMain.handle("coding:focus", (_e, botId: string, cwd: string) => codingPresence.focus(botId, String(cwd ?? "")) ?? null);
  ipcMain.handle("coding:open", (_e, botId: string, cwd: string) => {
    const raw = String(cwd ?? "").trim();
    if (!raw) return { error: "请先选择工程目录，再点打开。" };
    let dir: string;
    try {
      dir = resolveAgentCwd(raw, { harnessHome: home });
    } catch (e) {
      return { error: e instanceof CliAgentPathError || e instanceof Error ? e.message : String(e) };
    }
    return codingPresence.openShell(botId, dir, { mode: "shell" });
  });
  ipcMain.handle("coding:replay", (_e, botId: string, cwd?: string) => codingPresence.replay(botId, cwd));
  ipcMain.handle("coding:resize", (_e, botId: string, cols: number, rows: number, cwd?: string) => {
    codingPresence.resize(botId, Number(cols), Number(rows), cwd);
    return { ok: true as const };
  });
  ipcMain.handle("coding:stop", (_e, botId: string, cwd?: string) => {
    codingPresence.stop(botId, "你结束了这个终端", cwd);
    return codingPresence.snapshot(botId);
  });
  ipcMain.handle("coding:write", (_e, botId: string, data: string, cwd?: string) => ({
    ok: codingPresence.writeRaw(botId, String(data ?? ""), cwd),
  }));
  ipcMain.handle("coding:pickDir", async () => {
    const mainWin = getMainWin();
    const r = await dialog.showOpenDialog(mainWin!, { title: "选择工程目录", properties: ["openDirectory"] });
    if (r.canceled || !r.filePaths[0]) return null;
    try { return realpathSync(r.filePaths[0]); } catch { return r.filePaths[0]; }
  });

  browserPresence.setStateListener((state) => {
    const mainWin = getMainWin();
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("browser:state", state);
  });
  ipcMain.handle("browser:state", (_e, botId: string) => browserPresence.snapshot(String(botId ?? "")) ?? null);
  ipcMain.handle("browser:list", () => browserPresence.list());
  ipcMain.handle("browser:open", async (_e, botId: string, url?: string) => {
    const id = String(botId ?? "");
    if (!id) return { ok: false, error: "缺少 botId" };
    return browserPresence.open(id, url ? String(url) : undefined);
  });
  ipcMain.handle("browser:goto", async (_e, botId: string, url: string) => browserPresence.goto(String(botId ?? ""), String(url ?? "")));
  ipcMain.handle("browser:stop", async (_e, botId: string) => browserPresence.stop(String(botId ?? "")));
  ipcMain.handle("browser:focus", (_e, botId: string) => browserPresence.focus(String(botId ?? "")));
  ipcMain.handle("browser:show", (_e, botId: string, on: boolean) => {
    browserPresence.show(String(botId ?? ""), !!on);
    return { ok: true as const };
  });
  ipcMain.handle("browser:bounds", (_e, botId: string, bounds: { x: number; y: number; width: number; height: number }) => {
    browserPresence.setBounds(String(botId ?? ""), {
      x: Math.round(Number(bounds?.x) || 0),
      y: Math.round(Number(bounds?.y) || 0),
      width: Math.round(Number(bounds?.width) || 0),
      height: Math.round(Number(bounds?.height) || 0),
    });
    return { ok: true as const };
  });
  ipcMain.handle("browser:back", async (_e, botId: string) => (await browserHost.back?.(String(botId ?? ""))) ?? { ok: false, error: "不支持后退" });
  ipcMain.handle("browser:forward", async (_e, botId: string) => (await browserHost.forward?.(String(botId ?? ""))) ?? { ok: false, error: "不支持前进" });
  ipcMain.handle("browser:reload", async (_e, botId: string) => (await browserHost.reload?.(String(botId ?? ""))) ?? { ok: false, error: "不支持刷新" });
  ipcMain.handle("browser:tabs", async (_e, botId: string) => browserPresence.listTabs(String(botId ?? "")));
  ipcMain.handle("browser:newTab", async (_e, botId: string, url?: string) => browserPresence.newTab(String(botId ?? ""), url ? String(url) : undefined));
  ipcMain.handle("browser:switchTab", async (_e, botId: string, tabId: string) => browserPresence.switchTab(String(botId ?? ""), String(tabId ?? "")));
  ipcMain.handle("browser:closeTab", async (_e, botId: string, tabId?: string) => browserPresence.closeTab(String(botId ?? ""), tabId ? String(tabId) : undefined));
  ipcMain.handle("browser:console", async (_e, botId: string, opts?: any) => browserPresence.consoleLogs(String(botId ?? ""), opts));
  ipcMain.handle("browser:network", async (_e, botId: string, opts?: any) => browserPresence.networkLogs(String(botId ?? ""), opts));
  ipcMain.handle("browser:downloads", async (_e, botId: string) => browserPresence.downloads(String(botId ?? "")));
  ipcMain.handle("browser:screenshot", async (_e, botId: string, opts?: { annotate?: boolean }) =>
    browserPresence.screenshot(String(botId ?? ""), opts),
  );
  ipcMain.handle("browser:pdf", async (_e, botId: string, opts?: { filename?: string; landscape?: boolean }) =>
    browserPresence.pdf(String(botId ?? ""), opts),
  );
  ipcMain.handle("browser:clearSession", async (_e, botId: string) => browserPresence.clearSession(String(botId ?? "")));
  ipcMain.handle("browser:cdpStatus", async () => (await browserHost.cdpStatus?.()) ?? { enabled: false, connected: false, port: 9222, tabCount: 0, installedBrowsers: [] });
  ipcMain.handle("browser:cdpConnect", async (_e, opts?: any) => (await browserHost.cdpConnect?.(opts)) ?? { enabled: false, connected: false, error: "不支持 CDP" });
  ipcMain.handle("browser:cdpDisconnect", async () => (await browserHost.cdpDisconnect?.()) ?? { enabled: false, connected: false });
  ipcMain.handle("browser:openExternal", async (_e, url: string) => {
    const u = String(url ?? "").trim();
    if (!/^https?:\/\//i.test(u)) return { ok: false, error: "仅支持打开 http/https 链接" };
    await shell.openExternal(u);
    return { ok: true as const };
  });
}
