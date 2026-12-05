/**
 * Unified Diff 解析器 + 词级行内差异引擎：
 * - 解析标准 @@ -a,b +c,d @@ 块头并计算精准旧/新行号
 * - 自动为相邻成对的 -/+ 修改行计算词级（Word/Token）高亮区间
 * - 支持生成 Unified 行流与 Side-by-Side Split 对齐行
 */

export interface InlineDiffSpan {
  text: string;
  changed: boolean;
}

export interface ParsedDiffLine {
  index: number;
  kind: "hunk" | "add" | "del" | "ctx";
  oldLine: number | null;
  newLine: number | null;
  prefix: string;
  content: string;
  raw: string;
  inlineSpans?: InlineDiffSpan[];
}

export interface SplitDiffRow {
  left: ParsedDiffLine | null;
  right: ParsedDiffLine | null;
}

const HUNK_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;

function tokenizeInline(s: string): string[] {
  if (!s) return [];
  return s.match(/[A-Za-z0-9_]+|[\u4e00-\u9fff]|\s+|[^\sA-Za-z0-9_\u4e00-\u9fff]/g) ?? [s];
}

function mergeSpans(spans: InlineDiffSpan[]): InlineDiffSpan[] {
  const out: InlineDiffSpan[] = [];
  for (const sp of spans) {
    if (!sp.text) continue;
    const last = out[out.length - 1];
    if (last && last.changed === sp.changed) last.text += sp.text;
    else out.push({ ...sp });
  }
  return out;
}

/** 计算成对旧行与新行之间的词级精准差异区间 */
export function computeInlineWordDiff(
  oldStr: string,
  newStr: string,
): { left: InlineDiffSpan[]; right: InlineDiffSpan[] } {
  if (oldStr === newStr) {
    return {
      left: oldStr ? [{ text: oldStr, changed: false }] : [],
      right: newStr ? [{ text: newStr, changed: false }] : [],
    };
  }
  const a = tokenizeInline(oldStr);
  const b = tokenizeInline(newStr);

  let pre = 0;
  const minLen = Math.min(a.length, b.length);
  while (pre < minLen && a[pre] === b[pre]) pre++;

  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) {
    suf++;
  }

  const aMid = a.slice(pre, a.length - suf);
  const bMid = b.slice(pre, b.length - suf);

  const leftSpans: InlineDiffSpan[] = [];
  const rightSpans: InlineDiffSpan[] = [];

  if (pre > 0) {
    const preText = a.slice(0, pre).join("");
    leftSpans.push({ text: preText, changed: false });
    rightSpans.push({ text: preText, changed: false });
  }

  // 词数适中时跑精确 LCS，否则标记整个中段变化以保 O(1) 渲染流畅度
  if (aMid.length * bMid.length <= 2400 && aMid.length > 0 && bMid.length > 0) {
    const n = aMid.length;
    const m = bMid.length;
    const dp = new Int16Array((n + 1) * (m + 1));
    const stride = m + 1;
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * stride + j] = aMid[i] === bMid[j]
          ? dp[(i + 1) * stride + (j + 1)]! + 1
          : Math.max(dp[(i + 1) * stride + j]!, dp[i * stride + (j + 1)]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (aMid[i] === bMid[j]) {
        leftSpans.push({ text: aMid[i]!, changed: false });
        rightSpans.push({ text: bMid[j]!, changed: false });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j]! >= dp[i * stride + (j + 1)]!) {
        leftSpans.push({ text: aMid[i++]!, changed: true });
      } else {
        rightSpans.push({ text: bMid[j++]!, changed: true });
      }
    }
    while (i < n) leftSpans.push({ text: aMid[i++]!, changed: true });
    while (j < m) rightSpans.push({ text: bMid[j++]!, changed: true });
  } else {
    if (aMid.length) leftSpans.push({ text: aMid.join(""), changed: true });
    if (bMid.length) rightSpans.push({ text: bMid.join(""), changed: true });
  }

  if (suf > 0) {
    const sufText = a.slice(a.length - suf).join("");
    leftSpans.push({ text: sufText, changed: false });
    rightSpans.push({ text: sufText, changed: false });
  }

  return { left: mergeSpans(leftSpans), right: mergeSpans(rightSpans) };
}

export function parseUnifiedDiff(lines: string[]): ParsedDiffLine[] {
  const result: ParsedDiffLine[] = [];
  let oldCursor = 1;
  let newCursor = 1;

  lines.forEach((raw, index) => {
    const hunkMatch = raw.match(HUNK_RE);
    if (hunkMatch) {
      oldCursor = Number.parseInt(hunkMatch[1]!, 10) || 1;
      newCursor = Number.parseInt(hunkMatch[2]!, 10) || 1;
      result.push({
        index,
        kind: "hunk",
        oldLine: null,
        newLine: null,
        prefix: "",
        content: raw,
        raw,
      });
      return;
    }

    if (raw.startsWith("+") && !raw.startsWith("+++")) {
      result.push({
        index,
        kind: "add",
        oldLine: null,
        newLine: newCursor++,
        prefix: "+",
        content: raw.slice(1),
        raw,
      });
      return;
    }

    if (raw.startsWith("-") && !raw.startsWith("---")) {
      result.push({
        index,
        kind: "del",
        oldLine: oldCursor++,
        newLine: null,
        prefix: "-",
        content: raw.slice(1),
        raw,
      });
      return;
    }

    result.push({
      index,
      kind: "ctx",
      oldLine: oldCursor++,
      newLine: newCursor++,
      prefix: raw.startsWith(" ") ? " " : "",
      content: raw.startsWith(" ") ? raw.slice(1) : raw,
      raw,
    });
  });

  // 为相邻的 del/add 修改块配对计算行内词级高亮区间
  let i = 0;
  while (i < result.length) {
    if (result[i]!.kind !== "del") {
      i++;
      continue;
    }
    const delStart = i;
    while (i < result.length && result[i]!.kind === "del") i++;
    const addStart = i;
    while (i < result.length && result[i]!.kind === "add") i++;
    const pairCount = Math.min(addStart - delStart, i - addStart);
    for (let k = 0; k < pairCount; k++) {
      const delLine = result[delStart + k]!;
      const addLine = result[addStart + k]!;
      const diff = computeInlineWordDiff(delLine.content, addLine.content);
      delLine.inlineSpans = diff.left;
      addLine.inlineSpans = diff.right;
    }
  }

  return result;
}

export function buildSplitDiffRows(parsed: ParsedDiffLine[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  let i = 0;

  while (i < parsed.length) {
    const cur = parsed[i]!;
    if (cur.kind === "hunk" || cur.kind === "ctx") {
      rows.push({ left: cur, right: cur });
      i++;
      continue;
    }

    const dels: ParsedDiffLine[] = [];
    const adds: ParsedDiffLine[] = [];
    while (i < parsed.length && parsed[i]!.kind === "del") {
      dels.push(parsed[i]!);
      i++;
    }
    while (i < parsed.length && parsed[i]!.kind === "add") {
      adds.push(parsed[i]!);
      i++;
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      rows.push({
        left: dels[k] ?? null,
        right: adds[k] ?? null,
      });
    }
  }

  return rows;
}
