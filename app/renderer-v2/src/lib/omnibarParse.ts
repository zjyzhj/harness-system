export interface OmnibarBotRef {
  id: string;
  name: string;
  role?: string;
  isMaster?: boolean;
}

export interface OmnibarDeptRef {
  name: string;
  bots: OmnibarBotRef[];
}

export interface OmnibarGroupRef {
  id: string;
  name: string;
  members: string[];
}

export interface ActiveMentionMatch {
  query: string;
  atStart: number;
  atEnd: number;
}

export interface ParsedOmnibarCommand {
  kind: "empty" | "everyone" | "group" | "dept" | "multi" | "single";
  body: string;
  targetBotIds: string[];
  targetLabel: string;
  explicitMention: boolean;
  groupId?: string;
  deptName?: string;
}

const EVERYONE_ALIASES = ["everyone", "所有人", "全员"];

/**
 * 提取光标处正在输入的 `@xxx` 查询串：
 * - 支持智能体/部门/群名中带空格（如 `@Diff 审阅员`）
 * - 若已完整命中某个已知名称且后面跟了空格，视为该标签已选完，返回 null 收起菜单
 * - 忽略邮箱或 npm scope 包名（如 `user@example.com`、`@github/copilot`）
 */
export function extractActiveMentionQuery(
  value: string,
  cursorPos: number | null | undefined,
  knownNames: string[],
): ActiveMentionMatch | null {
  const pos = typeof cursorPos === "number" && cursorPos >= 0 ? Math.min(cursorPos, value.length) : value.length;
  const head = value.slice(0, pos);
  const atIdx = head.lastIndexOf("@");
  if (atIdx < 0) return null;
  if (atIdx > 0 && !/\s/.test(head[atIdx - 1]!)) return null;

  const after = head.slice(atIdx + 1);
  if (after.length > 24 || /[/\n\r]/.test(after)) return null;

  const allTokens = [...EVERYONE_ALIASES, ...knownNames]
    .map((s) => s.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  const lowerAfter = after.toLowerCase();
  for (const tok of allTokens) {
    if (lowerAfter.startsWith(`${tok.toLowerCase()} `)) {
      return null;
    }
  }

  return {
    query: lowerAfter,
    atStart: atIdx,
    atEnd: pos,
  };
}

/**
 * 收集输入框中已经明确 `@` 过的 token（小写，不含 `@`），用于过滤候选列表避免重复插入 `@everyone @everyone`。
 */
export function collectMentionedTokens(value: string, knownNames: string[]): Set<string> {
  const out = new Set<string>();
  if (!value) return out;
  const allTokens = [...EVERYONE_ALIASES, ...knownNames]
    .map((s) => s.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  let i = 0;
  while (i < value.length) {
    if (value[i] === "@" && (i === 0 || /\s/.test(value[i - 1]!))) {
      const rest = value.slice(i + 1);
      const lowerRest = rest.toLowerCase();
      let matchedLen = 0;
      for (const tok of allTokens) {
        const tLower = tok.toLowerCase();
        const nextCh = rest[tok.length];
        if (lowerRest.startsWith(tLower) && (nextCh === undefined || /[\s,，、;；:：]/.test(nextCh))) {
          if (EVERYONE_ALIASES.includes(tLower)) out.add("everyone");
          else out.add(tLower);
          matchedLen = tok.length;
          break;
        }
      }
      i += 1 + matchedLen;
    } else {
      i++;
    }
  }
  return out;
}

/**
 * 解析总控指挥舱输入：
 * - 支持 `@everyone` / `@所有人` / `@全员` 真全队并发广播
 * - 支持连续点名多个目标（如 `@测 @群 在忙什么`、`@test @Diff 审阅员 联调`）
 * - 支持带空格的智能体/部门/群聊名（如 `@Diff 审阅员`）
 * - 自动剥离多余的悬空 `@`（如 `@everyone @`），若剥离标签后无正文则 body 为空，防止误发脏指令
 */
export function parseOmnibarCommand(
  rawInput: string,
  opts: {
    bots: OmnibarBotRef[];
    departments?: OmnibarDeptRef[];
    groups?: OmnibarGroupRef[];
    activeBotId?: string | null;
  },
): ParsedOmnibarCommand {
  const bots = opts.bots ?? [];
  const departments = (opts.departments ?? []).filter((d) => d.name.trim() && d.bots.length > 0);
  const groups = (opts.groups ?? []).filter((g) => g.name.trim() && g.members.length > 0);

  if (bots.length === 0) {
    return {
      kind: "empty",
      body: rawInput.trim(),
      targetBotIds: [],
      targetLabel: "暂无智能体",
      explicitMention: false,
    };
  }

  const botIdSet = new Set(bots.map((b) => b.id));

  type TokenMatcher = {
    name: string;
    lower: string;
    type: "everyone" | "dept" | "group" | "bot";
    botId?: string;
    dept?: OmnibarDeptRef;
    group?: OmnibarGroupRef;
  };

  const matchers: TokenMatcher[] = [
    ...EVERYONE_ALIASES.map((a) => ({ name: a, lower: a.toLowerCase(), type: "everyone" as const })),
    ...departments.map((d) => ({ name: d.name, lower: d.name.toLowerCase(), type: "dept" as const, dept: d })),
    ...groups
      .filter((g) => !departments.some((d) => d.name.toLowerCase() === g.name.toLowerCase()))
      .map((g) => ({ name: g.name, lower: g.name.toLowerCase(), type: "group" as const, group: g })),
    ...bots.map((b) => ({ name: b.name, lower: b.name.toLowerCase(), type: "bot" as const, botId: b.id })),
  ].sort((a, b) => b.name.length - a.name.length);

  let isEveryone = false;
  const pickedBotIds: string[] = [];
  const pickedDepts: OmnibarDeptRef[] = [];
  const pickedGroups: OmnibarGroupRef[] = [];
  const addBotId = (id: string) => {
    if (botIdSet.has(id) && !pickedBotIds.includes(id)) pickedBotIds.push(id);
  };

  // 1. 消费开头连续的 @标签（支持多个 @A @B、逗号/顿号/空格分隔，以及末尾悬空的裸 @）
  let rest = rawInput.trim();
  let consumedLeading = false;
  while (rest.startsWith("@")) {
    const afterAt = rest.slice(1);
    // 裸 `@`（后面只有空白或已到末尾）
    if (!afterAt || /^[\s,，、;；]+/.test(afterAt)) {
      rest = afterAt.replace(/^[\s,，、;；]+/, "");
      consumedLeading = true;
      continue;
    }

    const lowerAfter = afterAt.toLowerCase();
    let hit: TokenMatcher | undefined;
    for (const m of matchers) {
      const nextCh = afterAt[m.name.length];
      if (lowerAfter.startsWith(m.lower) && (nextCh === undefined || /[\s,，、;；:：]/.test(nextCh))) {
        hit = m;
        break;
      }
    }

    if (!hit) break;

    consumedLeading = true;
    if (hit.type === "everyone") {
      isEveryone = true;
      for (const b of bots) addBotId(b.id);
    } else if (hit.type === "dept" && hit.dept) {
      if (!pickedDepts.some((d) => d.name === hit.dept!.name)) pickedDepts.push(hit.dept);
      for (const b of hit.dept.bots) addBotId(b.id);
    } else if (hit.type === "group" && hit.group) {
      if (!pickedGroups.some((g) => g.id === hit.group!.id)) pickedGroups.push(hit.group);
      for (const id of hit.group.members) addBotId(id);
    } else if (hit.type === "bot" && hit.botId) {
      addBotId(hit.botId);
    }

    rest = afterAt.slice(hit.name.length).replace(/^[\s,，、;；:：]+/, "");
  }

  // 清理正文末尾残留的裸 `@`（如用户在 `@everyone 在忙什么 @` 还没选完就直接点发送）
  let cleanBody = rest.replace(/(?:^|\s+)@\s*$/, "").trim();

  // 2. 若开头没有 @标签，检查句中是否显式点名了 @everyone 或已知 @成员/@部门
  if (!consumedLeading && cleanBody.includes("@")) {
    let idx = 0;
    const rangesToStrip: Array<[number, number]> = [];
    while (idx < cleanBody.length) {
      if (cleanBody[idx] === "@" && (idx === 0 || /\s/.test(cleanBody[idx - 1]!))) {
        const sub = cleanBody.slice(idx + 1);
        const lowerSub = sub.toLowerCase();
        let hit: TokenMatcher | undefined;
        for (const m of matchers) {
          const nextCh = sub[m.name.length];
          if (lowerSub.startsWith(m.lower) && (nextCh === undefined || /[\s,，、;；:：!?！？。]/.test(nextCh))) {
            hit = m;
            break;
          }
        }
        if (hit) {
          if (hit.type === "everyone") {
            isEveryone = true;
            for (const b of bots) addBotId(b.id);
            rangesToStrip.push([idx, idx + 1 + hit.name.length]);
          } else if (hit.type === "dept" && hit.dept) {
            if (!pickedDepts.some((d) => d.name === hit.dept!.name)) pickedDepts.push(hit.dept);
            for (const b of hit.dept.bots) addBotId(b.id);
          } else if (hit.type === "group" && hit.group) {
            if (!pickedGroups.some((g) => g.id === hit.group!.id)) pickedGroups.push(hit.group);
            for (const id of hit.group.members) addBotId(id);
          } else if (hit.type === "bot" && hit.botId) {
            addBotId(hit.botId);
          }
          idx += 1 + hit.name.length;
          continue;
        }
      }
      idx++;
    }
    if (rangesToStrip.length > 0) {
      let rebuilt = "";
      let last = 0;
      for (const [s, e] of rangesToStrip) {
        rebuilt += cleanBody.slice(last, s);
        last = e;
      }
      rebuilt += cleanBody.slice(last);
      cleanBody = rebuilt.replace(/\s+/g, " ").trim();
    }
  }

  const explicitMention = isEveryone || pickedBotIds.length > 0 || pickedDepts.length > 0 || pickedGroups.length > 0;

  if (isEveryone) {
    const allIds = bots.map((b) => b.id);
    return {
      kind: "everyone",
      body: cleanBody,
      targetBotIds: allIds,
      targetLabel: `全队并发 (${allIds.length})`,
      explicitMention: true,
    };
  }

  // 仅点名了单个现成群聊且没有额外拼其他成员
  if (pickedGroups.length === 1 && pickedDepts.length === 0 && pickedBotIds.length === pickedGroups[0]!.members.filter((id) => botIdSet.has(id)).length) {
    const g = pickedGroups[0]!;
    return {
      kind: "group",
      body: cleanBody,
      targetBotIds: pickedBotIds,
      targetLabel: `群聊: ${g.name} (${pickedBotIds.length})`,
      explicitMention: true,
      groupId: g.id,
    };
  }

  // 仅点名了单个部门
  if (pickedDepts.length === 1 && pickedGroups.length === 0 && pickedBotIds.length === pickedDepts[0]!.bots.length) {
    const d = pickedDepts[0]!;
    return {
      kind: d.bots.length > 1 ? "dept" : "single",
      body: cleanBody,
      targetBotIds: pickedBotIds,
      targetLabel: `部门: ${d.name} (${pickedBotIds.length})`,
      explicitMention: true,
      deptName: d.name,
    };
  }

  if (pickedBotIds.length > 1) {
    const names = pickedBotIds
      .slice(0, 2)
      .map((id) => bots.find((b) => b.id === id)?.name ?? id)
      .join("、");
    return {
      kind: "multi",
      body: cleanBody,
      targetBotIds: pickedBotIds,
      targetLabel: `并发 (${pickedBotIds.length}): ${names}${pickedBotIds.length > 2 ? "…" : ""}`,
      explicitMention: true,
    };
  }

  if (pickedBotIds.length === 1) {
    const b = bots.find((x) => x.id === pickedBotIds[0])!;
    return {
      kind: "single",
      body: cleanBody,
      targetBotIds: [b.id],
      targetLabel: `@${b.name}`,
      explicitMention: true,
    };
  }

  // 未写任何已知 @标签：优先全局主控 → 当前激活智能体 → 首位智能体
  const master = bots.find((b) => b.isMaster);
  const active = opts.activeBotId ? bots.find((b) => b.id === opts.activeBotId) : undefined;
  const fallback = master ?? active ?? bots[0]!;
  return {
    kind: "single",
    body: cleanBody,
    targetBotIds: [fallback.id],
    targetLabel: master ? `主控: ${master.name}` : `默认: ${fallback.name}`,
    explicitMention: false,
  };
}
