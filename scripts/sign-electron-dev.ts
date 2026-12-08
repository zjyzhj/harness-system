/**
 * Electron 42+ 在 macOS 上用 UNNotification，要求真签名；
 * node_modules 里自带的是 linker-signed，会失败：UNErrorDomain error 1。
 * 开发态用本机 Apple Development / 自签身份重签一次，通知才能点进会话。
 */
import { existsSync, readFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const root = process.cwd();
const electronApp = join(root, "node_modules", "electron", "dist", "Electron.app");
const electronInstaller = join(root, "node_modules", "electron", "install.js");
const internalElectronApp = join(homedir(), "Library", "Application Support", "harness-bot", "runtime", "Electron.app");
const CN_ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/";

/**
 * Electron 42+ 移除了自身的 npm postinstall 自动下载脚本，改为按需执行 electron/install.js。
 * 全新 clone 跑 bun install 时 dist/Electron.app 尚未下载，这里自动拉起 install.js，默认源失败自动切国内镜像重试。
 */
function ensureElectronDownloaded(): boolean {
  if (existsSync(electronApp)) return true;
  if (!existsSync(electronInstaller)) return false;

  const runInstaller = (extraEnv?: Record<string, string>) =>
    spawnSync(process.execPath, [electronInstaller], {
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, ...extraEnv },
    });

  console.log("[sign:electron] 未检测到 Electron.app，正在下载 Electron 运行时二进制…");
  let res = runInstaller();
  if ((res.status !== 0 || !existsSync(electronApp)) && !process.env.ELECTRON_MIRROR) {
    console.warn(`[sign:electron] 默认源下载失败，自动切换镜像重试（${CN_ELECTRON_MIRROR}）…`);
    res = runInstaller({ ELECTRON_MIRROR: CN_ELECTRON_MIRROR });
  }
  return res.status === 0 && existsSync(electronApp);
}

function codesignDv(app: string): string {
  const r = spawnSync("codesign", ["-dv", "--verbose=2", app], { encoding: "utf8" });
  return `${r.stderr ?? ""}${r.stdout ?? ""}`;
}

function pickIdentity(): string | null {
  if (process.env.HARNESS_CODESIGN_IDENTITY?.trim()) return process.env.HARNESS_CODESIGN_IDENTITY.trim();
  try {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { build?: { mac?: { identity?: string } } };
    const fromPkg = pkg.build?.mac?.identity?.trim();
    if (fromPkg && fromPkg !== "-") return fromPkg;
  } catch { /* ignore */ }
  try {
    const list = execFileSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" });
    const apple = list.match(/"(Apple Development: [^"]+)"/);
    if (apple) return apple[1];
    const any = list.match(/^\s*\d+\)\s+[A-F0-9]+\s+"([^"]+)"/m);
    if (any) return any[1];
  } catch { /* ignore */ }
  return null;
}

function registerWithLaunchServices(targetApp: string) {
  const lsregister = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
  if (existsSync(lsregister)) {
    try {
      execFileSync(lsregister, ["-f", targetApp], { stdio: "ignore" });
      console.log(`[sign:electron] 已 lsregister: ${targetApp}`);
    } catch { /* ignore */ }
  }
}

function signBundle(targetApp: string, identity: string | null, label: string) {
  const before = codesignDv(targetApp);
  const linker = /linker-signed/i.test(before);
  const adhoc = /Signature=adhoc|flags=0x2\(adhoc\)/i.test(before);

  // 已有稳定证书签名（非 linker-signed 且非 adhoc），且未强制重签时跳过，保住 TCC CDHash
  if (!linker && !adhoc && /Authority=/i.test(before) && process.env.FORCE_SIGN !== "1") {
    console.log(`[sign:electron] ${label} 已有有效证书签名，跳过`);
    console.log(before.split("\n").filter((l) => /Authority=|flags=|Identifier=/.test(l)).join("\n"));
    return;
  }

  // 没有真证书身份且当前已是 adhoc（非 linker-signed）时也不反复重签
  if (!identity) {
    if (!linker && adhoc && process.env.FORCE_SIGN !== "1") {
      console.log(`[sign:electron] ${label} 已为 adhoc 且本机无证书身份，跳过`);
      return;
    }
    console.warn("[sign:electron] 没有可用 codesign 身份。通知可能降级走 osascript（点不进会话）。");
    console.warn("  可在 Keychain 建「Apple Development」证书，或设 HARNESS_CODESIGN_IDENTITY。");
    return;
  }

  const ents = join(root, "build", "entitlements.mac.plist");
  const signArgs = (id: string) => {
    const args = ["--force", "--deep", "--sign", id];
    if (existsSync(ents)) args.push("--entitlements", ents);
    args.push(targetApp);
    return args;
  };

  console.log(`[sign:electron] 用「${identity}」重签 ${label}…`);
  try {
    execFileSync("codesign", signArgs(identity), { stdio: "inherit" });
  } catch {
    console.warn("[sign:electron] 指定身份失败，尝试 ad-hoc…");
    try {
      execFileSync("codesign", signArgs("-"), { stdio: "inherit" });
    } catch (e2) {
      console.error("[sign:electron] 签名失败", e2);
      process.exit(1);
    }
  }

  const after = codesignDv(targetApp);
  if (/linker-signed/i.test(after)) {
    console.error(`[sign:electron] ${label} 仍是 linker-signed，通知多半还会失败`);
    process.exit(1);
  }
  console.log(after.split("\n").filter((l) => /Authority=|flags=|Identifier=|Signature=/.test(l)).join("\n") || after.slice(0, 400));
  registerWithLaunchServices(targetApp);
}

function main() {
  if (process.platform !== "darwin") {
    console.log("[sign:electron] 非 macOS，跳过");
    return;
  }
  if (!ensureElectronDownloaded()) {
    console.error("[sign:electron] 未找到且无法自动下载 Electron.app（node_modules/electron/dist/）。");
    console.error("  请检查网络或手动执行：");
    console.error("  ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ bun node_modules/electron/install.js && bun run sign:electron");
    process.exit(1);
  }

  const identity = pickIdentity();
  signBundle(electronApp, identity, "node_modules Electron.app");

  // 工程在外置盘 /Volumes 时，dev-electron 实际运行的是内置盘 runtime/Electron.app，需保持同一真证书签名
  if (root.startsWith("/Volumes/") && existsSync(internalElectronApp)) {
    signBundle(internalElectronApp, identity, "内置盘 runtime/Electron.app");
  }

  console.log("[sign:electron] 完成。若仍无横幅：系统设置 → 通知 → Electron → 允许通知。首次启动钥匙串选「始终允许」。");
}

main();
