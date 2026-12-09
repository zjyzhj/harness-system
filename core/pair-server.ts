/**
 * G12-R v2：手机伴侣远程指挥 HTTP 服务端（局域网 Wi-Fi / Tailscale 组网直连）。
 * 支持：统一收件箱审批、Agent Board 任务看板进度与 Review Gate 验收、智能体新建对话、文字/语音派活。
 * 所有 JSON 响应均经 sanitizePairPayload 自动剔除密钥与引擎游标。
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createHttpsServer, type Server as HttpsServer } from "node:https";
import type { PairStore } from "./pair-session";
import { sanitizePairPayload } from "./pair-session";
import { STATUS_LABELS } from "./status-dict";

export type PairServerHandlers = {
  listInbox: () => unknown;
  listThreads: (botId: string) => unknown;
  listBots: () => unknown;
  listMessages: (sessionId: string, limit?: number) => unknown;
  respondConsent: (id: string, decision: string) => unknown;
  sendChat?: (botId: string, sessionId: string, text: string) => Promise<unknown> | unknown;
  createThread?: (botId: string, title?: string) => Promise<{ id: string; title?: string }> | { id: string; title?: string };
  listBoard?: () => unknown;
  reviewIssue?: (id: string, decision: "approve" | "request_changes", note?: string) => unknown;
  transcribeAudio?: (audioBase64: string, mime: string) => Promise<{ text: string; engine?: string }>;
  synthesizeSpeech?: (text: string) => Promise<{ ok: boolean; dataUrl?: string; engine?: string; error?: string }>;
  answerChoice?: (sessionId: string, msgId: number, choiceId: string, answer: string) => unknown;
  markDone?: (id: string) => unknown;
};

function readBody(req: IncomingMessage, max = 64_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    req.on("data", (c: Buffer) => {
      n += c.length;
      if (n > max) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res: ServerResponse, code: number, body: unknown) {
  const raw = JSON.stringify(sanitizePairPayload(body as Record<string, unknown>));
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  });
  res.end(raw);
}

const PAIR_HTML = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover"/>
<meta name="apple-mobile-web-app-capable" content="yes"/>
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"/>
<meta name="theme-color" content="#0e1422"/>
<title>Harness OS · 手机伴侣</title>
<style>
:root{--bg:#0e1422;--card:#151f33;--elev:#1e2b45;--line:rgba(148,163,184,0.18);--line-hi:rgba(148,163,184,0.32);--fg:#eef2f8;--muted:#94a3b8;--accent:#3b82f6;--ok:#10b981;--warn:#f59e0b;--danger:#ef4444}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",sans-serif;margin:0;background:var(--bg);color:var(--fg);min-height:100vh}
header,main{max-width:520px;margin:0 auto}
header{position:sticky;top:0;z-index:20;padding:12px 16px;border-bottom:1px solid var(--line);background:rgba(14,20,34,0.88);backdrop-filter:blur(14px);display:flex;justify-content:space-between;align-items:center;gap:8px}
.brand{display:flex;align-items:center;gap:8px;font-weight:600;font-size:15px;min-width:0}
.dot{width:8px;height:8px;border-radius:99px;background:var(--ok);box-shadow:0 0 8px var(--ok);flex-shrink:0}
.navbtn{font-size:13px;font-weight:500;color:#93c5fd;background:var(--card);border:1px solid var(--line);border-radius:10px;min-height:36px;padding:6px 11px;cursor:pointer}
main{padding:12px 14px 96px;display:flex;flex-direction:column;gap:11px}
.navtabs{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;background:var(--card);padding:4px;border-radius:14px;border:1px solid var(--line)}
.navtab{border:none;background:transparent;color:var(--muted);font-size:13px;font-weight:600;min-height:38px;border-radius:10px;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:5px}
.navtab.on{background:var(--accent);color:#fff;box-shadow:0 2px 10px rgba(59,130,246,0.35)}
.badge{font-size:11px;padding:1px 6px;border-radius:99px;background:rgba(255,255,255,0.16)}
.card{background:var(--card);border:1px solid var(--line);box-shadow:inset 0 1px 0 rgba(255,255,255,0.06);border-radius:16px;padding:12px 14px}
.muted{color:var(--muted);font-size:12px;line-height:1.45}
button{border:1px solid var(--line-hi);background:var(--elev);color:var(--fg);border-radius:11px;padding:9px 13px;min-height:40px;font-size:14px;font-weight:500;cursor:pointer}
button.primary{background:var(--accent);color:#fff;border-color:rgba(96,165,250,0.5)}
button.ok{background:var(--ok);color:#042f2e;border-color:var(--ok);font-weight:600}
button.danger{background:rgba(239,68,68,0.14);color:#fca5a5;border-color:rgba(239,68,68,0.35)}
button:disabled{opacity:0.5}
.err{color:#fecaca;background:rgba(127,29,29,0.45);border:1px solid rgba(248,113,113,0.4);border-radius:12px;padding:10px 12px;font-size:13px}
.trust{font-size:12px;line-height:1.45;padding:9px 11px;border-radius:12px;background:rgba(59,130,246,0.1);border:1px solid rgba(59,130,246,0.28);color:#bfdbfe}
.row{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:11px 0;min-height:46px;border-bottom:1px solid var(--line);cursor:pointer}
.row:last-child{border-bottom:none}
.msg{padding:10px 12px;border-radius:13px;margin-bottom:8px;font-size:14px;line-height:1.5;word-break:break-word;white-space:pre-wrap}
.msg.user{background:linear-gradient(135deg,#2563eb,#1d4ed8);color:#fff;margin-left:28px}
.msg.bot{background:var(--elev);border:1px solid var(--line);margin-right:16px}
.msg .who{font-size:11px;opacity:0.8;margin-bottom:4px;display:flex;justify-content:space-between;align-items:center;gap:8px}
.saybtn{min-height:24px;padding:2px 8px;font-size:11px;border-radius:99px;background:rgba(255,255,255,0.08);border:1px solid var(--line)}
.composer{position:fixed;left:50%;transform:translateX(-50%);width:min(520px,100%);bottom:0;z-index:25;background:rgba(14,20,34,0.95);backdrop-filter:blur(14px);border-top:1px solid var(--line);padding:9px 12px calc(9px + env(safe-area-inset-bottom));display:flex;gap:7px;align-items:center}
.composer input{flex:1;min-width:0;min-height:42px;border:1px solid var(--line-hi);border-radius:12px;padding:8px 12px;font-size:15px;background:var(--card);color:var(--fg);outline:none}
.composer input:focus{border-color:var(--accent)}
.mic{min-width:44px;padding:0 11px;display:flex;align-items:center;justify-content:center;gap:4px}
.mic.rec{background:var(--danger);color:#fff;border-color:var(--danger);animation:pulse 1.1s infinite}
.mic-cancel{min-width:36px;padding:0 9px;background:rgba(239,68,68,0.16);color:#fca5a5;border-color:rgba(239,68,68,0.38)}
.https-tip{position:fixed;left:50%;transform:translateX(-50%);width:min(492px,calc(100% - 24px));bottom:calc(68px + env(safe-area-inset-bottom));z-index:26;background:rgba(21,31,51,0.97);border:1px solid rgba(59,130,246,0.45);box-shadow:0 12px 32px rgba(0,0,0,0.45);border-radius:14px;padding:12px 13px;font-size:12.5px;line-height:1.5}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:0.55}}
.subtabs{display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap}
.subtab{min-height:32px;padding:5px 11px;font-size:12px;border-radius:99px;background:var(--bg)}
.subtab.on{background:var(--fg);color:var(--bg);border-color:var(--fg)}
.item{padding:11px 0;border-top:1px solid var(--line)}
.item:first-of-type{border-top:none}
.acts{display:flex;flex-wrap:wrap;gap:7px;margin-top:9px}
.pill{font-size:11px;border-radius:99px;padding:2px 8px;background:var(--elev);color:var(--muted);white-space:nowrap;border:1px solid var(--line)}
.pill[data-st="waiting"],.pill[data-st="in_review"]{color:#fde68a;background:rgba(245,158,11,0.16);border-color:rgba(245,158,11,0.35)}
.pill[data-st="running"],.pill[data-st="in_progress"]{color:#93c5fd;background:rgba(59,130,246,0.18);border-color:rgba(59,130,246,0.35)}
.pill[data-st="done"]{color:#6ee7b7;background:rgba(16,185,129,0.15);border-color:rgba(16,185,129,0.32)}
.pill[data-st="error"],.pill[data-st="blocked"]{color:#fca5a5;background:rgba(239,68,68,0.16)}
.statgrid{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;text-align:center}
.statbox{background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:8px 4px}
.statbox b{display:block;font-size:16px;margin-bottom:2px}
.empty{padding:18px 8px;text-align:center}
</style></head>
<body>
<header>
  <div class="brand"><span class="dot"></span><span id="hd" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Harness · 手机伴侣</span></div>
  <div style="display:flex;gap:6px;flex-shrink:0">
    <button type="button" class="navbtn" id="back" hidden>← 返回</button>
    <button type="button" class="navbtn" id="refreshBtn">刷新</button>
  </div>
</header>
<main id="app"><p class="muted">正在连接桌面指挥中心…</p></main>
<script>
const urlToken = new URLSearchParams(location.search).get("t");
if (urlToken) {
  localStorage.setItem("harness.pairToken", urlToken);
  try { history.replaceState(null, "", location.pathname); } catch {}
}
const token = urlToken || localStorage.getItem("harness.pairToken") || "";
const H = (path, opt={}) => fetch(path, {
  ...opt,
  headers: { ...(opt.headers||{}), authorization: "Bearer " + token, "content-type": "application/json" }
}).then(async r => {
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
});
function esc(s){ return String(s??"").replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
const STATUS = ${JSON.stringify(STATUS_LABELS)};
const HTTPS_PORT = __HARNESS_HTTPS_PORT__;
const ISSUE_ST = { todo: "待办", in_progress: "执行中", in_review: "待验收", done: "已完成", blocked: "阻塞" };
function stLabel(s){ return STATUS[s] || ISSUE_ST[s] || s || ""; }

let section = "inbox"; // inbox | board | bots
let view = { name: "home" };
let sending = false;
let voiceBusy = false;
const back = document.getElementById("back");
const refreshBtn = document.getElementById("refreshBtn");
const hd = document.getElementById("hd");

back.onclick = () => {
  if (view.name === "thread") showBot(view.bot);
  else { view = { name: "home" }; renderHome(); }
};
refreshBtn.onclick = () => {
  if (view.name === "thread") showThread(view.bot, view.thread, true);
  else if (view.name === "bot") showBot(view.bot);
  else renderHome();
};

function renderTopTabs(needsCount, reviewCount, botCount) {
  const mk = (id, label, badge) =>
    "<button type='button' class='navtab" + (section===id?" on":"") + "' data-sec='" + id + "'>" +
    label + (badge ? "<span class='badge'>" + badge + "</span>" : "") + "</button>";
  return "<div class='navtabs'>" +
    mk("inbox", "待办拍板", needsCount) +
    mk("board", "任务看板", reviewCount) +
    mk("bots", "智能体", botCount) +
  "</div>";
}

async function renderHome() {
  view = { name: "home" };
  back.hidden = true;
  const app = document.getElementById("app");
  try {
    const [me, inbox, bots, boardRes] = await Promise.all([
      H("/api/me"),
      H("/api/inbox"),
      H("/api/bots"),
      H("/api/board").catch(() => ({ issues: [] }))
    ]);
    hd.textContent = "Harness · " + (me.label || "手机伴侣");
    const needs = inbox.needs || [];
    const info = inbox.info || [];
    const done = inbox.done || [];
    const issues = Array.isArray(boardRes.issues) ? boardRes.issues : [];
    const reviewIssues = issues.filter(i => i.status === "in_review");

    let body = renderTopTabs(needs.length, reviewIssues.length, bots.length);

    if (section === "inbox") {
      const tab = window.__pairTab || "needs";
      window.__pairTab = tab;
      const rows = tab === "info" ? info : tab === "done" ? done : needs;
      const subBtn = (id, label, n) => "<button type='button' class='subtab"+(tab===id?" on":"")+"' data-tab='"+id+"'>"+label+" ("+n+")</button>";
      const renderItem = (n) => {
        let acts = "";
        const choiceBtn = (ans, label) => "<button data-choice='1' data-sid='"+esc(n.sessionId)+"' data-mid='"+esc(n.msgId)+"' data-cid='"+esc(n.choiceId)+"' data-ans='"+esc(ans)+"'>"+esc(label)+"</button>";
        if (n.consentId) {
          acts = "<div class='acts'><button class='ok' data-c='"+esc(n.consentId)+"' data-d='allow-once'>✓ 允许一次</button><button class='danger' data-c='"+esc(n.consentId)+"' data-d='deny'>✕ 拒绝</button></div>";
        } else if (n.issueId) {
          acts = "<div class='acts'><button class='ok' data-rev='"+esc(n.issueId)+"' data-verdict='approve'>✓ 验收通过</button><button class='danger' data-rev='"+esc(n.issueId)+"' data-verdict='request_changes'>打回修改</button></div>";
        } else if ((n.kind === "choice" || n.kind === "confirm") && n.choiceId && n.sessionId != null && n.msgId != null) {
          if (n.mode === "confirm" || n.kind === "confirm") {
            acts = "<div class='acts'>"+choiceBtn("确认","确认")+choiceBtn("取消","取消")+"</div>";
          } else {
            const opts = (n.options||[]).slice(0,4);
            acts = "<div class='acts'>"+opts.map((o,i)=>{
              const key = String.fromCharCode(65+i);
              return choiceBtn(key+". "+o, key+". "+o);
            }).join("")+"</div>";
          }
        } else if (tab === "info" && n.id) {
          acts = "<div class='acts'><button data-done='"+esc(n.id)+"'>标为已读</button></div>";
        }
        return "<div class='item'><div style='font-weight:600;font-size:14px'>"+esc(n.title||n.kind||"待办事项")+"</div><div class='muted' style='margin-top:4px'>"+esc(n.preview||"")+"</div>"+acts+"</div>";
      };
      body += "<div class='trust'>高危命令与验收网关均需你手动点击才会放行，桌面端与手机端实时同步。</div>"
        + "<div class='card'><div class='subtabs'>"+subBtn("needs","待拍板",needs.length)+subBtn("info","简报",info.length)+subBtn("done","已处理",done.length)+"</div>"
        + (rows.length ? rows.map(renderItem).join("") : "<div class='empty'><b>当前没有需要你拍板的事项</b><div class='muted' style='margin-top:4px'>可切换到「任务看板」或「智能体」主动派活</div></div>")
        + "</div>";
    } else if (section === "board") {
      const cnt = {
        running: issues.filter(i => i.status === "in_progress").length,
        review: reviewIssues.length,
        todo: issues.filter(i => i.status === "todo" || i.status === "blocked").length,
        done: issues.filter(i => i.status === "done").length
      };
      body += "<div class='card'><div class='statgrid'>"
        + "<div class='statbox'><b style='color:#60a5fa'>"+cnt.running+"</b><span class='muted'>执行中</span></div>"
        + "<div class='statbox'><b style='color:#fbbf24'>"+cnt.review+"</b><span class='muted'>待验收</span></div>"
        + "<div class='statbox'><b>"+cnt.todo+"</b><span class='muted'>待办</span></div>"
        + "<div class='statbox'><b style='color:#34d399'>"+cnt.done+"</b><span class='muted'>已完成</span></div>"
        + "</div></div>";
      body += "<div class='card'>" + (issues.length ? issues.map(iss => {
        const revActs = iss.status === "in_review"
          ? "<div class='acts'><button class='ok' data-rev='"+esc(iss.id)+"' data-verdict='approve'>✓ 验收通过</button><button class='danger' data-rev='"+esc(iss.id)+"' data-verdict='request_changes'>打回返工</button></div>"
          : "";
        return "<div class='item'><div style='display:flex;justify-content:space-between;gap:8px;align-items:center'>"
          + "<b style='font-size:14px'>"+esc(iss.id)+" · "+esc(iss.title)+"</b>"
          + "<span class='pill' data-st='"+esc(iss.status)+"'>"+esc(stLabel(iss.status))+"</span></div>"
          + "<div class='muted' style='margin-top:4px'>负责人："+esc(iss.assigneeName||"未指派")+" · 优先级 "+esc(iss.priority||"medium")+"</div>"
          + (iss.lastSummary ? "<div class='muted' style='margin-top:4px;color:#cbd5e1'>"+esc(iss.lastSummary)+"</div>" : "")
          + revActs + "</div>";
      }).join("") : "<div class='empty'><b>任务看板暂无任务单</b></div>") + "</div>";
    } else {
      body += "<div class='card'>" + (bots.length ? bots.map(b => {
        const lab = stLabel(b.state) || "待命";
        return "<div class='row' role='button' tabindex='0' data-bot='"+esc(b.id)+"' data-name='"+esc(b.name)+"'>"
          + "<div><b style='font-size:14.5px'>"+esc(b.name)+"</b>" + (b.section ? "<div class='muted'>"+esc(b.section)+"</div>" : "") + "</div>"
          + "<span class='pill' data-st='"+esc(b.state||"")+"'>"+esc(lab)+" ›</span></div>";
      }).join("") : "<div class='empty'><b>尚未创建智能体</b></div>") + "</div>";
    }

    app.innerHTML = body;
    bindHomeEvents(app);
  } catch (e) {
    app.innerHTML = "<div class='err'>连接或鉴权失败："+esc(String(e.message||e))+"</div><p class='muted' style='padding:0 4px'>请确认手机与 Mac 处于同一 Wi-Fi（或已连入同一 Tailscale 组网），并在电脑端重新扫码配对。</p>";
  }
}

function bindHomeEvents(app) {
  app.querySelectorAll("[data-sec]").forEach(btn => btn.onclick = () => { section = btn.dataset.sec; renderHome(); });
  app.querySelectorAll("[data-tab]").forEach(btn => btn.onclick = () => { window.__pairTab = btn.dataset.tab; renderHome(); });
  app.querySelectorAll("[data-c]").forEach(btn => btn.onclick = async () => {
    btn.disabled = true;
    try { await H("/api/consent/respond", { method:"POST", body: JSON.stringify({ id: btn.dataset.c, decision: btn.dataset.d }) }); renderHome(); }
    catch(e){ showErr(app, e); btn.disabled = false; }
  });
  app.querySelectorAll("[data-rev]").forEach(btn => btn.onclick = async () => {
    const verdict = btn.dataset.verdict;
    let note = "";
    if (verdict === "request_changes") {
      note = prompt("请输入打回修改意见：", "请检查边界情况并补充验证") || "";
      if (!note.trim()) return;
    }
    btn.disabled = true;
    try { await H("/api/board/review", { method:"POST", body: JSON.stringify({ id: btn.dataset.rev, decision: verdict, note }) }); renderHome(); }
    catch(e){ showErr(app, e); btn.disabled = false; }
  });
  app.querySelectorAll("[data-done]").forEach(btn => btn.onclick = async () => {
    try { await H("/api/inbox/done", { method:"POST", body: JSON.stringify({ id: btn.dataset.done }) }); renderHome(); }
    catch(e){ showErr(app, e); }
  });
  app.querySelectorAll("[data-choice]").forEach(btn => btn.onclick = async () => {
    try {
      await H("/api/choice/respond", { method:"POST", body: JSON.stringify({
        sessionId: btn.dataset.sid, msgId: Number(btn.dataset.mid), choiceId: btn.dataset.cid, answer: btn.dataset.ans
      })});
      renderHome();
    } catch(e){ showErr(app, e); }
  });
  app.querySelectorAll("[data-bot]").forEach(row => {
    row.onclick = () => showBot({ id: row.dataset.bot, name: row.dataset.name });
  });
}

function showErr(container, e) {
  container.querySelectorAll(":scope > .err").forEach(n => n.remove());
  const m = document.createElement("div");
  m.className = "err";
  m.textContent = String(e.message || e);
  container.prepend(m);
}

async function showBot(bot) {
  view = { name: "bot", bot };
  back.hidden = false;
  hd.textContent = bot.name || "智能体";
  const app = document.getElementById("app");
  app.innerHTML = "<p class='muted'>正在读取会话线程…</p>";
  try {
    const threads = await H("/api/threads/" + encodeURIComponent(bot.id));
    const list = Array.isArray(threads) ? threads : (threads.threads || []);
    app.innerHTML = "<div style='display:flex;justify-content:space-between;align-items:center'>"
      + "<span class='muted'>选择一个线程继续，或直接新建远程派活</span>"
      + "<button type='button' class='primary' id='newThreadBtn'>+ 新建对话</button></div>"
      + "<div class='card'>" + (list.length ? list.map(t => {
        const lab = stLabel(t.runState);
        return "<div class='row' role='button' tabindex='0' data-sid='"+esc(t.id)+"' data-title='"+esc(t.title||"新对话")+"'>"
          + "<div><b>"+esc(t.title||"新对话")+"</b>"+(lab?"<div class='muted'>"+esc(lab)+"</div>":"")+"</div><span class='muted'>›</span></div>";
      }).join("") : "<div class='empty'><b>暂无历史线程</b><div class='muted' style='margin-top:4px'>点击右上角「+ 新建对话」即可直接语音或文字派活</div></div>") + "</div>";
    document.getElementById("newThreadBtn").onclick = async () => {
      try {
        const created = await H("/api/threads/new", { method: "POST", body: JSON.stringify({ botId: bot.id, title: "手机远程派活" }) });
        showThread(bot, { id: created.id, title: created.title || "手机远程派活" });
      } catch (e) { showErr(app, e); }
    };
    app.querySelectorAll("[data-sid]").forEach(row => {
      row.onclick = () => showThread(bot, { id: row.dataset.sid, title: row.dataset.title });
    });
  } catch (e) {
    app.innerHTML = "<div class='err'>"+esc(String(e.message||e))+"</div>";
  }
}

async function showThread(bot, thread, preserveInput) {
  view = { name: "thread", bot, thread };
  back.hidden = false;
  hd.textContent = bot.name + " · " + (thread.title || "对话");
  const app = document.getElementById("app");
  if (!preserveInput) app.innerHTML = "<p class='muted'>加载消息记录…</p>";
  try {
    const msgs = await H("/api/messages/" + encodeURIComponent(thread.id));
    const list = Array.isArray(msgs) ? msgs : (msgs.messages || []);
    const msgsHtml = (list.length ? list.map((m, idx) => {
      const isUser = m.role === "user";
      const text = typeof m.content === "string"
        ? m.content
        : (Array.isArray(m.content) ? m.content.filter(b => b.type === "text").map(b => b.text).join("\\n") : "");
      if (!String(text || "").trim()) return "";
      const sayBtn = !isUser
        ? "<button type='button' class='saybtn' data-say-idx='"+idx+"'>朗读</button>"
        : "";
      return "<div class='msg "+(isUser?"user":"bot")+"'><div class='who'><span>"+esc(isUser ? "你" : (m.from || bot.name))+"</span>"+sayBtn+"</div><div data-msg-text='"+idx+"'>"+esc(String(text).slice(0, 3000))+"</div></div>";
    }).join("") : "<div class='card empty'><b>新对话已就绪</b><div class='muted' style='margin-top:4px'>在下方输入指令，或点「语音」离线转写派活</div></div>")
    + (sending ? "<div class='msg bot'><div class='who'><span>"+esc(bot.name)+"</span></div><span class='muted'>正在思考与执行工具中…</span></div>" : "");

    const existingMsgs = document.getElementById("msgs");
    if (preserveInput && existingMsgs && document.getElementById("micBtn")) {
      // 增量刷新时只更新消息区，绝不重绘底部输入框与麦克风录音控件
      existingMsgs.innerHTML = msgsHtml;
      existingMsgs.querySelectorAll("[data-say-idx]").forEach(btn => {
        btn.onclick = () => toggleMobileTts(btn, existingMsgs.querySelector("[data-msg-text='"+btn.dataset.sayIdx+"']")?.textContent || "", app);
      });
      return;
    }

    app.innerHTML = "<div id='msgs'>" + msgsHtml + "</div>"
    + "<div id='httpsTipBox' class='https-tip' hidden></div>"
    + "<div class='composer'>"
    + "<button type='button' class='mic' id='micBtn' title='点击开始语音录音转文字'>语音</button>"
    + "<button type='button' class='mic-cancel' id='micCancelBtn' title='取消本次录音' hidden>×</button>"
    + "<input id='in' placeholder='指挥 "+esc(bot.name)+"…' />"
    + "<button type='button' class='primary' id='send' "+(sending?"disabled":"")+">"+(sending?"执行中":"发送")+"</button></div>";

    const input = document.getElementById("in");
    window.scrollTo(0, document.body.scrollHeight);

    app.querySelectorAll("[data-say-idx]").forEach(btn => {
      btn.onclick = () => toggleMobileTts(btn, app.querySelector("[data-msg-text='"+btn.dataset.sayIdx+"']")?.textContent || "", app);
    });

    const doSend = async () => {
      if (sending) return;
      const text = (input.value || "").trim();
      if (!text) { showErr(app, new Error("请先输入或口述指令再发送")); return; }
      sending = true;
      input.value = "";
      showThread(bot, thread, false);
      try {
        await H("/api/chat/send", { method: "POST", body: JSON.stringify({ botId: bot.id, sessionId: thread.id, text }) });
      } catch (e) {
        sending = false;
        await showThread(bot, thread, false);
        showErr(document.getElementById("app"), e);
        return;
      }
      sending = false;
      showThread(bot, thread, false);
    };
    document.getElementById("send").onclick = doSend;
    input.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); doSend(); } };
    bindVoiceButton(document.getElementById("micBtn"), input, app);
  } catch (e) {
    app.innerHTML = "<div class='err'>"+esc(String(e.message||e))+"</div>";
  }
}

let mobileAudio = null;
let mobileSayBtn = null;
async function toggleMobileTts(btn, text, app) {
  if (mobileAudio && mobileSayBtn === btn) {
    mobileAudio.pause();
    mobileAudio = null;
    btn.textContent = "朗读";
    mobileSayBtn = null;
    return;
  }
  if (mobileAudio) {
    mobileAudio.pause();
    if (mobileSayBtn) mobileSayBtn.textContent = "朗读";
    mobileAudio = null;
  }
  if (!text.trim()) return;
  mobileSayBtn = btn;
  btn.textContent = "合成…";
  try {
    const out = await H("/api/voice/synthesize", { method: "POST", body: JSON.stringify({ text }) });
    if (out.ok && out.dataUrl) {
      const a = new Audio(out.dataUrl);
      mobileAudio = a;
      btn.textContent = "停止";
      a.onended = () => { if (mobileSayBtn === btn) { btn.textContent = "朗读"; mobileAudio = null; mobileSayBtn = null; } };
      await a.play();
    } else {
      btn.textContent = "朗读";
      showErr(app, new Error(out.error || "语音合成失败"));
    }
  } catch (err) {
    btn.textContent = "朗读";
    showErr(app, err);
  }
}

async function uploadBlobToTranscribe(blob, mime, micBtn, app) {
  voiceBusy = true;
  micBtn.disabled = true;
  micBtn.textContent = "转写中…";
  try {
    const b64 = await new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result || "").split(",")[1] || "");
      r.onerror = rej;
      r.readAsDataURL(blob);
    });
    if (!b64 || b64.length < 100) {
      throw new Error("未录到有效声音，请说话后再点完成");
    }
    const out = await H("/api/voice/transcribe", {
      method: "POST",
      body: JSON.stringify({ audioBase64: b64, mime: mime || blob.type || "audio/mp4" })
    });
    const liveInput = document.getElementById("in");
    if (out.text && out.text.trim()) {
      if (liveInput) {
        liveInput.value = (liveInput.value ? liveInput.value + " " : "") + out.text.trim();
        liveInput.focus();
      }
    } else {
      showErr(app, new Error("未识别到清晰人声，请靠近麦克风重试"));
    }
  } catch (err) {
    showErr(app, err);
  } finally {
    voiceBusy = false;
    micBtn.disabled = false;
    micBtn.textContent = "语音";
  }
}

function bindVoiceButton(micBtn, input, app) {
  if (!micBtn) return;
  const cancelBtn = document.getElementById("micCancelBtn");
  const tipBox = document.getElementById("httpsTipBox");
  let mediaRec = null;
  let streamRef = null;
  let recording = false;
  let cancelled = false;
  let recTimer = null;
  let recSec = 0;

  const resetRecUi = () => {
    recording = false;
    if (recTimer) { clearInterval(recTimer); recTimer = null; }
    recSec = 0;
    micBtn.classList.remove("rec");
    micBtn.textContent = "语音";
    if (cancelBtn) cancelBtn.hidden = true;
    if (streamRef) {
      streamRef.getTracks().forEach(t => { try { t.stop(); } catch {} });
      streamRef = null;
    }
  };

  if (cancelBtn) {
    cancelBtn.onclick = () => {
      cancelled = true;
      voiceBusy = false;
      try { if (mediaRec && mediaRec.state !== "inactive") mediaRec.stop(); } catch {}
      resetRecUi();
    };
  }

  const showHttpsGuide = () => {
    if (!tipBox) { input.focus(); return; }
    const httpsUrl = HTTPS_PORT > 0
      ? ("https://" + location.hostname + ":" + HTTPS_PORT + "/pair?t=" + encodeURIComponent(token))
      : "";
    tipBox.hidden = false;
    tipBox.innerHTML = "<div style='font-weight:600;color:#93c5fd;margin-bottom:4px'>开启网页直接麦克风录音</div>"
      + "<div class='muted'>手机浏览器安全策略仅在 HTTPS 页面开放网页麦克风（当前为普通 HTTP 连接）。</div>"
      + "<div class='acts'>"
      + (httpsUrl ? "<button type='button' class='primary' id='goHttpsBtn'>切换 HTTPS 语音版</button>" : "")
      + "<button type='button' id='focusKbBtn'>直接用键盘听写</button>"
      + "<button type='button' id='closeTipBtn'>关闭</button>"
      + "</div>"
      + (httpsUrl ? "<div class='muted' style='margin-top:6px;font-size:11px'>首次进入若 Safari 提示自签名证书，点「显示详细信息 → 访问此网站」即可永久生效。</div>" : "");
    const goBtn = document.getElementById("goHttpsBtn");
    if (goBtn) goBtn.onclick = () => { location.href = httpsUrl; };
    const kbBtn = document.getElementById("focusKbBtn");
    if (kbBtn) kbBtn.onclick = () => { tipBox.hidden = true; input.focus(); };
    const clBtn = document.getElementById("closeTipBtn");
    if (clBtn) clBtn.onclick = () => { tipBox.hidden = true; };
  };

  micBtn.onclick = async () => {
    if (tipBox) tipBox.hidden = true;
    // 1) 非安全上下文（局域网明文 http://192.168.x.x）：绝不弹出文件夹，直接引导一键切换 HTTPS 语音版或键盘听写
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showHttpsGuide();
      return;
    }

    // 2) 安全上下文（HTTPS / localhost）：页内 1 键真实麦克风录音 → Mac 离线 Whisper 转写
    if (recording && mediaRec) {
      cancelled = false;
      mediaRec.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef = stream;
      const chunks = [];
      const mimeCandidates = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg"];
      const chosenMime = (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported)
        ? (mimeCandidates.find(m => MediaRecorder.isTypeSupported(m)) || "")
        : "";
      mediaRec = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
      cancelled = false;
      recording = true;
      voiceBusy = true;
      recSec = 0;
      micBtn.classList.add("rec");
      micBtn.textContent = "完成 0:00";
      if (cancelBtn) cancelBtn.hidden = false;
      recTimer = setInterval(() => {
        recSec += 1;
        micBtn.textContent = "完成 " + Math.floor(recSec / 60) + ":" + String(recSec % 60).padStart(2, "0");
      }, 1000);

      mediaRec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
      mediaRec.onstop = async () => {
        const wasCancelled = cancelled;
        const finalMime = (mediaRec && mediaRec.mimeType) || chosenMime || "audio/mp4";
        resetRecUi();
        if (wasCancelled) { voiceBusy = false; return; }
        if (chunks.length === 0) {
          voiceBusy = false;
          showErr(app, new Error("未采集到音频，请说话后再点击完成"));
          return;
        }
        const blob = new Blob(chunks, { type: finalMime });
        await uploadBlobToTranscribe(blob, finalMime, micBtn, app);
      };
      // 不传短 timeslice，确保 iOS Safari 输出完整单段 MP4/AAC 文件头而非碎片
      mediaRec.start();
    } catch (err) {
      resetRecUi();
      voiceBusy = false;
      showErr(app, new Error("未获得麦克风权限：" + (err && err.message ? err.message : "请在手机浏览器设置中允许麦克风访问")));
    }
  };
}

setInterval(() => {
  if (document.hidden || sending || voiceBusy) return;
  const active = document.activeElement;
  if (active && active.tagName === "INPUT") return;
  if (view.name === "home") renderHome();
  else if (view.name === "thread") showThread(view.bot, view.thread, true);
}, 5000);

renderHome();
</script>
</body></html>`;

export class PairServer {
  private server: Server | null = null;
  private httpsServer: HttpsServer | null = null;
  private port = 0;
  private httpsPort = 0;

  constructor(
    private pairs: PairStore,
    private handlers: PairServerHandlers,
  ) {}

  get listeningPort(): number {
    return this.port;
  }

  get listeningHttpsPort(): number {
    return this.httpsPort;
  }

  async start(
    host = "0.0.0.0",
    port = 0,
    tls?: { key: string; cert: string; httpsPort?: number },
  ): Promise<{ port: number; httpsPort: number }> {
    if (!this.server) {
      const tryListenHttp = (targetPort: number) =>
        new Promise<Server>((resolve, reject) => {
          const srv = createServer((req, res) => {
            void this.handle(req, res);
          });
          srv.once("error", reject);
          srv.listen(targetPort, host, () => resolve(srv));
        });
      try {
        this.server = await tryListenHttp(port);
      } catch (err: any) {
        if (port !== 0 && err?.code === "EADDRINUSE") {
          this.server = await tryListenHttp(0);
        } else {
          throw err;
        }
      }
      const addr = this.server.address();
      this.port = typeof addr === "object" && addr ? addr.port : port;
    }

    if (tls && tls.key && tls.cert && !this.httpsServer) {
      const targetHttps = tls.httpsPort ?? 0;
      const tryListenHttps = (p: number) =>
        new Promise<HttpsServer>((resolve, reject) => {
          const srv = createHttpsServer({ key: tls.key, cert: tls.cert }, (req, res) => {
            void this.handle(req, res);
          });
          srv.once("error", reject);
          srv.listen(p, host, () => resolve(srv));
        });
      try {
        this.httpsServer = await tryListenHttps(targetHttps);
      } catch (err: any) {
        if (targetHttps !== 0 && err?.code === "EADDRINUSE") {
          this.httpsServer = await tryListenHttps(0);
        } else {
          throw err;
        }
      }
      const hAddr = this.httpsServer.address();
      this.httpsPort = typeof hAddr === "object" && hAddr ? hAddr.port : targetHttps;
    }

    return { port: this.port, httpsPort: this.httpsPort };
  }

  async stop(): Promise<void> {
    const s = this.server;
    const hs = this.httpsServer;
    this.server = null;
    this.httpsServer = null;
    this.port = 0;
    this.httpsPort = 0;
    await Promise.all([
      s ? new Promise<void>((resolve) => s.close(() => resolve())) : Promise.resolve(),
      hs ? new Promise<void>((resolve) => hs.close(() => resolve())) : Promise.resolve(),
    ]);
  }

  private auth(req: IncomingMessage): ReturnType<PairStore["authenticate"]> {
    const h = req.headers.authorization || "";
    const m = /^Bearer\s+(.+)$/i.exec(h);
    const q = req.url ? new URL(req.url, "http://x").searchParams.get("t") : null;
    const token = (m?.[1] || q || "").trim();
    if (!token) return null;
    return this.pairs.authenticate(token);
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    if (req.method === "OPTIONS") {
      send(res, 204, {});
      return;
    }
    const url = new URL(req.url || "/", "http://x");
    const path = url.pathname;

    if (req.method === "GET" && (path === "/" || path === "/pair")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(PAIR_HTML.replace("__HARNESS_HTTPS_PORT__", String(this.httpsPort || 0)));
      return;
    }

    if (path.startsWith("/api/")) {
      const pair = this.auth(req);
      if (!pair) {
        send(res, 401, { error: "未配对或访问权限已被电脑端吊销" });
        return;
      }
      try {
        if (req.method === "GET" && path === "/api/me") {
          send(res, 200, { id: pair.id, label: pair.label, createdAt: pair.createdAt });
          return;
        }
        if (req.method === "GET" && path === "/api/inbox") {
          send(res, 200, this.handlers.listInbox());
          return;
        }
        if (req.method === "GET" && path === "/api/bots") {
          send(res, 200, this.handlers.listBots());
          return;
        }
        if (req.method === "GET" && path === "/api/board") {
          send(res, 200, this.handlers.listBoard ? this.handlers.listBoard() : { issues: [] });
          return;
        }
        if (req.method === "POST" && path === "/api/board/review") {
          const raw = await readBody(req);
          const body = JSON.parse(raw || "{}") as { id?: string; decision?: "approve" | "request_changes"; note?: string };
          if (!body.id || (body.decision !== "approve" && body.decision !== "request_changes")) {
            send(res, 400, { error: "需要合法的 id 与 decision" });
            return;
          }
          if (!this.handlers.reviewIssue) {
            send(res, 501, { error: "任务看板验收接口未接通" });
            return;
          }
          send(res, 200, this.handlers.reviewIssue(body.id, body.decision, body.note) ?? { ok: true });
          return;
        }
        if (req.method === "POST" && path === "/api/threads/new") {
          const raw = await readBody(req);
          const body = JSON.parse(raw || "{}") as { botId?: string; title?: string };
          if (!body.botId) {
            send(res, 400, { error: "需要 botId" });
            return;
          }
          if (!this.handlers.createThread) {
            send(res, 501, { error: "新建会话未接通" });
            return;
          }
          const created = await this.handlers.createThread(body.botId, body.title);
          send(res, 200, created);
          return;
        }
        if (req.method === "GET" && path.startsWith("/api/threads/")) {
          const botId = decodeURIComponent(path.slice("/api/threads/".length));
          send(res, 200, this.handlers.listThreads(botId));
          return;
        }
        if (req.method === "GET" && path.startsWith("/api/messages/")) {
          const sid = decodeURIComponent(path.slice("/api/messages/".length));
          send(res, 200, this.handlers.listMessages(sid, 50));
          return;
        }
        if (req.method === "POST" && path === "/api/consent/respond") {
          const raw = await readBody(req);
          const body = JSON.parse(raw || "{}") as { id?: string; decision?: string };
          if (!body.id || !body.decision) {
            send(res, 400, { error: "需要 id 与 decision" });
            return;
          }
          const out = this.handlers.respondConsent(body.id, body.decision) as { ok?: boolean; error?: string };
          if (out && out.ok === false) {
            send(res, 409, out);
            return;
          }
          send(res, 200, out ?? { ok: true });
          return;
        }
        if (req.method === "POST" && path === "/api/choice/respond") {
          const raw = await readBody(req);
          const body = JSON.parse(raw || "{}") as { sessionId?: string; msgId?: number; choiceId?: string; answer?: string };
          if (!body.sessionId || body.msgId == null || !body.choiceId || body.answer == null) {
            send(res, 400, { error: "需要 sessionId / msgId / choiceId / answer" });
            return;
          }
          if (!this.handlers.answerChoice) {
            send(res, 501, { error: "choice 作答未接通" });
            return;
          }
          send(res, 200, this.handlers.answerChoice(body.sessionId, Number(body.msgId), body.choiceId, String(body.answer)));
          return;
        }
        if (req.method === "POST" && path === "/api/inbox/done") {
          const raw = await readBody(req);
          const body = JSON.parse(raw || "{}") as { id?: string };
          if (!body.id) {
            send(res, 400, { error: "需要 id" });
            return;
          }
          if (!this.handlers.markDone) {
            send(res, 501, { error: "标完成未接通" });
            return;
          }
          send(res, 200, this.handlers.markDone(body.id) ?? { ok: true });
          return;
        }
        if (req.method === "POST" && path === "/api/chat/send") {
          const raw = await readBody(req);
          const body = JSON.parse(raw || "{}") as { botId?: string; sessionId?: string; text?: string };
          const text = String(body.text || "").trim();
          if (!body.botId || !body.sessionId || !text) {
            send(res, 400, { error: "需要 botId / sessionId / text" });
            return;
          }
          if (!this.handlers.sendChat) {
            send(res, 501, { error: "发送未接通" });
            return;
          }
          const out = await this.handlers.sendChat(body.botId, body.sessionId, text.slice(0, 4000));
          send(res, 200, out ?? { ok: true });
          return;
        }
        if (req.method === "POST" && path === "/api/voice/transcribe") {
          const raw = await readBody(req, 25_000_000);
          const body = JSON.parse(raw || "{}") as { audioBase64?: string; mime?: string };
          if (!body.audioBase64) {
            send(res, 400, { error: "缺少录音音频数据" });
            return;
          }
          if (!this.handlers.transcribeAudio) {
            send(res, 501, { error: "桌面端语音转写服务未就绪" });
            return;
          }
          const out = await this.handlers.transcribeAudio(body.audioBase64, body.mime || "audio/mp4");
          send(res, 200, out);
          return;
        }
        if (req.method === "POST" && path === "/api/voice/synthesize") {
          const raw = await readBody(req);
          const body = JSON.parse(raw || "{}") as { text?: string };
          if (!body.text || !String(body.text).trim()) {
            send(res, 400, { error: "缺少待朗读文本" });
            return;
          }
          if (!this.handlers.synthesizeSpeech) {
            send(res, 501, { error: "桌面端语音合成服务未就绪" });
            return;
          }
          const out = await this.handlers.synthesizeSpeech(String(body.text));
          send(res, 200, out);
          return;
        }
        send(res, 404, { error: "not found" });
      } catch (e) {
        send(res, 500, { error: e instanceof Error ? e.message : String(e) });
      }
      return;
    }

    send(res, 404, { error: "not found" });
  }
}
