import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CloudDesktopBackend,
  HostDesktopBackend,
  LocalLinuxDesktopBackend,
  OffDesktopBackend,
  detectContainerEngine,
  normalizeComputerPlacement,
} from "../core/desktop-backend";
import { HostLock } from "../core/host-lock";

describe("电脑后端（V）", () => {
  test("placement 归一化", () => {
    expect(normalizeComputerPlacement("host")).toBe("host");
    expect(normalizeComputerPlacement("desktop-local")).toBe("desktop-local");
    expect(normalizeComputerPlacement("nope")).toBe("off");
  });

  test("off / cloud 说明原因", async () => {
    const off = new OffDesktopBackend();
    expect((await off.status("b")).phase).toBe("off");
    const cloud = new CloudDesktopBackend();
    const st = await cloud.start("b");
    expect(st.phase).toBe("unavailable");
    expect(st.reason).toContain("尚未接通");
  });

  test("本地 Linux：无引擎时 unavailable", async () => {
    const home = mkdtempSync(join(tmpdir(), "hs-desk-"));
    const local = new LocalLinuxDesktopBackend({ home });
    // 强制当作无引擎：若本机真有 docker 则 start 可能成功，两种都可接受
    const eng = await detectContainerEngine();
    const st = await local.status("bot1");
    expect(st.placement).toBe("desktop-local");
    if (eng.engine === "none") {
      expect(st.phase).toBe("unavailable");
      expect(String(st.reason)).toMatch(/Docker|Podman/);
      const fr = await local.frame("bot1");
      expect(fr.ok).toBe(false);
    } else {
      expect(["off", "ready", "unavailable", "error", "starting"]).toContain(st.phase);
    }
  });

  test("本地独占 / 未就绪时输入被拒", async () => {
    const home = mkdtempSync(join(tmpdir(), "hs-desk-"));
    const local = new LocalLinuxDesktopBackend({ home });
    await local.exclusive("a", true, "user");
    const r = await local.input("a", { type: "text", data: "hi" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/接管|独占|就绪|Docker|Podman/);
  });

  test("host：仅预览可用时仍 ready，actingOk=false", async () => {
    const host = new HostDesktopBackend({
      hostLock: new HostLock(),
      botName: (id) => id,
      frame: async () => ({ ok: true, dataUrl: "data:," }),
      computerUseOk: () => ({
        ok: true,
        previewOk: true,
        actingOk: false,
        reason: "可预览；点控还需要辅助功能权限",
      }),
    });
    const st = await host.status("b1") as any;
    expect(st.phase).toBe("ready");
    expect(st.previewOk).toBe(true);
    expect(st.actingOk).toBe(false);
    expect(st.safetyHint).toMatch(/预览/);
    expect(st.runLabel).toBe("recording");
  });
});
