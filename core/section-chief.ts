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

export type RosterBot = SectionBot & {
  role?: string;
  persona?: string;
  isMaster?: boolean;
  petEnabled?: boolean;
  hidden?: boolean;
};

/**
 * 按部门名（精确或包含匹配）查找该部门全部成员及主管（Chief）。
 * 供 bot.ask / bot.broadcast / issue.create 按部门路由或派单使用。
 */
export function resolveDepartmentTarget<T extends RosterBot>(
  bots: T[],
  query: string,
  excludeBotId?: string,
): { sectionName: string; members: T[]; chief: T | null } | null {
  const q = (query || "").trim();
  if (!q) return null;
  const visible = bots.filter((b) => !b.hidden && b.id !== excludeBotId && sectionOf(b).length > 0);
  if (!visible.length) return null;

  const sections = [...new Set(visible.map((b) => sectionOf(b)))];
  const exact = sections.find((s) => s === q || s.toLowerCase() === q.toLowerCase());
  const fuzzy =
    exact ??
    sections.find(
      (s) =>
        s.toLowerCase().includes(q.toLowerCase()) ||
        (q.length >= 2 && q.toLowerCase().includes(s.toLowerCase())),
    );
  if (!fuzzy) return null;

  const members = visible.filter((b) => sectionOf(b) === fuzzy);
  if (!members.length) return null;
  const chief =
    members.find((b) => b.chiefOfStaff) ??
    visible.find((b) => (b.managedSections ?? []).map((x) => x.trim()).includes(fuzzy)) ??
    members.find((b) => b.isMaster) ??
    members[0] ??
    null;
  return { sectionName: fuzzy, members, chief };
}

export type RosterDepartmentMeta = {
  name: string;
  mission?: string;
  boundaryNote?: string;
};

/**
 * 生成注入运行时系统提示的团队与部门层级名册：
 * - 若团队尚无任何部门划分，退化为简洁扁平列表；
 * - 若存在部门（section）或主管（chiefOfStaff / managedSections），按部门树输出汇报层级、主管标识、部门使命与权限边界。
 */
export function formatTeamDepartmentRoster(
  self: RosterBot,
  allBots: RosterBot[],
  departments?: RosterDepartmentMeta[],
): string {
  const peers = allBots.filter((b) => b.id !== self.id && !b.hidden);
  if (!peers.length) return "";

  const hasAnySection = allBots.some((b) => !b.hidden && (sectionOf(b).length > 0 || b.chiefOfStaff || (b.managedSections?.length ?? 0) > 0));
  const formatMemberLine = (b: RosterBot, indent = "") => {
    const badges: string[] = [];
    if (b.isMaster) badges.push("总主控");
    if (b.chiefOfStaff) badges.push("本部门主管");
    const extraManaged = (b.managedSections ?? []).map((s) => s.trim()).filter((s) => s && s !== sectionOf(b));
    if (extraManaged.length) badges.push(`分管:${extraManaged.join("/")}`);
    if (b.petEnabled) badges.push("桌宠上台中");
    if (b.name === self.name) badges.push("和你同名但不是你，是另一个 bot");
    const badgeStr = badges.length ? `，${badges.join("，")}` : "";
    const personaStr = b.persona ? `：${b.persona.slice(0, 40)}` : "";
    return `${indent}- ${b.name}（${b.role || "通用助手"}${badgeStr}）${personaStr}`;
  };

  if (!hasAnySection) {
    return peers.map((b) => formatMemberLine(b)).join("\n");
  }

  const byDept = new Map<string, RosterBot[]>();
  for (const b of peers) {
    const sec = sectionLabel(sectionOf(b));
    const arr = byDept.get(sec) ?? [];
    arr.push(b);
    byDept.set(sec, arr);
  }

  const lines: string[] = [];
  const ownSec = sectionOf(self);
  const ownManaged = managedSectionsOf(self);
  if (ownSec || ownManaged.length) {
    const identityBits: string[] = [];
    if (ownSec) identityBits.push(`你隶属部门「${ownSec}」`);
    if (self.chiefOfStaff && ownSec) identityBits.push(`担任「${ownSec}」部门主管 (Chief)`);
    if (ownManaged.length) identityBits.push(`管辖范围：${ownManaged.join("、")}`);
    lines.push(`（你的组织席位：${identityBits.join(" · ")}）`);
  }

  const deptMetaByName = new Map<string, RosterDepartmentMeta>();
  for (const d of departments ?? []) {
    const key = (d?.name || "").trim();
    if (key) deptMetaByName.set(key, d);
  }

  for (const [deptName, members] of byDept.entries()) {
    const chief = members.find((m) => m.chiefOfStaff);
    const selfIsChiefHere = self.chiefOfStaff && sectionLabel(ownSec) === deptName;
    const chiefTag = chief ? ` · 主管: ${chief.name}` : selfIsChiefHere ? ` · 主管: ${self.name}（你）` : "";
    const meta = deptMetaByName.get(deptName);
    const metaParts = [
      meta?.mission ? `使命: ${meta.mission.slice(0, 60)}` : "",
      meta?.boundaryNote ? `边界: ${meta.boundaryNote.slice(0, 60)}` : "",
    ].filter(Boolean);
    const metaSuffix = metaParts.length ? ` — ${metaParts.join("｜")}` : "";
    lines.push(`▸ 部门【${deptName}】（${members.length} 人${chiefTag}）${metaSuffix}`);
    for (const m of members) {
      lines.push(formatMemberLine(m, "  "));
    }
  }
  return lines.join("\n");
}
