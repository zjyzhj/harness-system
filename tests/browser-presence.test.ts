import { describe, expect, test } from "bun:test";
import {
  BrowserPresence,
  browserPartition,
  formatBrowserPresenceLine,
  formatBrowserSnapshot,
  parseKeyChord,
  parseSnapshotRefLine,
  type BrowserHost,
  type BrowserSnapshot,
} from "../core/browser-presence";
import { CORE_TOOL_META, summarizeToolCall } from "../core/runtime/native-schemas";
import { ConsentCenter } from "../core/consent-center";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function mockHost(): BrowserHost & { calls: string[]; snapshots: BrowserSnapshot[] } {
  const calls: string[] = [];
  const pages = new Map<string, { url: string; title: string }>();
  const host: BrowserHost & { calls: string[]; snapshots: BrowserSnapshot[] } = {
    calls,
    snapshots: [],
    partitionOf: (botId) => browserPartition(botId),
    async open(botId, url) {
      calls.push(`open:${botId}:${url ?? ""}`);
      const u = url || "about:blank";
      pages.set(botId, { url: u, title: u === "about:blank" ? "" : "Page" });
      return { ok: true, url: u, title: pages.get(botId)!.title };
    },
    async goto(botId, url) {
      calls.push(`goto:${botId}:${url}`);
      pages.set(botId, { url, title: "Gone" });
      return { ok: true, url, title: "Gone" };
    },
    async snapshot(botId) {
      calls.push(`snapshot:${botId}`);
      const page = pages.get(botId) ?? { url: "about:blank", title: "" };
      const snap = formatBrowserSnapshot({
        url: page.url,
        title: page.title,
        elements: [
          { selector: "#email", role: "textbox", name: "邮箱", tag: "input" },
          { selector: "#pw", role: "textbox", name: "密码", tag: "input" },
          { selector: "button.submit", role: "button", name: "登录", tag: "button" },
        ],
      });
      host.snapshots.push(snap);
      return { ok: true, snapshot: snap };
    },
    async click(botId, target) {
      const btnSuffix = target.button && target.button !== "left" ? `:${target.button}` : "";
      calls.push(
        target.x != null
          ? `click:${botId}:${target.x},${target.y}:${!!target.doubleClick}${btnSuffix}`
          : `click:${botId}:${target.selector}${btnSuffix}`,
      );
      return { ok: true, detail: target.x != null ? `已点击坐标 (${target.x}, ${target.y})` : `已点击 ${target.selector}` };
    },
    async drag(botId, target) {
      calls.push(`drag:${botId}:${target.fromSelector ?? `${target.fromX},${target.fromY}`}->${target.toSelector ?? `${target.toX},${target.toY}`}`);
      return { ok: true, detail: "已完成拖拽" };
    },
    async type(botId, target) {
      calls.push(`type:${botId}:${target.selector}:${target.text}:${!!target.submit}`);
      return { ok: true, detail: target.submit ? "已输入并提交" : "已输入" };
    },
    async hover(botId, target) {
      calls.push(`hover:${botId}:${target.selector}`);
      return { ok: true, detail: `已悬停 ${target.selector}` };
    },
    async select(botId, target) {
      calls.push(`select:${botId}:${target.selector}:${target.label ?? target.value}`);
      return { ok: true, detail: `已选择 ${target.label ?? target.value}` };
    },
    async scroll(botId, opts) {
      calls.push(`scroll:${botId}:${opts.direction ?? "down"}:${opts.amount ?? 600}`);
      return { ok: true, detail: "页面已滚动至 50%", scroll: { y: 600, max: 1200, pct: 50 } };
    },
    async wait(botId, opts) {
      calls.push(`wait:${botId}:${opts.text ?? opts.selector ?? opts.ms ?? "load"}`);
      return { ok: true, detail: "等待条件已满足" };
    },
    async eval(botId, script) {
      calls.push(`eval:${botId}:${script}`);
      return { ok: true, result: JSON.stringify({ rows: 3 }) };
    },
    async back(botId) {
      calls.push(`back:${botId}`);
      return { ok: true, url: "https://prev.test" };
    },
    async forward(botId) {
      calls.push(`forward:${botId}`);
      return { ok: true, url: "https://next.test" };
    },
    async reload(botId) {
      calls.push(`reload:${botId}`);
      return { ok: true, url: "https://cur.test" };
    },
    async clearSession(botId) {
      calls.push(`clearSession:${botId}`);
      return { ok: true };
    },
    async listTabs(botId) {
      calls.push(`listTabs:${botId}`);
      return {
        ok: true,
        tabs: [
          { id: "t1", url: "https://a.test", title: "A", loading: false, active: false },
          { id: "t2", url: "https://b.test", title: "B", loading: false, active: true },
        ],
      };
    },
    async newTab(botId, url) {
      calls.push(`newTab:${botId}:${url ?? ""}`);
      const tab = { id: "t2", url: url || "about:blank", title: "B", loading: false, active: true };
      return { ok: true, tab, tabs: [{ id: "t1", url: "https://a.test", title: "A", loading: false, active: false }, tab] };
    },
    async switchTab(botId, tabId) {
      calls.push(`switchTab:${botId}:${tabId}`);
      const tab = { id: tabId, url: "https://a.test", title: "A", loading: false, active: true };
      return { ok: true, tab, tabs: [tab, { id: "t2", url: "https://b.test", title: "B", loading: false, active: false }] };
    },
    async closeTab(botId, tabId) {
      calls.push(`closeTab:${botId}:${tabId ?? ""}`);
      const closedId = tabId || "t2";
      if (closedId === "t1") return { ok: true, closedId, tabs: [] };
      return { ok: true, closedId, tabs: [{ id: "t1", url: "https://a.test", title: "A", loading: false, active: true }] };
    },
    async upload(botId, target) {
      calls.push(`upload:${botId}:${target.selector}:${target.files.join(",")}`);
      return { ok: true, detail: `已上传 ${target.files.length} 个文件` };
    },
    async downloads(botId) {
      calls.push(`downloads:${botId}`);
      return {
        ok: true,
        items: [{
          id: "dl-1",
          filename: "report.pdf",
          url: "https://a.test/report.pdf",
          savePath: "/tmp/report.pdf",
          totalBytes: 20480,
          receivedBytes: 20480,
          state: "completed",
          at: Date.now(),
        }],
      };
    },
    async consoleLogs(botId, opts) {
      calls.push(`console:${botId}:${opts?.level ?? "all"}`);
      return {
        ok: true,
        items: [{ level: "error", message: "TypeError: x is undefined", source: "https://a.test/app.js", line: 42, at: Date.now() }],
      };
    },
    async networkLogs(botId, opts) {
      calls.push(`network:${botId}:${!!opts?.failedOnly}:${!!opts?.includeBody}`);
      return {
        ok: true,
        items: [{
          method: "POST",
          url: "https://a.test/api/save",
          statusCode: 500,
          resourceType: "xhr",
          failed: true,
          responseBody: opts?.includeBody ? '{"error":"DB_LOCK_TIMEOUT"}' : undefined,
          at: Date.now(),
        }],
      };
    },
    async screenshot(botId, opts) {
      calls.push(`screenshot:${botId}:${!!opts?.annotate}`);
      const page = pages.get(botId) ?? { url: "about:blank", title: "" };
      return { ok: true, dataUrl: "data:image/jpeg;base64,AAAA", url: page.url, title: page.title };
    },
    async pdf(botId, opts) {
      calls.push(`pdf:${botId}:${opts?.filename ?? "default"}`);
      const page = pages.get(botId) ?? { url: "about:blank", title: "" };
      return { ok: true, path: `/tmp/${opts?.filename || "webpage"}.pdf`, url: page.url, title: page.title };
    },
    show(botId, on) {
      calls.push(`show:${botId}:${on}`);
    },
    async keys(botId, keys) {
      calls.push(`keys:${botId}:${keys}`);
      return { ok: true, detail: `已送按键 ${keys}` };
    },
    async read(botId) {
      calls.push(`read:${botId}`);
      const page = pages.get(botId) ?? { url: "about:blank", title: "" };
      return { ok: true, result: { ...page, text: "正文摘录" } };
    },
    async stop(botId) {
      calls.push(`stop:${botId}`);
      pages.delete(botId);
    },
  };
  return host;
}

