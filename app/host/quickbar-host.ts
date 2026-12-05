/**
 * 全局 ⌥Space 悬浮快问条（Spotlight Quick Bar + 框选截图 + 剪贴板历史）
 * 从 app/main.ts 拆出，独立管理生命周期与 IPC。
 */
import { app, BrowserWindow, clipboard, desktopCapturer, ipcMain, nativeImage, screen } from "electron";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Store } from "../../core/store";

export interface QuickBarDeps {
  distDir: string;
  workspace: string;
  store: Store;
  getMainWin: () => BrowserWindow | null;
  openMainPanel: () => void;
  sendUi: (channel: string, payload: unknown) => void;
}

export function registerQuickBarHost(deps: QuickBarDeps) {
  const { distDir, workspace, store, getMainWin, openMainPanel, sendUi } = deps;
  let quickBarWin: BrowserWindow | null = null;
  let quickBarCapturing = false;
  const clipboardHistory: Array<{ id: string; text: string; at: number }> = [];
  let lastClipText = "";
  let clipTimer: ReturnType<typeof setInterval> | null = null;

  function noteClipboardNow(): string {
    try {
      const raw = clipboard.readText() || "";
      const trimmed = raw.trim();
      if (!trimmed || trimmed.length > 20_000) return raw;
      if (trimmed !== lastClipText) {
        lastClipText = trimmed;
        const idx = clipboardHistory.findIndex((x) => x.text === trimmed);
        if (idx >= 0) clipboardHistory.splice(idx, 1);
        clipboardHistory.unshift({ id: `cb_${Date.now().toString(36)}_${clipboardHistory.length}`, text: trimmed, at: Date.now() });
        if (clipboardHistory.length > 20) clipboardHistory.length = 20;
      }
      return raw;
    } catch {
      return "";
    }
  }

  function startClipboardWatcher(): void {
    if (clipTimer) return;
    noteClipboardNow();
    clipTimer = setInterval(() => { noteClipboardNow(); }, 1200);
    clipTimer.unref?.();
  }

  app.on("before-quit", () => {
    if (clipTimer) { clearInterval(clipTimer); clipTimer = null; }
  });

  function createQuickBarWindow(): BrowserWindow {
    const cursor = screen.getCursorScreenPoint();
    const disp = screen.getDisplayNearestPoint(cursor);
    const w = 660;
    const h = 158;
    const x = Math.round(disp.workArea.x + (disp.workArea.width - w) / 2);
    const y = Math.round(disp.workArea.y + Math.max(60, disp.workArea.height * 0.15));
    const win = new BrowserWindow({
      width: w,
      height: h,
      x,
      y,
      frame: false,
      transparent: true,
      resizable: false,
      movable: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      hasShadow: true,
      show: false,
      webPreferences: {
        preload: join(distDir, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.loadFile(join(distDir, "renderer/quickbar.html"));
    win.on("blur", () => {
      if (!quickBarCapturing && !win.isDestroyed()) win.hide();
    });
    win.on("closed", () => {
      if (quickBarWin === win) quickBarWin = null;
    });
    quickBarWin = win;
    return win;
  }

  function toggleQuickBar(): void {
    noteClipboardNow();
    if (!quickBarWin || quickBarWin.isDestroyed()) {
      const win = createQuickBarWindow();
      win.once("ready-to-show", () => {
        if (!win.isDestroyed()) {
          win.show();
          win.focus();
        }
      });
      return;
    }
    if (quickBarWin.isVisible()) {
      quickBarWin.hide();
    } else {
      const cursor = screen.getCursorScreenPoint();
      const disp = screen.getDisplayNearestPoint(cursor);
      const [w] = quickBarWin.getSize();
      const x = Math.round(disp.workArea.x + (disp.workArea.width - w) / 2);
      const y = Math.round(disp.workArea.y + Math.max(60, disp.workArea.height * 0.15));
      quickBarWin.setPosition(x, y);
      quickBarWin.show();
      quickBarWin.focus();
    }
  }

  ipcMain.handle("quickbar:toggle", () => { toggleQuickBar(); return { ok: true }; });
  ipcMain.handle("quickbar:hide", () => { if (quickBarWin && !quickBarWin.isDestroyed()) quickBarWin.hide(); return { ok: true }; });
  ipcMain.handle("quickbar:resize", (_e, height: number) => {
    if (!quickBarWin || quickBarWin.isDestroyed()) return;
    const [w] = quickBarWin.getSize();
    const nextH = Math.max(150, Math.min(560, Math.round(Number(height) || 158)));
    quickBarWin.setSize(w, nextH, true);
  });
  ipcMain.handle("quickbar:clipboard", () => noteClipboardNow());
  ipcMain.handle("quickbar:clipboardHistory", () => {
    noteClipboardNow();
    return [...clipboardHistory];
  });
  ipcMain.handle("quickbar:clearClipboardHistory", () => {
    clipboardHistory.length = 0;
    lastClipText = "";
    return { ok: true };
  });
  ipcMain.handle("quickbar:captureRegion", async () => {
    const wasVisible = !!quickBarWin?.isVisible();
    quickBarCapturing = true;
    if (wasVisible) quickBarWin?.hide();
    await new Promise((r) => setTimeout(r, 120));
    const dir = join(workspace, "screenshots");
    mkdirSync(dir, { recursive: true });
    const pngPath = join(dir, `region-${Date.now()}.png`);
    try {
      const { execFile } = await import("node:child_process");
      await new Promise<void>((resolve, reject) => {
        execFile("/usr/sbin/screencapture", ["-i", "-x", pngPath], { timeout: 120_000 }, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      if (!existsSync(pngPath) || statSync(pngPath).size === 0) return { cancelled: true };
      const img = nativeImage.createFromPath(pngPath);
      const jpeg = img.isEmpty() ? null : img.toJPEG(86);
      const dataUrl = jpeg && jpeg.length
        ? `data:image/jpeg;base64,${jpeg.toString("base64")}`
        : `data:image/png;base64,${readFileSync(pngPath).toString("base64")}`;
      return { path: pngPath, dataUrl };
    } catch {
      return { cancelled: true };
    } finally {
      quickBarCapturing = false;
      if (wasVisible && quickBarWin && !quickBarWin.isDestroyed()) {
        quickBarWin.show();
        quickBarWin.focus();
      }
    }
  });
  ipcMain.handle("quickbar:captureScreen", async () => {
    const wasVisible = !!quickBarWin?.isVisible();
    quickBarCapturing = true;
    if (wasVisible) quickBarWin?.hide();
    await new Promise((r) => setTimeout(r, 120));
    try {
      const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1440, height: 900 } });
      const src = sources[0];
      if (!src) return null;
      const jpeg = src.thumbnail.toJPEG(82);
      const dir = join(workspace, "screenshots");
      mkdirSync(dir, { recursive: true });
      const filePath = join(dir, `quickbar-${Date.now()}.jpg`);
      writeFileSync(filePath, jpeg);
      return { path: filePath, dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}` };
    } catch {
      return null;
    } finally {
      quickBarCapturing = false;
      if (wasVisible && quickBarWin && !quickBarWin.isDestroyed()) {
        quickBarWin.show();
        quickBarWin.focus();
      }
    }
  });
  ipcMain.handle("quickbar:openInMain", (_e, botId: string, sessionId?: string | null) => {
    if (quickBarWin && !quickBarWin.isDestroyed()) quickBarWin.hide();
    if (sessionId) {
      const sid = String(sessionId);
      if (store.getSession(sid)) {
        store.patchSession(sid, { userThread: true });
        sendUi("threads:changed", { botId: store.getSession(sid)?.botId ?? botId });
      }
    }
    openMainPanel();
    const mainWin = getMainWin();
    if (mainWin && !mainWin.isDestroyed() && sessionId) {
      mainWin.webContents.send("window:open-session", String(sessionId));
    }
    return { ok: true, botId, sessionId };
  });

  return { toggleQuickBar, startClipboardWatcher, getWindow: () => quickBarWin };
}
