import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConsentCenter } from "../core/consent-center";

describe("G15 requestFsWrite", () => {
  let home: string;
  let consent: ConsentCenter;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "harness-fsw-"));
    consent = new ConsentCenter(home);
  });

  afterEach(() => {
    try { rmSync(home, { recursive: true, force: true }); } catch { /* */ }
  });

  test("已信任目录直接放行", async () => {
    const root = join(home, "proj");
    consent.grantCliAgentPath("bot1", root);
    const r = await consent.requestFsWrite("bot1", root, `写 ${root}/a.ts`);
    expect(r.granted).toBe(true);
    expect(r.viaPathGrant).toBe(true);
  });

  test("总是允许此目录后写入目录信任", async () => {
    const root = join(home, "proj2");
    consent.decider = async () => "allow-command" as const;
    const r = await consent.requestFsWrite("bot1", root, `写 ${root}/b.ts`, {
      suggestAllowRule: `写文件 ${root}`,
    });
    expect(r.granted).toBe(true);
    expect(r.remembered).toBe(true);
    expect(consent.hasCodingDir("bot1", root)).toBe(true);
    const again = await consent.requestFsWrite("bot1", join(root, "sub"), `写子路径`);
    expect(again.granted).toBe(true);
    expect(again.viaPathGrant).toBe(true);
  });

  test("拒绝则不写信任", async () => {
    const root = join(home, "proj3");
    consent.decider = async () => "deny" as const;
    const r = await consent.requestFsWrite("bot1", root, `写 ${root}`);
    expect(r.granted).toBe(false);
    expect(consent.hasCodingDir("bot1", root)).toBe(false);
  });

  test("Auto 模式写仓仍要问（G16；仅 Always 免问）", async () => {
    const root = join(home, "proj-auto");
    consent.setPermissionMode("bot1", "auto");
    let asked = 0;
    consent.decider = async () => {
      asked++;
      return "allow-once" as const;
    };
    const r = await consent.requestFsWrite("bot1", root, `写 ${root}`);
    expect(r.granted).toBe(true);
    expect(asked).toBe(1);

    consent.setPermissionMode("bot1", "always");
    asked = 0;
    const r2 = await consent.requestFsWrite("bot1", join(home, "proj-always"), `写`);
    expect(r2.granted).toBe(true);
    expect(asked).toBe(0);
  });
});
