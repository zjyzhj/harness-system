/**
 * electron-builder afterSign hook（macOS Apple Notarization）。
 * 优先使用 macOS 自带 xcrun notarytool + stapler，零额外依赖：
 * - 需环境变量：APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID
 * - 未配置时优雅跳过（本地开发 / 无证构建不报错）
 */
const { execFileSync } = require("node:child_process");
const { existsSync, unlinkSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");

exports.default = async function notarizeIfConfigured(context) {
  if (context.electronPlatformName !== "darwin") return;
  const { APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID } = process.env;
  if (!APPLE_ID || !APPLE_APP_SPECIFIC_PASSWORD || !APPLE_TEAM_ID) {
    console.log("[notarize] 跳过：未配置 APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD / APPLE_TEAM_ID");
    return;
  }

  const appName = context.packager.appInfo.productFilename;
  const appPath = join(context.appOutDir, `${appName}.app`);
  if (!existsSync(appPath)) {
    throw new Error(`[notarize] 未找到待公证包：${appPath}`);
  }

  const zipPath = join(tmpdir(), `${appName}-notarize-${Date.now()}.zip`);
  console.log(`[notarize] 压缩并提交公证：${appPath}`);
  try {
    execFileSync("ditto", ["-c", "-k", "--keepParent", appPath, zipPath], { stdio: "inherit" });
    execFileSync(
      "xcrun",
      [
        "notarytool",
        "submit",
        zipPath,
        "--apple-id",
        APPLE_ID,
        "--password",
        APPLE_APP_SPECIFIC_PASSWORD,
        "--team-id",
        APPLE_TEAM_ID,
        "--wait",
      ],
      { stdio: "inherit" },
    );
    execFileSync("xcrun", ["stapler", "staple", appPath], { stdio: "inherit" });
    console.log(`[notarize] ✅ 公证并装订票据完成：${appPath}`);
  } finally {
    if (existsSync(zipPath)) {
      try { unlinkSync(zipPath); } catch {}
    }
  }
};
