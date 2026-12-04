/**
 * G14 Wave 4 — 旅程静态门禁（不启 Electron）
 * 用法：bun run scripts/smoke-g14-journeys.ts
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const fails: string[] = [];

function ok(cond: boolean, msg: string) {
  if (!cond) fails.push(msg);
  else console.log("✓", msg);
}

const statusDict = readFileSync(join(root, "core/status-dict.ts"), "utf8");
ok(statusDict.includes('waiting: "等你"'), "J3 词典含「等你」");
ok(statusDict.includes('running: "工作中"'), "J3 词典含「工作中」");

const style = readFileSync(join(root, "app/renderer/style.css"), "utf8");
ok(style.includes("--st-waiting"), "Wave0 --st-*");
ok(style.includes("prefers-reduced-motion"), "reduce-motion");
ok(style.includes(".busy-bar"), "J3 BusyBar");
ok(!style.includes(".bot-list.inbox-open > .bot-item"), "J2 收件箱不藏 bot");
ok(style.includes("纸感") || style.includes("backdrop-filter"), "S15 灯箱纸感");

const index = readFileSync(join(root, "app/renderer/index.html"), "utf8");
ok(index.includes("status-dict.js"), "status-dict 脚本");
ok(index.includes("inline-error.js"), "InlineError 脚本");
ok(index.includes("busy-bar"), "BusyBar DOM");
ok(index.includes("empty-steps"), "J1 空态步骤");

const pet = readFileSync(join(root, "app/renderer/pet.css"), "utf8");
ok(pet.includes("--pet-acc: #2f8f4e"), "J7 宠物去紫主识别");
ok(pet.includes("prefers-reduced-motion"), "J7 宠物 reduce-motion");

const main = readFileSync(join(root, "app/main.ts"), "utf8");
// 菜单文案是 `打开${waitLab}`，waitLab ← statusLabelOf("waiting") →「等你」；点选发 inbox:openNeeds
ok(
  main.includes("打开主控面板")
    && main.includes("打开${waitLab}")
    && main.includes('statusLabelOf("waiting")')
    && main.includes("inbox:openNeeds")
    && main.includes("openWaitingFromShell")
    && main.includes("dock?.setMenu")
    && main.includes('tray.on("click"')
    && main.includes("trayPrimaryAction")
    && main.includes("SIGUSR2")
    && main.includes("tray-fire.json")
    && main.includes("popUpContextMenu")
    && main.includes("setContextMenu(null"),
  "J8 托盘打开等你",
);
ok(main.includes("notifyTitle") && main.includes("notify:chip"), "S40 通知标题模板");
ok(
  readFileSync(join(root, "app/renderer/chat-blocks.js"), "utf8").includes("showNotifyChip")
    && readFileSync(join(root, "app/renderer/style.css"), "utf8").includes(".notify-chip"),
  "S40 osascript 可点落点条",
);

const settings = readFileSync(join(root, "app/renderer/settings-pages.js"), "utf8");
ok(settings.includes("1 · 应用") && settings.includes("cn-adv-toggle"), "J5 Connect≤3");
ok(settings.includes("qrSvgDataUrl") || settings.includes("qrDataUrl"), "J6 本机 QR");

const distQr = join(root, "dist/renderer/qr-svg.js");
const distDict = join(root, "dist/renderer/status-dict.js");
ok(existsSync(distDict), "build 产出 status-dict.js（需先 build-shell）");
ok(existsSync(distQr), "build 产出 qr-svg.js（需先 build-shell）");

const alerts = readFileSync(join(root, "app/renderer/composer.js"), "utf8");
ok(!/\balert\(/.test(alerts), "J1/J5 composer 无 alert(");
ok(readFileSync(join(root, "app/renderer/side-panels.js"), "utf8").includes("st-pill"), "S05 搜索状态 pill");
ok(readFileSync(join(root, "app/main.ts"), "utf8").includes("Harness · 等你决定"), "S41 无窗同意文案");
ok(!readFileSync(join(root, "app/renderer/pet.css"), "utf8").includes("#4F46E5"), "S34 无紫主色");

if (fails.length) {
  console.error("\nFAIL:");
  for (const f of fails) console.error("✗", f);
  process.exit(1);
}
console.log("\nG14 smoke journeys: all green");
