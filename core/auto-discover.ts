/**
 * G17：零配置冷启动自动探测（对标 OpenClaw 2026）
 * 自动发现本机正在运行的 Ollama / LM Studio 模型，以及已安装的 Coding CLI（Claude / Codex / Cursor / Antigravity），
 * 实现打开软件 30 秒免填 Base URL / API Key 即可开聊。
 */
import { probeCodingAgents, type CodingAgentStatus } from "./coding-agents";

export interface LocalModelCandidate {
  id: string;
  source: "ollama" | "lmstudio";
  name: string;
  model: string;
  baseUrl: string;
  sizeBytes?: number;
}

export interface LocalDiscoveryResult {
  scannedAt: number;
  ollama: { online: boolean; baseUrl: string; models: LocalModelCandidate[] };
  lmstudio: { online: boolean; baseUrl: string; models: LocalModelCandidate[] };
  codingClis: CodingAgentStatus[];
}

export async function probeOllama(
  baseUrl = process.env.OLLAMA_HOST || "http://127.0.0.1:11434",
  fetchImpl: typeof fetch = fetch,
): Promise<{ online: boolean; baseUrl: string; models: LocalModelCandidate[] }> {
  const clean = baseUrl.replace(/\/+$/, "");
  const openaiBase = `${clean}/v1`;
  try {
    const res = await fetchImpl(`${clean}/api/tags`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return { online: false, baseUrl: openaiBase, models: [] };
    const data = (await res.json()) as { models?: Array<{ name?: string; size?: number }> };
    const models: LocalModelCandidate[] = (data.models ?? [])
      .filter((m) => typeof m.name === "string" && m.name.trim())
      .map((m) => ({
        id: `ollama:${m.name}`,
        source: "ollama",
        name: `Ollama · ${m.name}`,
        model: m.name!,
        baseUrl: openaiBase,
        sizeBytes: typeof m.size === "number" ? m.size : undefined,
      }));
    return { online: true, baseUrl: openaiBase, models };
  } catch {
    return { online: false, baseUrl: openaiBase, models: [] };
  }
}

export async function probeLmStudio(
  baseUrl = process.env.LMSTUDIO_HOST || "http://127.0.0.1:1234",
  fetchImpl: typeof fetch = fetch,
): Promise<{ online: boolean; baseUrl: string; models: LocalModelCandidate[] }> {
  const clean = baseUrl.replace(/\/+$/, "");
  const openaiBase = clean.endsWith("/v1") ? clean : `${clean}/v1`;
  try {
    const res = await fetchImpl(`${openaiBase}/models`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return { online: false, baseUrl: openaiBase, models: [] };
    const data = (await res.json()) as { data?: Array<{ id?: string }> };
    const models: LocalModelCandidate[] = (data.data ?? [])
      .filter((m) => typeof m.id === "string" && m.id.trim())
      .map((m) => ({
        id: `lmstudio:${m.id}`,
        source: "lmstudio",
        name: `LM Studio · ${m.id}`,
        model: m.id!,
        baseUrl: openaiBase,
      }));
    return { online: true, baseUrl: openaiBase, models };
  } catch {
    return { online: false, baseUrl: openaiBase, models: [] };
  }
}

export async function scanLocalRuntimes(opts?: {
  ollamaUrl?: string;
  lmstudioUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<LocalDiscoveryResult> {
  const [ollama, lmstudio, codingClis] = await Promise.all([
    probeOllama(opts?.ollamaUrl, opts?.fetchImpl),
    probeLmStudio(opts?.lmstudioUrl, opts?.fetchImpl),
    probeCodingAgents(),
  ]);
  return {
    scannedAt: Date.now(),
    ollama,
    lmstudio,
    codingClis,
  };
}
