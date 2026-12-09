import { describe, expect, test } from "bun:test";
import {
  collectMentionedTokens,
  extractActiveMentionQuery,
  parseOmnibarCommand,
  type OmnibarBotRef,
  type OmnibarDeptRef,
  type OmnibarGroupRef,
} from "../app/renderer-v2/src/lib/omnibarParse";

const bots: OmnibarBotRef[] = [
  { id: "b1", name: "测", role: "通用助手" },
  { id: "b2", name: "群", role: "通用助手" },
  { id: "b3", name: "1111", role: "通用助手" },
  { id: "b4", name: "架构主控", role: "技术负责人" },
  { id: "b5", name: "代码执行手", role: "全栈工程师" },
  { id: "b6", name: "Diff 审阅员", role: "质量审阅" },
];

const departments: OmnibarDeptRef[] = [
  { name: "test", bots: [bots[2]!, bots[4]!] },
];

const groups: OmnibarGroupRef[] = [
  { id: "g-rd", name: "研发作战群", members: ["b4", "b5", "b6"] },
];

describe("TeamOmnibar 多目标 @ 解析与广播语义", () => {
  test("@everyone 广播给全队所有智能体，绝不只退化给列表第一个 Bot", () => {
    const r = parseOmnibarCommand("@everyone 在忙什么", { bots, departments, groups });
    expect(r.kind).toBe("everyone");
    expect(r.body).toBe("在忙什么");
    expect(r.targetBotIds).toEqual(["b1", "b2", "b3", "b4", "b5", "b6"]);
  });

  test("仅输入 @everyone 或 @everyone @ 而无正文时 body 为空，禁止误发字面量", () => {
    expect(parseOmnibarCommand("@everyone", { bots, departments }).body).toBe("");
    expect(parseOmnibarCommand("@everyone @", { bots, departments }).body).toBe("");
    expect(parseOmnibarCommand("@测 @群", { bots, departments }).body).toBe("");
    expect(parseOmnibarCommand("@", { bots, departments }).body).toBe("");
  });

  test("@everyone @ 在忙什么 会自动清理悬空 @ 并保留全队广播", () => {
    const r = parseOmnibarCommand("@everyone @ 在忙什么", { bots, departments });
    expect(r.kind).toBe("everyone");
    expect(r.body).toBe("在忙什么");
    expect(r.targetBotIds).toHaveLength(6);
  });

  test("连续点名多个智能体（含名称带空格的 @Diff 审阅员）并发派发给所有被点名成员", () => {
    const r = parseOmnibarCommand("@Diff 审阅员 @代码执行手 @测 检查最近提交", { bots, departments });
    expect(r.kind).toBe("multi");
    expect(r.targetBotIds).toEqual(["b6", "b5", "b1"]);
    expect(r.body).toBe("检查最近提交");
  });

  test("@部门 展开为该部门全部成员，混合 @部门 + @其他成员自动去重合并", () => {
    const deptOnly = parseOmnibarCommand("@test 汇报进度", { bots, departments });
    expect(deptOnly.kind).toBe("dept");
    expect(deptOnly.deptName).toBe("test");
    expect(deptOnly.targetBotIds).toEqual(["b3", "b5"]);
    expect(deptOnly.body).toBe("汇报进度");

    const mixed = parseOmnibarCommand("@test @Diff 审阅员 @1111 联调验收", { bots, departments });
    expect(mixed.kind).toBe("multi");
    expect(mixed.targetBotIds).toEqual(["b3", "b5", "b6"]);
    expect(mixed.body).toBe("联调验收");
  });

  test("@现成群聊 识别为群聊协同", () => {
    const r = parseOmnibarCommand("@研发作战群 开始评审", { bots, departments, groups });
    expect(r.kind).toBe("group");
    expect(r.groupId).toBe("g-rd");
    expect(r.targetBotIds).toEqual(["b4", "b5", "b6"]);
    expect(r.body).toBe("开始评审");
  });

  test("正文中的 npm scope 包名或邮箱不会误触发 @ 菜单，已选标签可被去重识别", () => {
    const known = ["test", "研发作战群", ...bots.map((b) => b.name)];
    expect(extractActiveMentionQuery("@代码执行手 安装 @github/copilot", null, known)).toBeNull();
    expect(extractActiveMentionQuery("@代码执行手 联系 dev@example.com", null, known)).toBeNull();
    expect(extractActiveMentionQuery("@everyone ", null, known)).toBeNull();
    expect(extractActiveMentionQuery("@everyone @", null, known)?.query).toBe("");

    const mentioned = collectMentionedTokens("@everyone @Diff 审阅员 @", known);
    expect(mentioned.has("everyone")).toBe(true);
    expect(mentioned.has("diff 审阅员")).toBe(true);
  });
});
