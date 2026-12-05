import { describe, test, expect } from "bun:test";
import { probeLmStudio, probeOllama, scanLocalRuntimes } from "../core/auto-discover";

describe("G17 零配置本机模型自动探测", () => {
  test("成功解析 Ollama /api/tags 与 LM Studio /v1/models 候选模型", async () => {
    const fakeFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith("/api/tags")) {
        return new Response(JSON.stringify({ models: [{ name: "qwen2.5-coder:14b", size: 9_000_000_000 }] }), { status: 200 });
      }
      if (url.endsWith("/v1/models")) {
        return new Response(JSON.stringify({ data: [{ id: "deepseek-r1-distill-qwen-14b" }] }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const ol = await probeOllama("http://127.0.0.1:11434", fakeFetch);
    expect(ol.online).toBe(true);
    expect(ol.models[0]?.model).toBe("qwen2.5-coder:14b");
    expect(ol.models[0]?.baseUrl).toBe("http://127.0.0.1:11434/v1");

    const lm = await probeLmStudio("http://127.0.0.1:1234", fakeFetch);
    expect(lm.online).toBe(true);
    expect(lm.models[0]?.model).toBe("deepseek-r1-distill-qwen-14b");

    const all = await scanLocalRuntimes({ fetchImpl: fakeFetch });
    expect(all.ollama.models.length).toBe(1);
    expect(all.lmstudio.models.length).toBe(1);
    expect(Array.isArray(all.codingClis)).toBe(true);
  });

  test("本机未启动服务时优雅降级不抛错", async () => {
    const downFetch = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;

    const ol = await probeOllama("http://127.0.0.1:19999", downFetch);
    expect(ol.online).toBe(false);
    expect(ol.models).toEqual([]);
  });
});
