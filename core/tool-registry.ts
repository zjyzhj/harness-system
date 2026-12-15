/**
 * 工具注册表：名称 / 前缀 → 描述 + 执行函数 + 原生 JSON Schema / 读写属性。
 * BotRuntime 只负责循环；加工具 = register，不再改巨型 switch。
 */
import type { Bot, ContentBlock, ToolDescription as WireToolDescription } from "./types";
import { CORE_TOOL_META, toNativeFnName, type CoreToolMeta } from "./runtime/native-schemas";

export type ToolOutcome = {
  output: string;
  blocks?: ContentBlock[];
  halt?: boolean;
  checkpoint?: { id: string; path: string; existed: boolean; added: number; removed: number; diffLines: string[]; truncated?: boolean };
};

/** 一轮调用的上下文（由 runtime 填好再交给 handler） */
export interface ToolCtx {
  bot: Bot;
  tool: string;
  args: Record<string, unknown>;
  originalText: string;
  depth: number;
  sessionId?: string;
  /** 调用方自定义的本轮状态（如联网来源列表） */
  turn?: unknown;
}

export type ToolHandler = (ctx: ToolCtx) => ToolOutcome | Promise<ToolOutcome>;
/** 静态说明，或每次列出工具时现算（跟随本机探测等） */
export type ToolDescription = string | (() => string);

interface Entry {
  description: ToolDescription;
  handle: ToolHandler;
  meta?: CoreToolMeta;
}

function descText(d: ToolDescription): string {
  return typeof d === "function" ? d() : d;
}

export interface DynamicNativeToolSpec {
  /** 内部工具全名，如 mcp:github/create_issue */
  toolName: string;
  /** 暴露给模型的原生函数名（仅 [a-zA-Z0-9_-]，<= 64 字符） */
  fnName?: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

/** 把 mcp:<serverId>/<toolName> 映射为合法的 OpenAI 原生函数名（[a-zA-Z0-9_-]，<=64 字符） */
export function toDynamicMcpFnName(serverId: string, toolName: string): string {
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
  const sPart = clean(serverId) || "srv";
  const tPart = clean(toolName) || "tool";
  const raw = `mcp__${sPart}__${tPart}`;
  if (raw.length <= 64) return raw;
  // 截断时保留短哈希避免长名冲突
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const suffix = (h >>> 0).toString(36).slice(0, 6);
  return `${raw.slice(0, 57)}_${suffix}`;
}

export class ToolRegistry {
  private exact = new Map<string, Entry>();
  private prefixes: { prefix: string; entry: Entry }[] = [];
  private nativeToTool = new Map<string, string>();
  private dynamicNativeToTool = new Map<string, string>();

  /** 精确名称，如 web.search */
  register(name: string, description: ToolDescription, handle: ToolHandler, meta?: CoreToolMeta): this {
    const merged: CoreToolMeta | undefined = meta || CORE_TOOL_META[name]
      ? { ...CORE_TOOL_META[name], ...meta }
      : undefined;
    this.exact.set(name, { description, handle, meta: merged });
    if (merged?.native && merged.schema) {
      this.nativeToTool.set(toNativeFnName(name), name);
    }
    return this;
  }

  /** 反注册精确名称工具（Cordis 式插件卸载 / 热重载可逆回收） */
  unregister(name: string): boolean {
    const existed = this.exact.delete(name);
    const fnName = toNativeFnName(name);
    if (this.nativeToTool.get(fnName) === name) {
      this.nativeToTool.delete(fnName);
    }
    return existed;
  }

  /** 前缀匹配，如 skill: / mcp: / ui. / app.；长前缀优先 */
  registerPrefix(prefix: string, description: ToolDescription, handle: ToolHandler): this {
    this.prefixes.push({ prefix, entry: { description, handle } });
    this.prefixes.sort((a, b) => b.prefix.length - a.prefix.length);
    return this;
  }

  /** 反注册前缀工具 */
  unregisterPrefix(prefix: string): boolean {
    const before = this.prefixes.length;
    this.prefixes = this.prefixes.filter((p) => p.prefix !== prefix);
    return this.prefixes.length < before;
  }

  /** 读取工具元信息（供安全护栏与 Bot 级插件过滤查询 pluginId / sideEffect） */
  metaOf(name: string): CoreToolMeta | undefined {
    return this.exact.get(name)?.meta ?? CORE_TOOL_META[name];
  }

  has(name: string): boolean {
    return !!this.resolve(name);
  }

