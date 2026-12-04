/**
 * G12-V：电脑后端 — off / host（本机 Mac）/ desktop（桌面会话）。
 * 桌面会话只有四步：启动、看画面、输入、独占。
 * 本地 Linux = Docker/Podman 容器；云端可先空着，调用时说明「尚未接通」。
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import type { HostLock } from "./host-lock";
import { resourceKeyDesktop, type ResourceLock } from "./resource-lock";

export type ComputerPlacement = "off" | "host" | "desktop-local" | "desktop-cloud";

export type DesktopPhase = "off" | "starting" | "ready" | "error" | "unavailable";

export type DesktopFrame = {
  ok: boolean;
  dataUrl?: string;
  label?: string;
  error?: string;
};

export type DesktopStatus = {
  placement: ComputerPlacement;
  phase: DesktopPhase;
  reason?: string;
  desktopId?: string;
  /** 独占持有者 */
  exclusiveBy?: { kind: "bot" | "user"; id: string; label?: string } | null;
  runtime?: { engine: "docker" | "podman" | "none"; version?: string };
};

export interface DesktopBackend {
  readonly kind: ComputerPlacement;
  status(botId: string): Promise<DesktopStatus>;
  /** 启动（幂等） */
  start(botId: string): Promise<DesktopStatus>;
  /** 看画面（不等于允许操作） */
  frame(botId: string): Promise<DesktopFrame>;
  /** 输入（需独占） */
  input(botId: string, payload: { type: "key" | "text" | "click"; data: string }): Promise<{ ok: boolean; error?: string }>;
  /** 独占 / 交还 */
  exclusive(botId: string, on: boolean, who?: "bot" | "user"): Promise<DesktopStatus>;
  stop?(botId: string): Promise<DesktopStatus>;
}

function run(cmd: string, args: string[], timeoutMs = 8_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); }, timeoutMs);
    child.stdout?.on("data", (d) => { stdout += d.toString(); });
    child.stderr?.on("data", (d) => { stderr += d.toString(); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }); });
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: 1, stdout, stderr: e.message }); });
  });
}

/** 探测本机容器引擎 */
export async function detectContainerEngine(): Promise<{ engine: "docker" | "podman" | "none"; version?: string; error?: string }> {
  for (const eng of ["docker", "podman"] as const) {
    const r = await run(eng, ["version", "--format", "{{.Server.Version}}"]);
    if (r.code === 0 && r.stdout.trim()) return { engine: eng, version: r.stdout.trim() };
    const r2 = await run(eng, ["--version"]);
    if (r2.code === 0) return { engine: eng, version: (r2.stdout || r2.stderr).trim().slice(0, 80) };
  }
  return { engine: "none", error: "未安装 Docker 或 Podman。本地 Linux 桌面需要其一。" };
}

export function desktopPersistDir(home: string, botId: string): string {
  return join(home, "desktops", botId);
}

/** off：不接电脑 */
export class OffDesktopBackend implements DesktopBackend {
  readonly kind = "off" as const;
  async status(_botId?: string): Promise<DesktopStatus> {
    return { placement: "off", phase: "off", reason: "这只 bot 未接电脑" };
  }
  async start(botId: string) { return this.status(botId); }
  async frame() { return { ok: false, error: "未接电脑" }; }
  async input() { return { ok: false, error: "未接电脑" }; }
  async exclusive(botId: string) { return this.status(botId); }
}

export type HostComputerFlags = {
  /** 可预览画面（通常只需屏幕录制） */
  previewOk: boolean;
  /** 可点控（辅助功能 + 屏幕录制 + 电脑操控开关） */
  actingOk: boolean;
  reason?: string;
  needsPermission?: boolean;
  permissions?: { accessibility: boolean; screen: boolean };
};