describe("browser-presence", () => {
  test("partition 按 bot 隔离", () => {
    expect(browserPartition("a/b")).toBe("persist:bot-browser-a_b");
    expect(browserPartition("alice")).not.toBe(browserPartition("bob"));
  });

  test("snapshot 编出 e1/e2 ref", () => {
    const snap = formatBrowserSnapshot({
      url: "https://x.test",
      title: "登录",
      elements: [{ selector: "#u", role: "textbox", name: "用户", tag: "input", value: "" }],
    });
    expect(snap.refs.e1).toBe("#u");
    expect(snap.text).toContain("[e1]");
    expect(snap.text).toContain("textbox");
  });

  test("open → snapshot → type → click 调用序；stop 保留分区语义（host 不 clear）", async () => {
    const host = mockHost();
    const p = new BrowserPresence(host);
    const opened = await p.open("b1", "https://chat.deepseek.com");
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.state.phase).toBe("ready");
    expect(formatBrowserPresenceLine(opened.state)).toContain("浏览器");

    const snap = await p.takeSnapshot("b1");
    expect(snap.ok).toBe(true);
    if (!snap.ok) return;
    expect(snap.output).toContain("[e1]");

    const typed = await p.type("b1", { ref: "e1", text: "user@x.com" });
    expect(typed.ok).toBe(true);
    expect(host.calls.some((c) => c.includes("type:b1:#email:user@x.com"))).toBe(true);

    const clicked = await p.click("b1", { ref: "e3" });
    expect(clicked.ok).toBe(true);
    expect(host.calls.some((c) => c.includes("click:b1:button.submit"))).toBe(true);

    const bad = await p.click("b1", { ref: "e99" });
    expect(bad.ok).toBe(false);

    await p.stop("b1");
    expect(p.snapshot("b1")?.phase).toBe("closed");
    expect(host.partitionOf("b1")).toBe("persist:bot-browser-b1");
    expect(host.calls.filter((c) => c.startsWith("stop:")).length).toBe(1);
  });

  test("goto 未开时会先 open", async () => {
    const host = mockHost();
    const p = new BrowserPresence(host);
    const r = await p.goto("b2", "https://example.com");
    expect(r.ok).toBe(true);
    expect(host.calls[0]).toStartWith("open:b2:");
  });

  test("最多 4 个槽：开第 5 个会挤掉最早的", async () => {
    const host = mockHost();
    const p = new BrowserPresence(host, { maxSlots: 4 });
    for (let i = 0; i < 4; i++) await p.open(`b${i}`);
    expect(p.list()).toHaveLength(4);
    await p.open("b4");
    expect(p.list().some((s) => s.botId === "b0")).toBe(false);
    expect(p.list().some((s) => s.botId === "b4")).toBe(true);
  });
});

