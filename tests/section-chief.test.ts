import { describe, expect, test } from "bun:test";
import {
  canManageBot,
  deleteSection,
  faultsForChief,
  managedSectionsOf,
  renameSection,
  proposeConfigMessage,
} from "../core/section-chief";

describe("section-chief S", () => {
  const chief = { id: "c1", name: "Chief", section: "工程", chiefOfStaff: true, managedSections: ["设计"] };
  const eng = { id: "e1", name: "工", section: "工程" };
  const des = { id: "d1", name: "设", section: "设计" };
  const sales = { id: "s1", name: "销", section: "销售" };

  test("managedSections 含本部门与额外负责", () => {
    expect(managedSectionsOf(chief).sort()).toEqual(["工程", "设计"].sort());
    expect(canManageBot(chief, eng)).toBe(true);
    expect(canManageBot(chief, des)).toBe(true);
    expect(canManageBot(chief, sales)).toBe(false);
  });

  test("改名/删部门 bot 仍在", () => {
    const renamed = renameSection([chief, eng, des], "工程", "研发");
    expect(renamed.find((b) => b.id === "e1")?.section).toBe("研发");
    expect(renamed.find((b) => b.id === "c1")?.section).toBe("研发");
    const deleted = deleteSection(renamed, "设计");
    expect(deleted.find((b) => b.id === "d1")?.section).toBeUndefined();
    expect(deleted.find((b) => b.id === "d1")?.id).toBe("d1");
  });

  test("故障只在管辖部门", () => {
    const faults = faultsForChief(chief, [eng, des, sales], [
      { sessionId: "1", botId: "e1", state: "error", title: "e" },
      { sessionId: "2", botId: "s1", state: "error", title: "s" },
      { sessionId: "3", botId: "d1", state: "stopped", title: "d" },
    ]);
    expect(faults.map((f) => f.botId).sort()).toEqual(["d1", "e1"]);
    expect(proposeConfigMessage("Chief", "工", "换模型").includes("不会自动改")).toBe(true);
  });
});