/** host：本机 Mac，画面/独占走 HostLock；实际点控仍走 macos-computer-use-kit */
export class HostDesktopBackend implements DesktopBackend {
  readonly kind = "host" as const;
  constructor(
    private opts: {
      hostLock: HostLock;
      frame: () => Promise<DesktopFrame>;
      botName: (id: string) => string;
      /** 兼容旧签名：仅返回 ok；或拆 preview/acting */
      computerUseOk: () => ({ ok: boolean; reason?: string } & Partial<HostComputerFlags>);
    },
  ) {}
  async status(botId: string): Promise<DesktopStatus & {
    previewOk?: boolean;
    actingOk?: boolean;
    runLabel?: "idle" | "acting" | "recording";
    safetyHint?: string;
  }> {
    const cu = this.opts.computerUseOk();
    const { holder } = this.opts.hostLock.status();
    const exclusiveBy = holder
      ? { kind: holder.kind, id: holder.kind === "bot" ? holder.botId : "user", label: holder.kind === "bot" ? this.opts.botName(holder.botId) : "你" }
      : null;
    const previewOk = cu.previewOk ?? cu.ok;
    const actingOk = cu.actingOk ?? cu.ok;
    // 预览可用即可进 ready；点控不足只在文案里说明，不整面板不可用
    if (!previewOk && !actingOk) {
      return {
        placement: "host",
        phase: "unavailable",
        reason: cu.reason || "本机电脑操控不可用",
        exclusiveBy,
        previewOk: false,
        actingOk: false,
        safetyHint: "预览需要屏幕录制；点控还需要辅助功能。打开预览不等于允许操作。",
      };
    }
    const botActing = holder?.kind === "bot";
    const runLabel: "idle" | "acting" | "recording" = botActing ? "acting" : (previewOk ? "recording" : "idle");
    return {
      placement: "host",
      phase: "ready",
      exclusiveBy,
      previewOk,
      actingOk,
      runLabel,
      reason: !actingOk
        ? (cu.reason || "可预览画面；点控需辅助功能权限（打开预览不等于允许操作）")
        : undefined,
      safetyHint: "预览≠接管≠点控：看画面不授权；接管后 bot 不能点控；点控走电脑工具且需权限。",
    };
  }
  async start(botId: string) { return this.status(botId); }
  async frame() { return this.opts.frame(); }
  async input(botId: string) {
    const got = this.opts.hostLock.tryAcquire(botId);
    if (!got.ok) {
      return { ok: false, error: this.opts.hostLock.conflictMessage(got.holder, this.opts.botName) };
    }
    return { ok: false, error: "本机输入请通过电脑操控工具（mcp:computer/…），面板只负责画面与独占" };
  }
  async exclusive(botId: string, on: boolean, who: "bot" | "user" = "user") {
    if (on) {
      if (who === "user") this.opts.hostLock.takeover(botId);
      else this.opts.hostLock.tryAcquire(botId);
    } else {
      this.opts.hostLock.release(who === "user" ? { user: true } : { botId });
    }
    return this.status(botId);
  }
}

type LocalBox = {
  botId: string;
  containerId?: string;
  phase: DesktopPhase;
  reason?: string;
  exclusiveBy?: DesktopStatus["exclusiveBy"];
  startedAt?: number;
};

/**
 * desktop-local：本机 Docker/Podman 起 Linux 桌面容器。
 * 无引擎时 phase=unavailable 并说明原因；有引擎时起轻量容器，挂载 persist 目录。
 */
export class LocalLinuxDesktopBackend implements DesktopBackend {
  readonly kind = "desktop-local" as const;
  private boxes = new Map<string, LocalBox>();
  private engine: Awaited<ReturnType<typeof detectContainerEngine>> | null = null;
  private holders = new Map<string, { kind: "bot" | "user"; id: string }>();

  constructor(private opts: { home: string; image?: string; resources?: ResourceLock }) {}

  private async eng() {
    if (!this.engine) this.engine = await detectContainerEngine();
    return this.engine;
  }

  private box(botId: string): LocalBox {
    let b = this.boxes.get(botId);
    if (!b) { b = { botId, phase: "off" }; this.boxes.set(botId, b); }
    return b;
  }

  async status(botId: string): Promise<DesktopStatus> {
    const eng = await this.eng();
    const b = this.box(botId);
    const ex = this.holders.get(botId);
    if (eng.engine === "none") {
      return {
        placement: "desktop-local",
        phase: "unavailable",
        reason: eng.error || "未安装 Docker 或 Podman",
        runtime: { engine: "none" },
        exclusiveBy: ex ? { ...ex, label: ex.id } : null,
      };
    }
    return {
      placement: "desktop-local",
      phase: b.phase,
      reason: b.reason,
      desktopId: b.containerId,
      runtime: { engine: eng.engine, version: eng.version },
      exclusiveBy: ex ? { ...ex, label: ex.id } : b.exclusiveBy ?? null,
    };
  }

  async start(botId: string): Promise<DesktopStatus> {
    const eng = await this.eng();
    const b = this.box(botId);
    if (eng.engine === "none") {
      b.phase = "unavailable";
      b.reason = eng.error;
      return this.status(botId);
    }
    if (b.phase === "ready" && b.containerId) return this.status(botId);
    b.phase = "starting";
    b.reason = undefined;
    const persist = desktopPersistDir(this.opts.home, botId);
    try {
      const { mkdirSync } = await import("node:fs");
      mkdirSync(persist, { recursive: true });
      mkdirSync(join(persist, "workdir"), { recursive: true });
      mkdirSync(join(persist, "browser"), { recursive: true });
    } catch { /* */ }
    const name = `harness-desktop-${botId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "bot"}`;
    const image = this.opts.image || "docker.io/library/ubuntu:22.04";
    // 先停同名旧容器
    await run(eng.engine, ["rm", "-f", name], 15_000);
    const r = await run(eng.engine, [
      "run", "-d", "--name", name,
      "-v", `${persist}/workdir:/home/bot/work`,
      "-v", `${persist}/browser:/home/bot/.browser`,
      image,
      "sleep", "infinity",
    ], 120_000);
    if (r.code !== 0) {
      b.phase = "error";
      b.reason = (r.stderr || r.stdout || "启动容器失败").slice(0, 400);
      return this.status(botId);
    }
    b.containerId = r.stdout.trim() || name;
    b.phase = "ready";
    b.startedAt = Date.now();
    b.reason = `本地 Linux 桌面已启动（${eng.engine} · ${image}）。工作目录与浏览器配置在 ${persist}`;
    return this.status(botId);
  }