describe("browser consent", () => {
  test("Ask 弹卡；Auto / Always 跳过", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-bb-"));
    const asked: string[] = [];
    const c = new ConsentCenter(home);
    c.decider = async (req) => {
      asked.push(req.cap);
      return "allow" as const;
    };
    const a = await c.requestBrowserOpen("bot", "打开浏览器");
    expect(a.granted).toBe(true);
    expect(asked).toEqual(["browser:open"]);

    asked.length = 0;
    c.setPermissionMode("bot2", "auto");
    const b = await c.requestBrowserOpen("bot2", "打开");
    expect(b.granted).toBe(true);
    expect(asked).toEqual([]);

    c.setPermissionMode("bot3", "always");
    const d = await c.requestBrowserOpen("bot3", "打开");
    expect(d.granted).toBe(true);
    expect(asked).toEqual([]);
  });

  test("无人值守不弹卡", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-bb-u-"));
    const c = new ConsentCenter(home);
    let asked = 0;
    c.decider = async () => { asked++; return "deny" as const; };
    const r = await c.requestBrowserOpen("bot", "打开", { unattended: true });
    expect(r.granted).toBe(true);
    expect(asked).toBe(0);
  });
});

describe("browser automation upgrades", () => {
  test("parseKeyChord 正确解析组合修饰键与多步按键", () => {
    expect(parseKeyChord("Cmd+A")).toEqual([{ keyCode: "A", modifiers: ["meta"], char: undefined }]);
    expect(parseKeyChord("Ctrl+Shift+R")).toEqual([{ keyCode: "R", modifiers: ["control", "shift"], char: undefined }]);
    expect(parseKeyChord("Alt+ArrowLeft")).toEqual([{ keyCode: "Left", modifiers: ["alt"], char: undefined }]);
    expect(parseKeyChord("Tab Enter")).toEqual([
      { keyCode: "Tab", modifiers: [], char: undefined },
      { keyCode: "Return", modifiers: [], char: "\r" },
    ]);
  });

  test("parseSnapshotRefLine 正确解析 [e1] 与 e1（修复 fillLogin 匹配 bug）", () => {
    expect(parseSnapshotRefLine('  [e1] textbox "邮箱"')).toBe("e1");
    expect(parseSnapshotRefLine('  [e12] textbox "密码" value="[redacted]"')).toBe("e12");
    expect(parseSnapshotRefLine('e3 button "登录"')).toBe("e3");
    expect(parseSnapshotRefLine("elements:")).toBeNull();
  });

  test("formatBrowserSnapshot 输出滚动进度、iframe 标记与下拉选项", () => {
    const snap = formatBrowserSnapshot({
      url: "https://app.test",
      title: "表单",
      scroll: { y: 300, max: 1200, pct: 25 },
      elements: [
        { selector: "select#role", role: "combobox", name: "角色", tag: "select", options: ["管理员", "成员"], frame: "iframe:auth" },
      ],
    });
    expect(snap.text).toContain("scroll: 25%");
    expect(snap.text).toContain("可向下 scroll");
    expect(snap.text).toContain('(iframe:auth)');
    expect(snap.text).toContain('options=["管理员", "成员"]');
  });

  test("完整自动化动作闭环：坐标点击 / hover / select / scroll / wait / eval / forward / clearSession", async () => {
    const host = mockHost();
    const p = new BrowserPresence(host);
    await p.open("b1", "https://app.test");
    await p.takeSnapshot("b1");

    const xy = await p.click("b1", { x: 240, y: 180, doubleClick: true });
    expect(xy.ok).toBe(true);
    expect(host.calls).toContain("click:b1:240,180:true");

    const hv = await p.hover("b1", { ref: "e3" });
    expect(hv.ok).toBe(true);
    expect(host.calls).toContain("hover:b1:button.submit");

    const sl = await p.select("b1", { ref: "e1", label: "管理员" });
    expect(sl.ok).toBe(true);
    expect(host.calls).toContain("select:b1:#email:管理员");

    const sc = await p.scroll("b1", { direction: "down", amount: 800 });
    expect(sc.ok).toBe(true);
    expect(host.calls).toContain("scroll:b1:down:800");

    const wt = await p.wait("b1", { text: "加载完成" });
    expect(wt.ok).toBe(true);
    expect(host.calls).toContain("wait:b1:加载完成");

    const ev = await p.eval("b1", "document.querySelectorAll('tr').length");
    expect(ev.ok).toBe(true);
    if (ev.ok) expect(ev.output).toContain('"rows":3');

    const bk = await p.back("b1");
    expect(bk.ok).toBe(true);
    const fw = await p.forward("b1");
    expect(fw.ok).toBe(true);
    const rl = await p.reload("b1");
    expect(rl.ok).toBe(true);
    const cl = await p.clearSession("b1");
    expect(cl.ok).toBe(true);
  });

  test("native-schemas 完整暴露全部内置浏览器工具与中文动作摘要", () => {
    const expected = [
      "browser.open", "browser.goto", "browser.snapshot", "browser.click", "browser.type",
      "browser.hover", "browser.select", "browser.scroll", "browser.wait", "browser.eval",
      "browser.keys", "browser.fillLogin", "browser.takeover", "browser.back", "browser.forward",
      "browser.reload", "browser.tabs", "browser.newTab", "browser.switchTab", "browser.closeTab",
      "browser.upload", "browser.downloads", "browser.console", "browser.network",
      "browser.clearSession", "browser.stop", "browser.read", "browser.screenshot",
    ];
    for (const name of expected) {
      expect(CORE_TOOL_META[name]?.native).toBe(true);
    }
    expect(summarizeToolCall("browser.click", { x: 100, y: 200 })).toContain("100");
    expect(summarizeToolCall("browser.scroll", { direction: "bottom" })).toContain("bottom");
    expect(summarizeToolCall("browser.keys", { keys: "Cmd+A" })).toContain("Cmd+A");
    expect(summarizeToolCall("browser.console", {})).toContain("控制台");
    expect(summarizeToolCall("browser.network", { failedOnly: true })).toContain("失败网络请求");
  });

  test("高阶能力闭环：多标签切换/关闭 + 文件上传 + 下载记录 + Console/Network 诊断", async () => {
    const host = mockHost();
    const p = new BrowserPresence(host);
    await p.open("b1", "https://a.test");

    const nt = await p.newTab("b1", "https://b.test");
    expect(nt.ok).toBe(true);
    if (nt.ok) expect(nt.tabs).toHaveLength(2);

    const lt = await p.listTabs("b1");
    expect(lt.ok).toBe(true);
    if (lt.ok) expect(lt.output).toContain("[t2]");

    const sw = await p.switchTab("b1", "t1");
    expect(sw.ok).toBe(true);
    expect(p.snapshot("b1")?.activeTabId).toBe("t1");

    const up = await p.upload("b1", { files: ["/tmp/demo.png"] });
    expect(up.ok).toBe(true);
    expect(host.calls.some((c) => c.includes('upload:b1:input[type="file"]:/tmp/demo.png'))).toBe(true);

    const dl = await p.downloads("b1");
    expect(dl.ok).toBe(true);
    if (dl.ok) expect(dl.output).toContain("report.pdf");

    const con = await p.consoleLogs("b1", { level: "error" });
    expect(con.ok).toBe(true);
    if (con.ok) expect(con.output).toContain("TypeError: x is undefined");

    const net = await p.networkLogs("b1", { failedOnly: true });
    expect(net.ok).toBe(true);
    if (net.ok) expect(net.output).toContain("POST 500");

    const cl2 = await p.closeTab("b1", "t2");
    expect(cl2.ok).toBe(true);
    expect(p.snapshot("b1")?.activeTabId).toBe("t1");

    const cl1 = await p.closeTab("b1", "t1");
    expect(cl1.ok).toBe(true);
    expect(p.snapshot("b1")?.phase).toBe("closed");
  });

  test("安全隔离、无抢屏、SoM 标注截屏、拖拽、右键、PDF 导出与网络响应体全闭环", async () => {
    const host = mockHost();
    const p = new BrowserPresence(host);

    // 1) 拦截 file:// 与 javascript: 伪协议越权读取
    const blocked1 = await p.open("b1", "file:///etc/passwd");
    expect(blocked1.ok).toBe(false);
    const blocked2 = await p.goto("b1", "javascript:alert(1)");
    expect(blocked2.ok).toBe(false);

    // 2) 后台 open / goto 不强行触发 host.show 抢占主窗口，且 state.open 为 true
    const opened = await p.open("b1", "https://app.test");
    expect(opened.ok).toBe(true);
    expect(p.snapshot("b1")?.open).toBe(true);
    expect(host.calls.some((c) => c.startsWith("show:"))).toBe(false);

    // 3) 人工接管状态生命周期
    p.setTakeover("b1", "请完成扫码登录");
    expect(p.snapshot("b1")?.takeover).toBe(true);
    expect(p.snapshot("b1")?.takeoverReason).toBe("请完成扫码登录");
    p.clearTakeover("b1");
    expect(p.snapshot("b1")?.takeover).toBe(false);

    // 4) Set-of-Marks (SoM) 带编号截屏自动同步最新 snapshot refs
    const som = await p.screenshot("b1", { annotate: true });
    expect(som.ok).toBe(true);
    if (som.ok) {
      expect(som.output).toContain("Set-of-Marks");
      expect(som.output).toContain("[e1]");
    }
    expect(host.calls).toContain("screenshot:b1:true");

    // 5) 右键点击、元素到元素拖拽与导出 PDF
    const rc = await p.click("b1", { ref: "e3", button: "right" });
    expect(rc.ok).toBe(true);
    expect(host.calls).toContain("click:b1:button.submit:right");

    const dg = await p.drag("b1", { fromRef: "e1", toRef: "e3", steps: 10 });
    expect(dg.ok).toBe(true);
    expect(host.calls).toContain("drag:b1:#email->button.submit");

    const pdf = await p.pdf("b1", { filename: "spec" });
    expect(pdf.ok).toBe(true);
    if (pdf.ok) expect(pdf.path).toBe("/tmp/spec.pdf");

    // 6) 网络请求日志支持附带接口响应正文
    const netWithBody = await p.networkLogs("b1", { failedOnly: true, includeBody: true });
    expect(netWithBody.ok).toBe(true);
    if (netWithBody.ok) expect(netWithBody.output).toContain("DB_LOCK_TIMEOUT");

    // 7) 新工具 schema 注册齐全
    expect(CORE_TOOL_META["browser.drag"]?.native).toBe(true);
    expect(CORE_TOOL_META["browser.pdf"]?.native).toBe(true);
    expect(summarizeToolCall("browser.screenshot", { annotate: true })).toContain("SoM");
    expect(summarizeToolCall("browser.pdf", {})).toContain("PDF");
  });
});
