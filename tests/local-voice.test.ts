import { describe, expect, test } from "bun:test";
import {
  isLocalWhisperCached,
  stripMarkdownForSpeech,
  synthesizeSpeechDataUrl,
  transcribeAudioBuffer,
} from "../core/local-voice";

describe("local-voice zero-config STT + TTS closed loop", () => {
  test("stripMarkdownForSpeech 清洗代码块与 Markdown 符号", () => {
    const raw = "# 标题\n请看 [文档](https://example.com) **重点**：\n```ts\nconst x = 1;\n```\n完成！";
    const clean = stripMarkdownForSpeech(raw);
    expect(clean).not.toContain("https://");
    expect(clean).not.toContain("**");
    expect(clean).toContain("代码片段已略过");
    expect(clean).toContain("重点");
  });

  test("零配置闭环：macOS 原生神经语音合成 .m4a → 本机离线 Whisper Base 识别还原中文", async () => {
    expect(isLocalWhisperCached()).toBe(true);

    // 1) 零 API Key 合成中文语音 (.m4a)
    const tts = await synthesizeSpeechDataUrl("你好，帮我检查今天的任务进度", null);
    expect(tts.ok).toBe(true);
    expect(tts.dataUrl?.startsWith("data:audio/mp4;base64,")).toBe(true);

    const b64 = tts.dataUrl!.split(",")[1]!;
    const m4aBuf = Buffer.from(b64, "base64");
    expect(m4aBuf.length).toBeGreaterThan(2000);

    // 2) 零 API Key 把合成的 .m4a 音频直接喂给本机离线 Whisper Base 转回文字
    const stt = await transcribeAudioBuffer(m4aBuf, "audio/mp4", null);
    expect(stt.engine).toBe("local-whisper-base");
    expect(stt.text.length).toBeGreaterThan(4);
    expect(/你好/.test(stt.text)).toBe(true);
    expect(/任务|任務|进度|進度/.test(stt.text)).toBe(true);
  }, 30_000);
});