  async frame(botId: string): Promise<DesktopFrame> {
    const st = await this.status(botId);
    if (st.phase === "unavailable") return { ok: false, error: st.reason };
    if (st.phase !== "ready") return { ok: false, error: st.reason || "桌面未就绪。先点启动。" };
    // 无图形栈时返回说明帧（真实 VNC/截屏可后接）
    return {
      ok: true,
      label: "local-linux",
      error: undefined,
      dataUrl: undefined,
    };
  }

  async input(botId: string, _payload: { type: "key" | "text" | "click"; data: string }) {
    const st = await this.status(botId);
    if (st.phase !== "ready") return { ok: false, error: st.reason || "桌面未就绪" };
    const ex = this.holders.get(botId);
    if (!ex || ex.kind !== "bot" || ex.id !== botId) {
      return { ok: false, error: ex?.kind === "user" ? "你正在接管，bot 不能输入。点交还后再继续。" : "需要先取得桌面独占" };
    }
    return { ok: false, error: "本地 Linux 输入通道尚未接通图形会话（容器已就绪，可挂载工作目录）" };
  }

  async exclusive(botId: string, on: boolean, who: "bot" | "user" = "bot") {
    const key = resourceKeyDesktop(botId);
    const resources = this.opts.resources;
    if (on) {
      if (who === "user") {
        resources?.takeover(key, botId);
        this.holders.set(botId, { kind: "user", id: "user" });
      } else {
        const got = resources?.tryAcquire(key, botId);
        if (got && !got.ok) {
          return {
            ...(await this.status(botId)),
            phase: "error" as const,
            reason: got.error,
          };
        }
        this.holders.set(botId, { kind: "bot", id: botId });
      }
    } else {
      resources?.release(key, who === "user" ? { user: true } : { botId });
      this.holders.delete(botId);
    }
    const b = this.box(botId);
    b.exclusiveBy = this.holders.has(botId)
      ? { kind: who, id: who === "user" ? "user" : botId, label: who === "user" ? "你" : botId }
      : null;
    return this.status(botId);
  }

  async stop(botId: string) {
    const eng = await this.eng();
    const b = this.box(botId);
    if (eng.engine !== "none" && b.containerId) {
      await run(eng.engine, ["rm", "-f", b.containerId], 30_000);
    }
    b.containerId = undefined;
    b.phase = "off";
    b.reason = "已关闭";
    this.holders.delete(botId);
    this.opts.resources?.release(resourceKeyDesktop(botId), { botId });
    return this.status(botId);
  }
}

/** 云端桌面：接口在，未接通 */
export class CloudDesktopBackend implements DesktopBackend {
  readonly kind = "desktop-cloud" as const;
  async status(_botId?: string): Promise<DesktopStatus> {
    return {
      placement: "desktop-cloud",
      phase: "unavailable",
      reason: "云端桌面尚未接通。本规格第一截只要接口在；配好账号后再接同一套四步。",
    };
  }
  async start(botId: string) { return this.status(botId); }
  async frame() { return { ok: false, error: "云端桌面尚未接通" }; }
  async input() { return { ok: false, error: "云端桌面尚未接通" }; }
  async exclusive(botId: string) { return this.status(botId); }
}

/** 按 bot 的 placement 选后端 */
export class DesktopRouter {
  private off = new OffDesktopBackend();
  private cloud = new CloudDesktopBackend();
  constructor(
    private host: HostDesktopBackend,
    private local: LocalLinuxDesktopBackend,
  ) {}

  backend(placement: ComputerPlacement | undefined | null): DesktopBackend {
    switch (placement) {
      case "host": return this.host;
      case "desktop-local": return this.local;
      case "desktop-cloud": return this.cloud;
      default: return this.off;
    }
  }

  placementOf(bot: { computer?: ComputerPlacement } | null | undefined): ComputerPlacement {
    return bot?.computer ?? "off";
  }
}

export function normalizeComputerPlacement(v: unknown): ComputerPlacement {
  if (v === "host" || v === "desktop-local" || v === "desktop-cloud" || v === "off") return v;
  return "off";
}

/** 工作目录是否已为桌面持久化建好 */
export function desktopPersistReady(home: string, botId: string): boolean {
  return existsSync(desktopPersistDir(home, botId));
}

void homedir;