  /** 是否纯只读工具（支持同轮并行执行） */
  isReadOnly(name: string): boolean {
    const e = this.exact.get(name);
    if (e?.meta?.readOnly !== undefined) return e.meta.readOnly;
    return CORE_TOOL_META[name]?.readOnly === true;
  }

  /** 原生函数名（如 fs_read 或动态升格的 mcp__github__create_issue）反查内部工具名 */
  resolveNativeName(fnName: string): string | null {
    return this.nativeToTool.get(fnName) ?? this.dynamicNativeToTool.get(fnName) ?? null;
  }

  /** 是否已作为一级原生 JSON Schema 函数暴露给模型 */
  isNativeExposed(name: string): boolean {
    const e = this.exact.get(name);
    return !!(e?.meta?.native && e.meta.schema);
  }

  /**
   * 导出给 OpenAI-compat 端点的原生 tools 列表：
   * - 索引 0 始终为通用兜底函数 call_tool（承接技能/未升格 MCP/动态低频工具，兼容旧协议）
   * - 其后追加所有声明了 schema 的高频核心工具（强类型参数约束）
   * - 可选追加本轮按需动态升格的 MCP 原生强类型工具（extraDynamicTools），让模型直接精准调用 MCP 参数
   */
  nativeTools(
    fallbackCallTool: WireToolDescription,
    allowTool?: (name: string) => boolean,
    extraDynamicTools?: DynamicNativeToolSpec[],
  ): WireToolDescription[] {
    const out: WireToolDescription[] = [fallbackCallTool];
    const seen = new Set<string>([fallbackCallTool.name]);
    for (const [name, e] of this.exact) {
      if (!e.meta?.native || !e.meta.schema) continue;
      if (allowTool && !allowTool(name)) continue;
      const fnName = toNativeFnName(name);
      if (seen.has(fnName)) continue;
      seen.add(fnName);
      out.push({
        name: fnName,
        description: descText(e.description).slice(0, 260),
        inputSchema: e.meta.schema,
      });
    }
    if (extraDynamicTools?.length) {
      for (const dyn of extraDynamicTools) {
        if (!dyn.toolName) continue;
        if (allowTool && !allowTool(dyn.toolName)) continue;
        const fnName = dyn.fnName || dyn.toolName.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
        if (!fnName || seen.has(fnName)) continue;
        seen.add(fnName);
        this.dynamicNativeToTool.set(fnName, dyn.toolName);
        const schema =
          dyn.inputSchema && typeof dyn.inputSchema === "object" && Object.keys(dyn.inputSchema).length > 0
            ? dyn.inputSchema
            : { type: "object", properties: {} };
        out.push({
          name: fnName,
          description: (dyn.description || dyn.toolName).slice(0, 260),
          inputSchema: schema,
        });
      }
    }
    return out;
  }

  private resolve(name: string): Entry | undefined {
    return this.exact.get(name) ?? this.prefixes.find((p) => name.startsWith(p.prefix))?.entry;
  }

  async run(ctx: ToolCtx): Promise<ToolOutcome> {
    const entry = this.resolve(ctx.tool);
    if (!entry) {
      const known = [...this.exact.keys()].slice(0, 24).join("/");
      return { output: `未知工具 ${ctx.tool}（可用: ${known}${this.exact.size > 24 ? "/…" : ""}）` };
    }
    return entry.handle(ctx);
  }

  /**
   * 给模型看的工具清单（精确名 + 前缀族各一行说明；描述函数每次现算）。
   * compactForNative=true 时省略已通过原生 JSON Schema 暴露的工具冗长参数，大幅瘦身系统提示。
   */
  prompt(opts?: { compactForNative?: boolean; allowTool?: (name: string) => boolean }): string {
    const lines: string[] = [];
    const nativeNames: string[] = [];
    for (const [name, e] of this.exact) {
      if (opts?.allowTool && !opts.allowTool(name)) continue;
      if (opts?.compactForNative && e.meta?.native && e.meta.schema) {
        nativeNames.push(toNativeFnName(name));
        continue;
      }
      lines.push(`- ${name}: ${descText(e.description)}`);
    }
    const seen = new Set<string>();
    for (const { prefix, entry } of this.prefixes) {
      if (seen.has(prefix)) continue;
      seen.add(prefix);
      if (opts?.allowTool && !opts.allowTool(prefix)) continue;
      lines.push(`- ${prefix}*: ${descText(entry.description)}`);
    }
    if (opts?.compactForNative && nativeNames.length) {
      lines.unshift(`- [已直接注册为原生函数，优先直接调用]: ${nativeNames.join(", ")}`);
    }
    return lines.join("\n");
  }

  names(): string[] {
    return [...this.exact.keys()];
  }
}
