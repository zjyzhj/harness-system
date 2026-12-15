/**
 * 灵境 2.0 · 流式句级切分器与并发语音播放调度辅助
 *
 * 把 SSE 流式吐出的文本增量按自然中英文句末标点即时切句，
 * 做到第 1 句吐出即立刻送入 TTS，将首字发声延迟压低 ~70%。
 */

const SENTENCE_BREAK_RE = /[。！？!?;；\n]/;
const CLAUSE_BREAK_RE = /[，,、：:]/;

/** 清洗不适合语音朗读的 Markdown / 情绪标记，仅留自然口语 */
export function sanitizeSpeechSentence(raw: string): string {
  return String(raw || "")
    .replace(/\[emotion:[a-z_]+\]/gi, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^[#>*\-\s]+/gm, "")
    .replace(/[*_~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 从模型输出提取可选的轻量情绪标签（如 [emotion:joy]）或按语义推断 */
export function inferRealmEmotion(text: string): "neutral" | "joy" | "proud" | "focus" | "warn" | "empathetic" | "shy" {
  const tag = text.match(/\[emotion:(neutral|joy|proud|focus|warn|empathetic|shy)\]/i);
  if (tag?.[1]) return tag[1].toLowerCase() as ReturnType<typeof inferRealmEmotion>;
  const s = text.toLowerCase();
  if (/风险|警告|失败|报错|异常|拦截|高危|error|warn|blocked/i.test(s)) return "warn";
  if (/搞定|完成|通过|太棒|恭喜|成功|pass|done|ready/i.test(s)) return "proud";
  if (/开心|哈哈|高兴|微笑|欢迎|愉快/i.test(s)) return "joy";
  if (/辛苦|别担心|慢慢来|陪着你|安慰|抱抱|放心/i.test(s)) return "empathetic";
  if (/正在|分析|检查|检索|扫描|对比|审阅|diff/i.test(s)) return "focus";
  return "neutral";
}

export interface SentenceSplitterOptions {
  /** 首句最短触发字符数，越短首字开口越快（默认 8） */
  firstMinChars?: number;
  /** 后续句最短触发字符数（默认 14） */
  minChars?: number;
  /** 单句硬切上限，避免无标点长段阻塞（默认 96） */
  maxChars?: number;
}

export class StreamingSentenceSplitter {
  private buf = "";
  private emittedCount = 0;
  private readonly firstMinChars: number;
  private readonly minChars: number;
  private readonly maxChars: number;

  constructor(opts: SentenceSplitterOptions = {}) {
    this.firstMinChars = opts.firstMinChars ?? 8;
    this.minChars = opts.minChars ?? 14;
    this.maxChars = opts.maxChars ?? 96;
  }

  /** 喂入增量文本，返回本批可立即送去 TTS 的完整短句数组 */
  push(delta: string): string[] {
    if (!delta) return [];
    this.buf += delta;
    const out: string[] = [];

    while (this.buf.length > 0) {
      const minLen = this.emittedCount === 0 ? this.firstMinChars : this.minChars;

      // 1. 优先在自然句末标点切分
      let cutIdx = -1;
      for (let i = 0; i < this.buf.length; i++) {
        if (SENTENCE_BREAK_RE.test(this.buf[i]!)) {
          const candidate = sanitizeSpeechSentence(this.buf.slice(0, i + 1));
          if (candidate.length >= minLen) {
            cutIdx = i + 1;
            break;
          }
        }
      }

      // 2. 超长无句号时在逗号/冒号处温柔断句，保证流式低延迟
      if (cutIdx < 0 && this.buf.length >= this.maxChars) {
        for (let i = Math.min(this.buf.length - 1, this.maxChars); i >= minLen; i--) {
          if (CLAUSE_BREAK_RE.test(this.buf[i]!) || this.buf[i] === " ") {
            cutIdx = i + 1;
            break;
          }
        }
        if (cutIdx < 0) cutIdx = this.maxChars;
      }

      if (cutIdx < 0) break;

      const piece = sanitizeSpeechSentence(this.buf.slice(0, cutIdx));
      this.buf = this.buf.slice(cutIdx);
      if (piece) {
        out.push(piece);
        this.emittedCount++;
      }
    }

    return out;
  }

  /** 流结束时吐出剩余尾句 */
  flush(): string[] {
    const rest = sanitizeSpeechSentence(this.buf);
    this.buf = "";
    if (!rest) return [];
    this.emittedCount++;
    return [rest];
  }

  reset() {
    this.buf = "";
    this.emittedCount = 0;
  }
}
