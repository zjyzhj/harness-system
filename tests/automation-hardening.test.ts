import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EventPipelineManager,
  generatePipelineDraft,
  matchesNotifyCondition,
} from "../core/event-pipelines";
import {
  ChannelBridgeManager,
  decodePbbp2Frame,
  encodePbbp2Frame,
  parseRemoteApprovalCommand,
} from "../core/channel-bridge";
import { describeCronHuman } from "../app/renderer-v2/src/lib/cronHuman";

const dirs: string[] = [];
function makeTmpDir() {
  const d = mkdtempSync(join(tmpdir(), "harness-auto-"));
  dirs.push(d);
  return d;
}

afterEach(() => {
  while (dirs.length) {
    const d = dirs.pop()!;
    try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe("Automation 2.0 (Pipelines + 7-Channel Bridge + Cron Humanizer)", () => {
  test("EventPipelineManager records exact step sessionId, blocks concurrent re-entry, and clears stale running on startup", async () => {
    const home = makeTmpDir();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => { releaseFirst = r; });

    const mgr = new EventPipelineManager(home, {
      runStep: async ({ step }) => {
        await firstGate;
        return { text: `done:${step.id}`, sessionId: `pipe-exact-${step.id}` };
      },
    });
    const p = mgr.upsert({
      name: "并发与会话测试",
      trigger: { kind: "webhook_inbound" },
      steps: [{ id: "st1", title: "步骤一", botId: "b1", promptTemplate: "执行 {{trigger.payload}}" }],
    });

    const hookRes = await mgr.triggerByWebhook(p.trigger.webhookToken!, { alert: "cpu-high" });
    expect(hookRes.ok).toBe(true);
    expect(hookRes.accepted).toBe(true);
    expect(hookRes.runId).toBeTruthy();

    const dupHook = await mgr.triggerByWebhook(p.trigger.webhookToken!, { alert: "dup" });
    expect(dupHook.ok).toBe(false);
    expect(dupHook.error).toContain("正在执行中");

    releaseFirst();
    await new Promise((r) => setTimeout(r, 30));

    const runs = mgr.listRuns(p.id, 5);
    expect(runs.length).toBe(1);
    expect(runs[0]!.steps[0]!.sessionId).toBe("pipe-exact-st1");
    expect(runs[0]!.steps[0]!.outputPreview).toBe("done:st1");

    const rawItems = mgr.list().map((x) => ({ ...x, lastStatus: "running" }));
    writeFileSync(join(home, "event-pipelines.json"), JSON.stringify(rawItems));
    const mgr2 = new EventPipelineManager(home, { runStep: async () => "ok" });
    expect(mgr2.list()[0]!.lastStatus).toBe("error");
  });

  test("EventPipelineManager supports condition gate, continueOnError, cancelRun, schedule tick, and NL draft generation", async () => {
    const home = makeTmpDir();
    let notified = 0;
    let issuesCreated = 0;

    const mgr = new EventPipelineManager(home, {
      runStep: async ({ step }) => {
        if (step.id === "fail-step") throw new Error("boom");
        if (step.id === "quiet-step") return "一切正常，无风险";
        return "发现 P0 严重漏洞，需立即处理";
      },
      notifyChannel: async () => { notified++; return true; },
      createIssue: async () => { issuesCreated++; },
    });

    // 条件门控未命中时应静默跳过推送和建单
    const quietPipe = mgr.upsert({
      name: "静默门控",
      trigger: { kind: "manual" },
      notifyChannelId: "ch1",
      notifyCondition: "P0|严重|ERROR",
      createIssueOnFinish: true,
      steps: [{ id: "quiet-step", title: "巡检", botId: "b1", promptTemplate: "巡检" }],
    });
    const rQuiet = await mgr.triggerPipeline(quietPipe.id);
    expect(rQuiet.status).toBe("ok");
    expect(rQuiet.conditionMatched).toBe(false);
    expect(notified).toBe(0);
    expect(issuesCreated).toBe(0);

    // continueOnError: 第 1 步抛错但继续跑第 2 步，第 2 步命中 P0 门控并成功推送+建单
    const resilientPipe = mgr.upsert({
      name: "失败继续+门控命中",
      trigger: { kind: "schedule", cron: "0 9 * * 1-5" },
      notifyChannelId: "ch1",
      notifyCondition: "P0|严重",
      createIssueOnFinish: true,
      steps: [
        { id: "fail-step", title: "尝试抓取", botId: "b1", promptTemplate: "抓取", continueOnError: true },
        { id: "alert-step", title: "兜底诊断", botId: "b1", promptTemplate: "{{prev.output}}" },
      ],
    });
    const rRes = await mgr.triggerPipeline(resilientPipe.id);
    expect(rRes.status).toBe("ok");
    expect(rRes.steps.length).toBe(2);
    expect(rRes.steps[0]!.status).toBe("error");
    expect(rRes.steps[1]!.status).toBe("ok");
    expect(rRes.conditionMatched).toBe(true);
    expect(notified).toBe(1);
    expect(issuesCreated).toBe(1);

    // cancelRun 中止运行中的流水线
    const abortMgr = new EventPipelineManager(makeTmpDir(), {
      runStep: async ({ signal }) =>
        new Promise((resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
          setTimeout(() => resolve("too-late"), 5000);
        }),
    });
    const slow = abortMgr.upsert({
      name: "长耗时任务",
      trigger: { kind: "manual" },
      steps: [{ id: "s1", title: "慢步骤", botId: "b1", promptTemplate: "慢" }],
    });
    const runPromise = abortMgr.triggerPipeline(slow.id);
    await new Promise((r) => setTimeout(r, 15));
    expect(abortMgr.list()[0]!.liveProgress?.stepStatuses[0]).toBe("running");
    expect(abortMgr.cancelRun(slow.id)).toBe(true);
    const abortedRec = await runPromise;
    expect(abortedRec.status).toBe("aborted");

    // 一句话自动装配
    const draft = generatePipelineDraft("每当桌面放进 PDF 发票，先提取金额再汇总到看板，异常才推送", [
      { id: "b1", name: "档案整理员", role: "文档" },
      { id: "b2", name: "架构主控", role: "主控" },
    ]);
    expect(draft.trigger.kind).toBe("folder_watch");
    expect(draft.trigger.watchPath).toBe("~/Desktop");
    expect(draft.trigger.extensions).toContain(".pdf");
    expect(draft.createIssueOnFinish).toBe(true);
    expect(draft.notifyCondition).toBeTruthy();
    expect(matchesNotifyCondition(draft.notifyCondition, "发现 P0 异常")).toBe(true);
  });

  test("ChannelBridgeManager supports Feishu pbbp2 codec, Chat-ID pairing, remote mobile approval, dedupe, and __keep__ edit", async () => {
    // 1. 飞书 pbbp2 Protobuf 编解码往返校验
    const payloadBytes = new TextEncoder().encode(JSON.stringify({ event: { message: { text: "hi" } } }));
    const encoded = encodePbbp2Frame({
      seqId: 42,
      logId: 1001,
      service: 7,
      method: 1,
      headers: [{ key: "type", value: "event" }, { key: "biz_rt", value: "2" }],
      payloadType: "application/json",
      payload: payloadBytes,
    });
    const decoded = decodePbbp2Frame(encoded);
    expect(decoded.seqId).toBe(42);
    expect(decoded.logId).toBe(1001);
    expect(decoded.service).toBe(7);
    expect(decoded.method).toBe(1);
    expect(decoded.headers).toEqual([{ key: "type", value: "event" }, { key: "biz_rt", value: "2" }]);
    expect(new TextDecoder().decode(decoded.payload)).toContain("hi");

    // 2. 远程审批指令解析
    expect(parseRemoteApprovalCommand("允许")).toEqual({ decision: "allow", shortId: undefined });
    expect(parseRemoteApprovalCommand("允许 a1b2c3")).toEqual({ decision: "allow", shortId: "a1b2c3" });
    expect(parseRemoteApprovalCommand("拒绝 #x9y8")).toEqual({ decision: "deny", shortId: "x9y8" });
    expect(parseRemoteApprovalCommand("帮我查一下今天天气")).toBeNull();

    // 3. 配对模式 + 远程审批拦截 + 防重放 + __keep__ 编辑
    const home = makeTmpDir();
    const llmReceived: string[] = [];
    const approvals: Array<{ decision: string; shortId?: string }> = [];
    const mgr = new ChannelBridgeManager(home, async (ev) => {
      llmReceived.push(ev.text);
      return "";
    });
    mgr.setRemoteConsentHandler((decision, shortId) => {
      approvals.push({ decision, shortId });
      return { ok: true, message: "已批准" };
    });

    const ch = mgr.upsert({
      kind: "feishu",
      name: "研发飞书",
      botId: "b1",
      signSecret: "sec_12345",
      webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/test",
    });

    // 开启配对：发一条 hi 捕获 chatId，且不进 LLM
    mgr.startPairing(ch.id);
    await mgr.handleGatewayInbound(ch.id, {
      header: { token: "sec_12345" },
      event: { message: { message_id: "om_pair", chat_id: "oc_my_phone", content: JSON.stringify({ text: "hi" }) } },
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(mgr.getPairingState(ch.id).captured?.chatId).toBe("oc_my_phone");
    expect(llmReceived.length).toBe(0);

    // 手机回复「允许 a1b2」触发远程审批，不进 LLM
    await mgr.handleGatewayInbound(ch.id, {
      header: { token: "sec_12345" },
      event: { message: { message_id: "om_appr", chat_id: "oc_my_phone", content: JSON.stringify({ text: "允许 a1b2" }) } },
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(approvals).toEqual([{ decision: "allow", shortId: "a1b2" }]);
    expect(llmReceived.length).toBe(0);

    // 普通指令去重校验
    const bad = await mgr.handleGatewayInbound(ch.id, {
      header: { token: "wrong_token" },
      event: { message: { message_id: "om_1", chat_id: "oc_1", content: JSON.stringify({ text: "hello" }) } },
    });
    expect(bad.ok).toBe(false);

    const first = await mgr.handleGatewayInbound(ch.id, {
      header: { token: "sec_12345" },
      event: { message: { message_id: "om_1", chat_id: "oc_1", content: JSON.stringify({ text: "查一下进度" }) } },
    });
    expect(first.ok).toBe(true);
    expect(first.accepted).toBe(true);

    const replay = await mgr.handleGatewayInbound(ch.id, {
      header: { token: "sec_12345" },
      event: { message: { message_id: "om_1", chat_id: "oc_1", content: JSON.stringify({ text: "查一下进度" }) } },
    });
    expect(replay.ok).toBe(true);
    expect(replay.duplicate).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(llmReceived).toEqual(["查一下进度"]);

    const updated = mgr.upsert({
      id: ch.id,
      kind: "feishu",
      name: "研发飞书（改名）",
      botId: "b2",
      signSecret: "__keep__",
      allowedChatIds: ["oc_my_phone"],
    });
    expect(updated.name).toBe("研发飞书（改名）");
    expect(updated.hasSignSecret).toBe(true);
    expect(mgr.getRaw(ch.id)?.signSecret).toBe("sec_12345");
  });

  test("describeCronHuman translates common cron schedules cleanly and detects invalid input", () => {
    const weekday = describeCronHuman("0 9 * * 1-5");
    expect(weekday.valid).toBe(true);
    expect(weekday.summary).toBe("每个工作日 09:00");
    expect(weekday.nextRunText).toBeTruthy();

    expect(describeCronHuman("*/30 * * * *").summary).toBe("每 30 分钟");
    expect(describeCronHuman("0 * * * *").summary).toBe("每小时整点");
    expect(describeCronHuman("bad cron").valid).toBe(false);
  });

  test("Feishu pbbp2 preserves 64-bit uint64 IDs without precision loss", () => {
    const bigSeq = 7391234567890123457n;
    const bigLog = 9876543210987654321n;
    const encoded = encodePbbp2Frame({
      seqId64: bigSeq,
      logId64: bigLog,
      service: 12,
      method: 1,
      headers: [{ key: "type", value: "event" }],
    });
    const decoded = decodePbbp2Frame(encoded);
    expect(decoded.seqId64).toBe(bigSeq);
    expect(decoded.logId64).toBe(bigLog);
  });

  test("ChannelBridgeManager rejects missing inbound token when signSecret is set, serializes same-session turns, and lets remote approval bypass busy turns", async () => {
    const home = makeTmpDir();
    const trace: string[] = [];
    let releaseFirst!: () => void;
    const firstTurnBlocked = new Promise<void>((r) => { releaseFirst = r; });

    const mgr = new ChannelBridgeManager(home, async (ev) => {
      trace.push(`start:${ev.text}`);
      if (ev.text === "触发高危操作") {
        await firstTurnBlocked;
      }
      trace.push(`end:${ev.text}`);
      return "";
    });
    mgr.setRemoteConsentHandler((decision) => {
      trace.push(`approval:${decision}`);
      releaseFirst();
      return { ok: true, message: "已放行" };
    });

    const ch = mgr.upsert({
      kind: "feishu",
      name: "安全校验飞书",
      botId: "b1",
      signSecret: "strict_secret_999",
    });

    // 缺少 token 不允许绕过
    const missingTok = await mgr.handleGatewayInbound(ch.id, {
      event: { message: { message_id: "om_no_tok", chat_id: "oc_1", content: JSON.stringify({ text: "bypass" }) } },
    });
    expect(missingTok.ok).toBe(false);
    expect(missingTok.error).toContain("缺少");

    // 先发一条会阻塞在审批上的消息，再发一条普通排队消息，最后发「允许」必须直接绕过队列解锁第一条
    await mgr.handleGatewayInbound(ch.id, {
      header: { token: "strict_secret_999" },
      event: { message: { message_id: "om_t1", chat_id: "oc_1", content: JSON.stringify({ text: "触发高危操作" }) } },
    });
    await new Promise((r) => setTimeout(r, 15));
    await mgr.handleGatewayInbound(ch.id, {
      header: { token: "strict_secret_999" },
      event: { message: { message_id: "om_t2", chat_id: "oc_1", content: JSON.stringify({ text: "后续追问" }) } },
    });
    await new Promise((r) => setTimeout(r, 15));
    // 此时第二条消息应乖乖排队，不能在第一条结束前启动
    expect(trace).toEqual(["start:触发高危操作"]);

    await mgr.handleGatewayInbound(ch.id, {
      header: { token: "strict_secret_999" },
      event: { message: { message_id: "om_ok", chat_id: "oc_1", content: JSON.stringify({ text: "允许" }) } },
    });
    for (let i = 0; i < 40 && trace.length < 5; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(trace).toEqual([
      "start:触发高危操作",
      "approval:allow",
      "end:触发高危操作",
      "start:后续追问",
      "end:后续追问",
    ]);
  });
});
