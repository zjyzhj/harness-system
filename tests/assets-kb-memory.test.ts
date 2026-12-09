import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalKnowledgeBase } from "../core/local-rag";
import { MemorySystem } from "../core/memory-system";
import { analyzeAutoDream, buildMemoryGraph } from "../app/renderer-v2/src/lib/memoryGraph";

describe("Assets Hub v2: LocalKnowledgeBase & MemorySystem", () => {
  test("KB 支持单文件入库、项目空间绑定与 BM25 + 语义向量混合检索", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-kb-v2-"));
    try {
      const docPath = join(dir, "auth-spec.md");
      writeFileSync(docPath, "# Auth Architecture\nAll API endpoints enforce JWT token validation via RS256.\n", "utf8");

      const kb = new LocalKnowledgeBase(join(dir, "home"));
      const added = kb.addFile(docPath, { projectId: "proj-alpha" });
      expect(added.kind).toBe("file");
      expect(added.fileCount).toBe(1);
      expect(added.chunkCount).toBe(1);
      expect(added.extCounts?.[".md"]).toBe(1);
      expect(added.projectId).toBe("proj-alpha");

      // 纯 BM25 搜完全不同词面的中文问题会未命中
      expect(kb.search("用户登录身份验证")).toEqual([]);

      // 接入模拟语义向量器（对包含 JWT/登录验证的文本给出高余弦相似度）
      kb.setEmbedderProvider(() => ({
        id: "test:semantic-v1",
        minScore: 0.5,
        async embedMany(texts) {
          return texts.map((t) =>
            /jwt|auth|登录|验证/i.test(t) ? [1, 0, 0] : [0, 1, 0],
          );
        },
      }));

      const semHits = await kb.searchHybrid("用户登录身份验证", { projectId: "proj-alpha" });
      expect(semHits.length).toBe(1);
      expect(semHits[0]!.matchMode).toBe("semantic");
      expect(semHits[0]!.relPath).toBe("auth-spec.md");

      // 词法 + 语义双命中时标记为 hybrid
      const hybridHits = await kb.searchHybrid("JWT token validation", { projectId: "proj-alpha" });
      expect(hybridHits.length).toBe(1);
      expect(hybridHits[0]!.matchMode).toBe("hybrid");

      // 切换到无关项目空间时隔离不召回
      const otherProj = await kb.searchHybrid("JWT token validation", { projectId: "proj-other" });
      expect(otherProj).toEqual([]);

      // 解绑项目空间后全局可召回
      kb.updateFolder(added.id, { projectId: null });
      expect((await kb.searchHybrid("JWT token validation", { projectId: "proj-other" })).length).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("MemorySystem 支持全命名空间、preference 原地编辑、冲突检测与真实 AutoDream", () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-mem-v2-"));
    try {
      const mem = new MemorySystem(dir);
      const r1 = mem.add("global", { kind: "rule", content: "回复一律使用简体中文" });
      const r2 = mem.add("global", { kind: "preference", content: "Always reply in English only" });
      const n1 = mem.add("global", { kind: "note", content: "周三发版前核对图标" });

      // 原地编辑内容和分类
      const updated = mem.update("global", n1.id, "每周三发版前核对图标与版本号", "rule");
      expect(updated?.kind).toBe("rule");
      expect(updated?.content).toContain("版本号");

      // 冲突检测识别中英文矛盾规则，不误删
      const dream = mem.autoDream("global");
      expect(dream.conflicts.length).toBe(1);
      expect(dream.conflicts[0]!.reason).toContain("语言偏好冲突");
      expect(mem.list("global").length).toBe(3);

      // preference 会被 buildContext 当作事实/偏好注入
      const ctx = mem.buildContext("bot-a", "你记得我的偏好吗");
      expect(ctx).toContain("Always reply in English only");
      expect(r1.namespace).toBe("global");
      expect(r2.kind).toBe("preference");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("memoryGraph 空态返回 healthScore=null，支持 note 颜色并区分冲突与重复", () => {
    const empty = analyzeAutoDream([]);
    expect(empty.healthScore).toBeNull();

    const report = analyzeAutoDream([
      { id: "1", kind: "rule", content: "必须始终在提交代码前运行测试" },
      { id: "2", kind: "rule", content: "禁止在提交代码前运行测试" },
      { id: "3", kind: "note", content: "临时记录一次部署参数" },
    ]);
    expect(report.conflicts.length).toBe(1);
    expect(report.duplicateIds.length).toBe(0);
    expect(report.healthScore).toBeLessThan(100);

    const g = buildMemoryGraph([{ id: "3", kind: "note", content: "临时记录一次部署参数" }]);
    expect(g.nodes[0]?.kind).toBe("note");
    expect(g.nodes[0]?.color).toBe("#06b6d4");
  });
});
