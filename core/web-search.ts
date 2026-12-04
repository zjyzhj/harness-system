/**
 * 联网搜索与网页正文提取：
 * - 优先使用配置的高质量搜索源（Tavily / Brave Search / Exa / SearXNG）
 * - 零配置时自动回退到 Bing / DuckDuckGo HTML 抓取
 */
export interface SearchResult { title: string; url: string; snippet: string }

export interface SearchBackendConfig {
  tavilyKey?: string;
  braveKey?: string;
  exaKey?: string;
  searxngUrl?: string;
}

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const decodeEntities = (s: string) => s
  .replace(/&nbsp;|&ensp;|&emsp;/g, " ")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, "&");
const stripTags = (s: string) => decodeEntities(s.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

/** Bing 结果链接是 /ck/a 跳转，真实地址 base64 编码在 u=a1… 里 */
function bingTarget(href: string): string {
  const u = decodeEntities(href);
  const m = u.match(/[?&]u=a1([^&]+)/);
  if (!m) return u;
  try {
    return Buffer.from(m[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  } catch {
    return u;
  }
}

export function parseBing(html: string): SearchResult[] {
  const out: SearchResult[] = [];
  for (const block of html.split(/<li class="b_algo"/).slice(1)) {
    const a = block.match(/<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!a) continue;
    const p = block.match(/<p[^>]*>([\s\S]*?)<\/p>/) ?? block.match(/class="b_lineclamp\d*"[^>]*>([\s\S]*?)<\/div>/);
    const url = bingTarget(a[1]);
    if (!/^https?:\/\//.test(url)) continue;
    out.push({ title: stripTags(a[2]), url, snippet: p ? stripTags(p[1]).replace(/^\d{4}年\d{1,2}月\d{1,2}日\s*·\s*/, "") : "" });
  }
  return out;
}

export function parseDuckDuckGo(html: string): SearchResult[] {
  const out: SearchResult[] = [];
  for (const block of html.split(/class="result results_links/).slice(1)) {
    const a = block.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!a) continue;
    let url = decodeEntities(a[1]);
    const uddg = url.match(/[?&]uddg=([^&]+)/);
    if (uddg) url = decodeURIComponent(uddg[1]);
    if (url.startsWith("//")) url = "https:" + url;
    const s = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/);
    out.push({ title: stripTags(a[2]), url, snippet: s ? stripTags(s[1]) : "" });
  }
  return out;
}

async function searchTavily(query: string, limit: number, apiKey: string): Promise<SearchResult[]> {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: apiKey, query, max_results: limit, search_depth: "basic", include_answer: false }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
  const data = await res.json() as { results?: Array<{ title?: string; url?: string; content?: string }> };
  return (data.results ?? [])
    .filter((r) => r.url && /^https?:\/\//.test(r.url))
    .map((r) => ({ title: String(r.title || r.url), url: String(r.url), snippet: String(r.content || "").slice(0, 400) }))
    .slice(0, limit);
}

async function searchBrave(query: string, limit: number, apiKey: string): Promise<SearchResult[]> {
  const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`, {
    headers: { Accept: "application/json", "X-Subscription-Token": apiKey },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`Brave HTTP ${res.status}`);
  const data = await res.json() as { web?: { results?: Array<{ title?: string; url?: string; description?: string }> } };
  return (data.web?.results ?? [])
    .filter((r) => r.url && /^https?:\/\//.test(r.url))
    .map((r) => ({ title: stripTags(String(r.title || r.url)), url: String(r.url), snippet: stripTags(String(r.description || "")).slice(0, 400) }))
    .slice(0, limit);
}

async function searchExa(query: string, limit: number, apiKey: string): Promise<SearchResult[]> {
  const res = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify({ query, numResults: limit, contents: { highlights: { numSentences: 3 } } }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`Exa HTTP ${res.status}`);
  const data = await res.json() as { results?: Array<{ title?: string; url?: string; highlights?: string[]; text?: string }> };
  return (data.results ?? [])
    .filter((r) => r.url && /^https?:\/\//.test(r.url))
    .map((r) => ({ title: String(r.title || r.url), url: String(r.url), snippet: String(r.highlights?.join(" ") || r.text || "").slice(0, 400) }))
    .slice(0, limit);
}

async function searchSearxng(query: string, limit: number, baseUrl: string): Promise<SearchResult[]> {
  const base = baseUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/search?q=${encodeURIComponent(query)}&format=json`, {
    headers: { Accept: "application/json", "User-Agent": UA },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`SearXNG HTTP ${res.status}`);
  const data = await res.json() as { results?: Array<{ title?: string; url?: string; content?: string }> };
  return (data.results ?? [])
    .filter((r) => r.url && /^https?:\/\//.test(r.url))
    .map((r) => ({ title: String(r.title || r.url), url: String(r.url), snippet: String(r.content || "").slice(0, 400) }))
    .slice(0, limit);
}

/** 合并显式配置与环境变量，按优先级尝试专业搜索源 → 兜底 HTML 抓取 */
export function resolveSearchConfig(cfg?: SearchBackendConfig): SearchBackendConfig {
  return {
    tavilyKey: cfg?.tavilyKey?.trim() || process.env.TAVILY_API_KEY?.trim() || undefined,
    braveKey: cfg?.braveKey?.trim() || process.env.BRAVE_API_KEY?.trim() || undefined,
    exaKey: cfg?.exaKey?.trim() || process.env.EXA_API_KEY?.trim() || undefined,
    searxngUrl: cfg?.searxngUrl?.trim() || process.env.SEARXNG_URL?.trim() || undefined,
  };
}

export async function webSearch(query: string, limit = 6, cfg?: SearchBackendConfig): Promise<SearchResult[]> {
  const q = query.trim();
  if (!q) throw new Error("搜索词为空");
  const resolved = resolveSearchConfig(cfg);
  const apiProviders: Array<() => Promise<SearchResult[]>> = [];
  if (resolved.tavilyKey) apiProviders.push(() => searchTavily(q, limit, resolved.tavilyKey!));
  if (resolved.braveKey) apiProviders.push(() => searchBrave(q, limit, resolved.braveKey!));
  if (resolved.exaKey) apiProviders.push(() => searchExa(q, limit, resolved.exaKey!));
  if (resolved.searxngUrl) apiProviders.push(() => searchSearxng(q, limit, resolved.searxngUrl!));

  let lastErr = "";
  for (const run of apiProviders) {
    try {
      const hits = await run();
      if (hits.length) return hits.slice(0, limit);
      lastErr = "没有结果";
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
  }

  const zh = /[\u4e00-\u9fa5]/.test(q);
  const tries: [string, (h: string) => SearchResult[]][] = [
    [`https://cn.bing.com/search?q=${encodeURIComponent(q)}${zh ? "" : "&ensearch=1"}`, parseBing],
    [`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, parseDuckDuckGo],
  ];
  for (const [url, parse] of tries) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": zh ? "zh-CN,zh;q=0.9" : "en-US,en;q=0.9" }, signal: AbortSignal.timeout(12_000) });
      if (!res.ok) { lastErr = `HTTP ${res.status}`; continue; }
      const seen = new Set<string>();
      const hits = parse(await res.text()).filter((r) => !seen.has(r.url) && seen.add(r.url));
      if (hits.length) return hits.slice(0, limit);
      lastErr = "没有结果";
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`搜索失败：${lastErr}`);
}

/** 网页 → 标题 + 可读正文（优先提取 article/main 主干，保留标题层级，识别空壳 SPA） */
export function readableText(html: string): { title: string; text: string; spaHint?: boolean } {
  const title = stripTags(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  // 优先抽正文主容器，避开侧栏与页脚噪声
  const mainMatch = html.match(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1>/i);
  const src = mainMatch && mainMatch[2].length > 400 ? mainMatch[2] : html;
  const body = src
    .replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe|aside)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl, inner) => `\n${"#".repeat(Number(lvl))} ${stripTags(inner)}\n`)
    .replace(/<\/(p|div|li|h[4-6]|tr|section|article|br|blockquote|pre)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n");
  const text = decodeEntities(body.replace(/<[^>]+>/g, " "))
    .split("\n").map((l) => l.replace(/[ \t\r\f\v]+/g, " ").trim()).filter(Boolean).join("\n");
  const looksSpa = text.length < 140 && /<script\b/i.test(html) && /(id="(?:root|app|__next|__nuxt)"|window\.__|enable javascript)/i.test(html);
  return { title, text, spaHint: looksSpa || undefined };
}

/** 本机 / 局域网 / 链路本地地址（访问它们要用户授权，防止被网页诱导去扫内网） */
export function isPrivateAddress(ip: string): boolean {
  const v = ip.replace(/^\[|\]$/g, "").toLowerCase();
  if (v === "localhost" || v === "::1" || v === "::" || v.startsWith("fe80:") || v.startsWith("fc") || v.startsWith("fd")) return true;
  const m4 = v.replace(/^::ffff:/, "").match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m4) return false;
  const [a, b] = [Number(m4[1]), Number(m4[2])];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

export async function isPrivateHost(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (isPrivateAddress(host) || /\.(local|localhost|internal|lan|home)$/i.test(host)) return true;
  try {
    const { lookup } = await import("node:dns/promises");
    const addrs = await lookup(host, { all: true });
    return addrs.some((a) => isPrivateAddress(a.address));
  } catch {
    return false;
  }
}

/** 读响应正文，超过 maxBytes 就停（不把超大文件整个读进内存） */
export async function readCapped(res: Response, maxBytes = 2_000_000): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= maxBytes) { await reader.cancel().catch(() => {}); break; }
  }
  return new TextDecoder().decode(Buffer.concat(chunks.map((c) => Buffer.from(c))));
}

/** 访问网址：每一跳重定向都检查是不是内网地址；allowPrivate 由调用方在用户授权后传入 */
export async function safeFetch(url: string, opts: {
  allowPrivate?: boolean;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  method?: string;
  body?: BodyInit | null;
} = {}): Promise<Response> {
  let current = url;
  const method = (opts.method ?? "GET").toUpperCase();
  for (let hop = 0; hop < 6; hop++) {
    const u = new URL(current);
    if (!/^https?:$/.test(u.protocol)) throw new Error("URL 需以 http(s):// 开头");
    if (!opts.allowPrivate && (await isPrivateHost(u.hostname))) throw new PrivateAddressError(u.host);
    // 仅首跳带 body；重定向按常见客户端行为改 GET 且不重放 body
    const res = await fetch(current, {
      method: hop === 0 ? method : "GET",
      body: hop === 0 ? opts.body ?? undefined : undefined,
      headers: { "User-Agent": UA, ...opts.headers },
      signal: opts.signal ?? AbortSignal.timeout(20_000),
      redirect: "manual",
    });
    const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!loc) return res;
    current = new URL(loc, current).toString();
  }
  throw new Error("重定向次数太多");
}

export class PrivateAddressError extends Error {
  constructor(public host: string) {
    super(`${host} 是本机或局域网地址`);
  }
}

export async function fetchPage(url: string, maxChars = 12_000, opts: { allowPrivate?: boolean } = {}): Promise<{ title: string; text: string; url: string }> {
  if (!/^https?:\/\//.test(url)) throw new Error("URL 需以 http(s):// 开头");
  const res = await safeFetch(url, { allowPrivate: opts.allowPrivate });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get("content-type") ?? "";
  const raw = await readCapped(res);
  if (!/html/i.test(type) && !/^\s*</.test(raw)) return { title: url, text: raw.slice(0, maxChars), url: res.url || url };
  const { title, text, spaHint } = readableText(raw);
  const clipped = text.length > maxChars ? `${text.slice(0, maxChars)}\n…（正文已截断）` : text;
  const suffix = spaHint ? "\n\n（提示：该页面为前端动态渲染，静态抓取正文极少；建议改用 browser.open + browser.read 读取完整内容）" : "";
  return { title: title || url, text: clipped + suffix, url: res.url || url };
}
