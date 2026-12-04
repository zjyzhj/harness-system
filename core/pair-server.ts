/**
 * G12-R：配对网页 HTTP（局域网）。
 * 只读对话/线程/收件箱 + 同意；不跑 agent；响应经 sanitizePairPayload。
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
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
<html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Harness 配对</title>
<style>
body{font-family:-apple-system,sans-serif;margin:0;background:#fafaf8;color:#1a1a1c}
header,main{max-width:480px;margin-left:auto;margin-right:auto}
header{padding:14px 16px;border-bottom:1px solid #e6e6e1;background:#f3f3f0;font-weight:600;display:flex;gap:10px;align-items:center}
header .nav{font-size:13px;font-weight:500;color:#2f5fb8;background:none;border:none;min-height:44px;padding:8px 10px;box-sizing:border-box}
main{padding:12px 16px 80px;display:flex;flex-direction:column;gap:10px}
.card{background:#fafaf8;border:1px solid #e6e6e1;border-radius:12px;padding:10px 12px}
.muted{color:#8b8b86;font-size:12px}
button{border:1px solid #e6e6e1;background:#fafaf8;border-radius:10px;padding:10px 14px;margin:2px 6px 2px 0;min-height:44px;font-size:15px}
button.primary{background:#2f8f4e;color:#fff;border-color:#2f8f4e}
.err{color:#9a3a12;background:#fdf4ef;border:1px solid #e8c4b0;border-radius:10px;padding:8px 10px;font-size:13px}
.trust{font-size:12.5px;line-height:1.45;margin:0 0 8px;padding:8px 10px;border-radius:10px;background:#eef3fc;border:1px solid #d5e2f8;color:#1a1a1c}
.row{display:flex;justify-content:space-between;gap:8px;align-items:center;padding:8px 0;min-height:44px;box-sizing:border-box;border-bottom:1px solid #f0f0ec;cursor:pointer}
.row:last-child{border-bottom:none}
.msg{padding:8px 0;border-bottom:1px solid #f0f0ec;font-size:14px;line-height:1.4}
.msg .who{font-size:11px;color:#8b8b86;margin-bottom:2px}
.composer{position:fixed;left:50%;transform:translateX(-50%);width:min(480px,100%);bottom:0;box-sizing:border-box;background:#fafaf8;border-top:1px solid #e6e6e1;padding:8px 12px;display:flex;gap:8px}
.composer input{flex:1;min-width:0;min-height:44px;box-sizing:border-box;border:1px solid #e6e6e1;border-radius:10px;padding:8px 12px;font-size:16px;background:#fafaf8;color:#1a1a1c}
.tabs{display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap}
.tabs .tab{min-height:44px;background:#f3f3f0}
.tabs .tab.on{background:#1a1a1c;color:#fafaf8;border-color:#1a1a1c}
.inbox-item{padding:8px 0;border-top:1px solid #f0f0ec}
.empty{padding:12px 0;text-align:center}
.acts{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.pill{font-size:12px;border-radius:999px;padding:2px 8px;background:#f3f3f0;color:#8b8b86;white-space:nowrap}
.pill[data-st="waiting"]{color:#2f5fb8;background:#eef3fc}
.pill[data-st="running"]{color:#8a5a0a;background:#fbf3e4}
.pill[data-st="error"]{color:#9a3a12;background:#fdf4ef}
.pill[data-st="stopped"]{color:#8b8b86}
</style></head>
<body>
<header><span id="hd">Harness · 手机配对</span><button type="button" class="nav" id="back" hidden>← 返回</button></header>
<main id="app"><p class="muted">校验令牌…</p></main>
<script>
const token = new URLSearchParams(location.search).get("t") || localStorage.getItem("harness.pairToken") || "";
if (token) localStorage.setItem("harness.pairToken", token);
const H = (path, opt={}) => fetch(path, { ...opt, headers: { ...(opt.headers||{}), authorization: "Bearer "+token, "content-type":"application/json" } }).then(async r => {
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
});
function esc(s){ return String(s??"").replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
const STATUS = ${JSON.stringify(STATUS_LABELS)};
function stLabel(s){ return STATUS[s] || ""; }
let view = { name: "home" };
const back = document.getElementById("back");
const hd = document.getElementById("hd");
back.onclick = () => {
  if (view.name === "thread") showBot(view.bot);
  else home();
};
async function home() {
  view = { name: "home" };
  back.hidden = true;
  hd.textContent = "Harness · 手机配对";
  const app = document.getElementById("app");
  try {
    const me = await H("/api/me");
    const inbox = await H("/api/inbox");
    const bots = await H("/api/bots");
    const needs = inbox.needs || [];
    const info = inbox.info || [];
    const done = inbox.done || [];
    const tab = window.__pairTab || "needs";
    window.__pairTab = tab;
    const rows = tab === "info" ? info : tab === "done" ? done : needs;
    const tabBtn = (id, label, n) => "<button type='button' class='tab"+(tab===id?" on":"")+"' data-tab='"+id+"'>"+label+(n?" "+n:"")+"</button>";
    const item = (n) => {
      let acts = "";
      const choiceBtn = (ans, label) => "<button data-choice='1' data-sid='"+esc(n.sessionId)+"' data-mid='"+esc(n.msgId)+"' data-cid='"+esc(n.choiceId)+"' data-ans='"+esc(ans)+"'>"+esc(label)+"</button>";
      if (n.consentId) acts = "<div class='trust'>不点就停着，软件不会自己授权。</div><div class='acts'><button class='primary' data-c='"+esc(n.consentId)+"' data-d='allow-once'>允许一次</button><button data-c='"+esc(n.consentId)+"' data-d='deny'>拒绝</button></div>";
      else if ((n.kind === "choice" || n.kind === "confirm") && n.choiceId && n.sessionId != null && n.msgId != null) {
        if (n.mode === "confirm" || n.kind === "confirm") {
          acts = "<div class='trust'>选了才写进对话。</div><div class='acts'>"+choiceBtn("确认","确认")+choiceBtn("取消","取消")+choiceBtn("（已忽略）","忽略")+"</div>";
        } else {
          const opts = (n.options||[]).slice(0,4);
          acts = "<div class='trust'>选了才写进对话。</div><div class='acts'>"+opts.map((o,i)=>{
            const key = String.fromCharCode(65+i);
            return choiceBtn(key+". "+o, key+". "+o);
          }).join("")+choiceBtn("（已忽略）","忽略")+"</div>";
        }
      } else if (n.tab === "info" && n.id) {
        acts = "<div class='acts'><button data-done='"+esc(n.id)+"'>标完成</button></div>";
      }
      return "<div class='inbox-item'><div>"+esc(n.title||n.kind||"待办")+"</div><div class='muted'>"+esc(n.preview||"")+"</div>"+acts+"</div>";
    };
    app.innerHTML = "<div class='trust'>批准只在你点了之后生效。不点就停着，软件不会自己授权。</div>"
      + "<div class='card'><b>"+esc(me.label||"已配对")+"</b><div class='muted'>与电脑收件箱同一份待办。批完后桌面角标会一起变。</div></div>"
      + "<div class='card'><div class='tabs'>"+tabBtn("needs","等你",needs.length)+tabBtn("info","通知",info.length)+tabBtn("done","完成",done.length)+"</div>"
      + (rows.length ? rows.map(item).join("") : "<div class='empty'><b>"+(tab==="needs"?"没有等你的事":"这一页是空的")+"</b><div class='muted'>Bot 列表仍在下面。</div></div>")
      + "</div>"
      + "<div class='card'><b>Bot</b>"+(bots.length?bots.map(b=>{
        const lab = stLabel(b.state);
        const pill = lab ? "<span class='pill' data-st='"+esc(b.state||"")+"'>"+esc(lab)+"</span>" : "";
        return "<div class='row' role='button' tabindex='0' data-bot='"+esc(b.id)+"' data-name='"+esc(b.name)+"'><div>"+esc(b.name)+(b.section?(" <span class=muted>· "+esc(b.section)+"</span>"):"")+"</div><span>"+pill+"</span></div>";
      }).join(""):"<div class='empty'><b>还没有 bot</b><div class='muted'>先在电脑上建一只。</div></div>")+"</div>";
    app.querySelectorAll("[data-tab]").forEach(btn => btn.onclick = () => { window.__pairTab = btn.dataset.tab; home(); });
    app.querySelectorAll("[data-c]").forEach(btn => btn.onclick = async () => {
      try { await H("/api/consent/respond", { method:"POST", body: JSON.stringify({ id: btn.dataset.c, decision: btn.dataset.d }) }); home(); }
      catch(e){ const m=document.createElement("div"); m.className="err"; m.textContent=String(e.message||e); app.prepend(m); }
    });
    app.querySelectorAll("[data-done]").forEach(btn => btn.onclick = async () => {
      try { await H("/api/inbox/done", { method:"POST", body: JSON.stringify({ id: btn.dataset.done }) }); home(); }
      catch(e){ const m=document.createElement("div"); m.className="err"; m.textContent=String(e.message||e); app.prepend(m); }
    });
    app.querySelectorAll("[data-choice]").forEach(btn => btn.onclick = async () => {
      try {
        await H("/api/choice/respond", { method:"POST", body: JSON.stringify({
          sessionId: btn.dataset.sid, msgId: Number(btn.dataset.mid), choiceId: btn.dataset.cid, answer: btn.dataset.ans
        })});
        home();
      } catch(e){ const m=document.createElement("div"); m.className="err"; m.textContent=String(e.message||e); document.getElementById("app")?.prepend(m); }
    });
    app.querySelectorAll("[data-bot]").forEach(row => {
      const go = () => showBot({ id: row.dataset.bot, name: row.dataset.name });
      row.onclick = go;
      row.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } };
    });
  } catch (e) {
    app.innerHTML = "<p class='err'>配对失败："+esc(String(e.message||e))+"</p><p class='muted'>请在电脑上重新扫码或打开链接。</p>";
  }
}
async function showBot(bot) {
  view = { name: "bot", bot };
  back.hidden = false;
  hd.textContent = bot.name || "Bot";
  const app = document.getElementById("app");
  app.innerHTML = "<p class='muted'>加载线程…</p>";
  try {
    const threads = await H("/api/threads/"+encodeURIComponent(bot.id));
    const list = Array.isArray(threads) ? threads : (threads.threads || []);
    app.innerHTML = "<div class='card'><b>线程</b>"+(list.length?list.map(t=>{
      const lab = stLabel(t.runState);
      return "<div class='row' role='button' tabindex='0' data-sid='"+esc(t.id)+"' data-title='"+esc(t.title||"对话")+"'><div>"+esc(t.title||"对话")+(lab?"<div class='muted'>"+esc(lab)+"</div>":"")+"</div><span class='muted'>›</span></div>";
    }).join(""):"<div class='empty'><b>还没有线程</b><div class='muted'>在电脑上先发一句，线程会出现在这里。</div></div>")+"</div>";
    app.querySelectorAll("[data-sid]").forEach(row => {
      const go = () => showThread(bot, { id: row.dataset.sid, title: row.dataset.title });
      row.onclick = go;
      row.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } };
    });
  } catch(e){ app.innerHTML = "<p class='err'>"+esc(String(e.message||e))+"</p>"; }
}
async function showThread(bot, thread) {
  view = { name: "thread", bot, thread };
  back.hidden = false;
  hd.textContent = thread.title || "对话";
  const app = document.getElementById("app");
  app.innerHTML = "<p class='muted'>加载消息…</p>";
  try {
    const msgs = await H("/api/messages/"+encodeURIComponent(thread.id));
    const list = Array.isArray(msgs) ? msgs : (msgs.messages || []);
    app.innerHTML = "<div class='card' id='msgs'>"+(list.length?list.map(m=>{
      const text = typeof m.content === "string" ? m.content : (Array.isArray(m.content)?m.content.filter(b=>b.type==="text").map(b=>b.text).join(""):JSON.stringify(m.content));
      return "<div class='msg'><div class='who'>"+esc(m.role||m.from||"")+"</div>"+esc(String(text||"").slice(0,2000))+"</div>";
    }).join(""):"<div class='muted'>暂无消息</div>")+"</div>"
      + "<div class='composer'><input id='in' placeholder='发给 "+esc(bot.name)+"' /><button class='primary' id='send'>发送</button></div>";
    const box = document.getElementById("msgs");
    if (box) box.scrollTop = box.scrollHeight;
    document.getElementById("send").onclick = async () => {
      const input = document.getElementById("in");
      const text = (input.value||"").trim();
      if (!text) {
        app.querySelectorAll(":scope > .err").forEach((n) => n.remove());
        const m = document.createElement("div");
        m.className = "err";
        m.setAttribute("role", "alert");
        m.textContent = "先写一句再发送";
        app.prepend(m);
        return;
      }
      try {
        await H("/api/chat/send", { method:"POST", body: JSON.stringify({ botId: bot.id, sessionId: thread.id, text }) });
        input.value = "";
        showThread(bot, thread);
      } catch(e){ const m=document.createElement("div"); m.className="err"; m.textContent=String(e.message||e); document.getElementById("app")?.prepend(m); }
    };
  } catch(e){ app.innerHTML = "<p class='err'>"+esc(String(e.message||e))+"</p>"; }
}
home();
</script>
</body></html>`;

export class PairServer {
  private server: Server | null = null;
  private port = 0;

  constructor(
    private pairs: PairStore,
    private handlers: PairServerHandlers,
  ) {}

  get listeningPort(): number {
    return this.port;
  }

  async start(host = "0.0.0.0", port = 0): Promise<{ port: number }> {
    if (this.server) return { port: this.port };
    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });
    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(port, host, () => resolve());
    });
    const addr = this.server.address();
    this.port = typeof addr === "object" && addr ? addr.port : port;
    return { port: this.port };
  }

  async stop(): Promise<void> {
    const s = this.server;
    this.server = null;
    this.port = 0;
    if (!s) return;
    await new Promise<void>((resolve) => s.close(() => resolve()));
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
      res.end(PAIR_HTML);
      return;
    }

    if (path.startsWith("/api/")) {
      const pair = this.auth(req);
      if (!pair) {
        send(res, 401, { error: "未配对或已吊销" });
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
        if (req.method === "GET" && path.startsWith("/api/threads/")) {
          const botId = decodeURIComponent(path.slice("/api/threads/".length));
          send(res, 200, this.handlers.listThreads(botId));
          return;
        }
        if (req.method === "GET" && path.startsWith("/api/messages/")) {
          const sid = decodeURIComponent(path.slice("/api/messages/".length));
          send(res, 200, this.handlers.listMessages(sid, 40));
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
        send(res, 404, { error: "not found" });
      } catch (e) {
        send(res, 500, { error: e instanceof Error ? e.message : String(e) });
      }
      return;
    }

    send(res, 404, { error: "not found" });
  }
}
