/**
 * G12-S：部门与 Chief — 沿用 Bot.section；chiefOfStaff / managedSections。
 * 交接不授予配置权（S2）；单人收件箱不复制（S4）。
 */

export type SectionBot = {
  id: string;
  name: string;
  section?: string | null;
  chiefOfStaff?: boolean;
  managedSections?: string[];
};

export function sectionOf(b: { section?: string | null }): string {
  return (b.section || "").trim();
}

export function sectionLabel(sec: string): string {
  return sec || "未分组";
}

/** 该 bot 作为 Chief 可管的部门（本部门 + 额外负责） */
export function managedSectionsOf(b: SectionBot): string[] {
  const out: string[] = [];
  const own = sectionOf(b);
  if (b.chiefOfStaff && own) out.push(own);
  for (const s of b.managedSections ?? []) {
    const t = (s || "").trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

export function canManageSection(chief: SectionBot, targetSection: string): boolean {
  const want = (targetSection || "").trim();
  if (!want) return false;
  return managedSectionsOf(chief).includes(want);
}

export function canManageBot(chief: SectionBot, target: SectionBot): boolean {
  if (chief.id === target.id) return true;
  return canManageSection(chief, sectionOf(target));
}

/** 改名部门：只改 section 字符串，bot/会话仍在 */
export function renameSection(bots: SectionBot[], from: string, to: string): SectionBot[] {
  const a = (from || "").trim();
  const b = (to || "").trim();
  if (!a || a === b) return bots;
  return bots.map((bot) => {
    let next = { ...bot };
    if (sectionOf(bot) === a) next = { ...next, section: b || undefined };
    if (next.managedSections?.length) {
      next = {
        ...next,
        managedSections: next.managedSections.map((s) => ((s || "").trim() === a ? b : s)).filter(Boolean),
      };
    }
    return next;
  });
}

/** 删除部门：清空 section，bot 仍在 */
export function deleteSection(bots: SectionBot[], name: string): SectionBot[] {
  const a = (name || "").trim();
  if (!a) return bots;
  return bots.map((bot) => {
    let next = { ...bot };
    if (sectionOf(bot) === a) {
      const { section: _s, ...rest } = next;
      next = { ...rest, section: undefined };
    }
    if (next.managedSections?.length) {
      next = {
        ...next,
        managedSections: next.managedSections.filter((s) => (s || "").trim() !== a),
      };
    }
    return next;
  });
}

export type ThreadFault = {
  sessionId: string;
  botId: string;
  title?: string;
  state: string;
};

/** Chief 可见：本管部门内 error/stopped 线程 */
export function faultsForChief(
  chief: SectionBot,
  bots: SectionBot[],
  threads: Array<{ sessionId: string; botId: string; title?: string; state: string }>,
): ThreadFault[] {
  const managed = new Set(managedSectionsOf(chief));
  if (!managed.size) return [];
  const botSec = new Map(bots.map((b) => [b.id, sectionOf(b)]));
  return threads.filter((t) => {
    if (t.state !== "error" && t.state !== "stopped") return false;
    const sec = botSec.get(t.botId) || "";
    return managed.has(sec);
  });
}

/** 提议改配置 ≠ 静默写入：返回给 UI/对话的文案 */
export function proposeConfigMessage(chiefName: string, targetName: string, proposal: string): string {
  return `【Chief 提议】${chiefName} 建议调整「${targetName}」的配置：${proposal}\n（这只是提议，不会自动改对方设置；需你或对方确认。）`;
}
