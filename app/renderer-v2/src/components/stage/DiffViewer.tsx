import React, { useMemo, useState } from "react";
import { Undo2 } from "lucide-react";
import { parseUnifiedDiff, buildSplitDiffRows, type ParsedDiffLine } from "../../lib/diffParser";

function DiffLineContent({ line }: { line: ParsedDiffLine }) {
  if (line.kind === "hunk") return <>{line.content}</>;
  if (!line.inlineSpans || line.inlineSpans.length === 0) {
    return <>{`${line.prefix}${line.content}` || " "}</>;
  }
  const hiCls = line.kind === "del"
    ? "rounded-xs bg-rose-500/30 text-rose-950 dark:bg-rose-500/35 dark:text-rose-100"
    : "rounded-xs bg-emerald-500/30 text-emerald-950 dark:bg-emerald-500/35 dark:text-emerald-100";
  return (
    <>
      {line.prefix}
      {line.inlineSpans.map((sp, i) =>
        sp.changed ? (
          <mark key={i} className={hiCls}>{sp.text}</mark>
        ) : (
          <React.Fragment key={i}>{sp.text}</React.Fragment>
        ),
      )}
    </>
  );
}

export function DiffViewer({
  filePath,
  lines,
  viewMode,
  onInlineComment,
  onRevertHunk,
}: {
  filePath: string;
  lines: string[];
  viewMode: "unified" | "split";
  onInlineComment: (lineNo: number | null, lineText: string, note: string) => Promise<void>;
  onRevertHunk?: (hunkIdx: number) => Promise<void>;
}) {
  const parsed = useMemo(() => parseUnifiedDiff(lines), [lines]);
  const splitRows = useMemo(() => (viewMode === "split" ? buildSplitDiffRows(parsed) : []), [parsed, viewMode]);
  const [commentLineIdx, setCommentLineIdx] = useState<number | null>(null);
  const [note, setNote] = useState("");

  // 预先为每个 hunk 行分配 0-based hunkIndex
  const hunkIndexByLine = useMemo(() => {
    const map = new Map<number, number>();
    let h = 0;
    for (const l of parsed) {
      if (l.kind === "hunk") map.set(l.index, h++);
    }
    return map;
  }, [parsed]);

  const lineCls = (kind: ParsedDiffLine["kind"]) =>
    kind === "add"
      ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
      : kind === "del"
      ? "bg-rose-500/12 text-rose-600 dark:text-rose-400"
      : kind === "hunk"
      ? "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
      : "text-[var(--fg-secondary)]";

  if (viewMode === "split") {
    return (
      <div className="max-h-72 overflow-auto border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono text-[11px] leading-relaxed">
        {splitRows.map((row, i) => {
          if (row.left?.kind === "hunk") {
            return (
              <div key={i} className="bg-[var(--bg-elevated)] px-3 py-0.5 text-[10.5px] text-[var(--fg-muted)]">
                {row.left.content}
              </div>
            );
          }
          const rightLine = row.right;
          const isCommenting = rightLine && commentLineIdx === rightLine.index;
          return (
            <div key={i}>
              <div className="grid grid-cols-2 divide-x divide-[var(--border-subtle)]">
                <div className={`flex min-w-0 ${row.left ? lineCls(row.left.kind) : "bg-[var(--bg-surface)]/40"}`}>
                  <span className="w-9 shrink-0 select-none border-r border-[var(--border-subtle)] px-1.5 text-right text-[10px] text-[var(--fg-muted)]/70 tabular-nums">
                    {row.left?.oldLine ?? ""}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre px-2">{row.left ? <DiffLineContent line={row.left} /> : " "}</span>
                </div>
                <div
                  onClick={() => {
                    if (rightLine && rightLine.kind !== "hunk") {
                      setCommentLineIdx(isCommenting ? null : rightLine.index);
                      setNote("");
                    }
                  }}
                  title={rightLine ? "点击该行发起 PR 级行内批注返工" : undefined}
                  className={`group flex min-w-0 cursor-pointer ${rightLine ? lineCls(rightLine.kind) : "bg-[var(--bg-surface)]/40"}`}
                >
                  <span className="w-9 shrink-0 select-none border-r border-[var(--border-subtle)] px-1.5 text-right text-[10px] text-[var(--fg-muted)]/70 tabular-nums">
                    {rightLine?.newLine ?? ""}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre px-2">{rightLine ? <DiffLineContent line={rightLine} /> : " "}</span>
                </div>
              </div>
              {isCommenting && rightLine && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!note.trim()) return;
                    const txt = note.trim();
                    setCommentLineIdx(null);
                    setNote("");
                    await onInlineComment(rightLine.newLine, rightLine.content, txt);
                  }}
                  className="flex items-center gap-1.5 border-y border-[var(--accent)]/40 bg-[var(--accent-soft)]/35 px-3 py-1.5 font-sans"
                >
                  <span className="shrink-0 font-mono text-[10px] font-semibold text-[var(--accent)]">
                    L{rightLine.newLine ?? rightLine.oldLine ?? "?"}
                  </span>
                  <input
                    autoFocus
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={`针对 ${filePath.split("/").pop()}:L${rightLine.newLine ?? "?"} 写行内修改批注…`}
                    className="min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] outline-none"
                  />
                  <button type="submit" className="cursor-pointer rounded-md bg-[var(--accent)] px-2 py-0.5 text-[10.5px] font-medium text-white">
                    行内返工
                  </button>
                </form>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="max-h-72 overflow-auto border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono text-[11px] leading-relaxed">
      <div className="w-max min-w-full">
        {parsed.map((line) => {
          const isCommenting = commentLineIdx === line.index;
          const hIdx = hunkIndexByLine.get(line.index);
          if (line.kind === "hunk") {
            return (
              <div key={line.index} className="flex items-center justify-between gap-2 bg-[var(--bg-elevated)] px-3 py-1 text-[10.5px] text-[var(--fg-muted)]">
                <span className="truncate font-mono">{line.content}</span>
                {onRevertHunk && hIdx !== undefined && (
                  <button
                    type="button"
                    onClick={() => void onRevertHunk(hIdx)}
                    title="仅撤销这一个变更块（保留同一文件中其他改动）"
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-sans text-[10px] font-medium text-[var(--fg-secondary)] hover:border-rose-500/40 hover:text-rose-500"
                  >
                    <Undo2 className="h-2.5 w-2.5" />
                    撤销此块
                  </button>
                )}
              </div>
            );
          }
          return (
            <div key={line.index}>
              <div
                onClick={() => {
                  setCommentLineIdx(isCommenting ? null : line.index);
                  setNote("");
                }}
                className={`group flex cursor-pointer items-stretch hover:brightness-95 dark:hover:brightness-110 ${lineCls(line.kind)}`}
              >
                <span className="w-9 shrink-0 select-none border-r border-[var(--border-subtle)] px-1.5 py-0.5 text-right text-[10px] text-[var(--fg-muted)]/70 tabular-nums">
                  {line.oldLine ?? ""}
                </span>
                <span className="w-9 shrink-0 select-none border-r border-[var(--border-subtle)] px-1.5 py-0.5 text-right text-[10px] text-[var(--fg-muted)]/70 tabular-nums">
                  {line.newLine ?? ""}
                </span>
                <span className="w-5 shrink-0 select-none text-center opacity-0 transition-opacity group-hover:opacity-100">
                  <span className="font-sans font-bold text-[var(--accent)]">+</span>
                </span>
                <span className="flex-1 whitespace-pre py-0.5 pr-4">
                  <DiffLineContent line={line} />
                </span>
              </div>
              {isCommenting && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!note.trim()) return;
                    const txt = note.trim();
                    setCommentLineIdx(null);
                    setNote("");
                    await onInlineComment(line.newLine ?? line.oldLine, line.content, txt);
                  }}
                  className="flex items-center gap-1.5 border-y border-[var(--accent)]/40 bg-[var(--accent-soft)]/35 px-3 py-1.5 font-sans"
                >
                  <span className="shrink-0 font-mono text-[10px] font-semibold text-[var(--accent)]">
                    L{line.newLine ?? line.oldLine ?? "?"}
                  </span>
                  <input
                    autoFocus
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="写这一行的审阅批注，回车直接打回给 Bot 精准修改…"
                    className="min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] outline-none"
                  />
                  <button type="submit" className="cursor-pointer rounded-md bg-[var(--accent)] px-2 py-0.5 text-[10.5px] font-medium text-white">
                    行内返工
                  </button>
                </form>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
