/**
 * 高频核心工具的原生 JSON Schema 与只读/并发元信息。
 * 让支持 native function calling 的模型获得强类型参数约束，不再全部塞进无类型 call_tool 黑盒。
 */

export interface CoreToolMeta {
  /** 是否导出为一级原生 function schema */
  native?: boolean;
  /** 纯只读无副作用：同轮多个只读调用可并发执行 */
  readOnly?: boolean;
  /** 标准 JSON Schema（OpenAI function.parameters） */
  schema?: Record<string, unknown>;
  /** G21：若由插件动态注册，标记所属插件 ID（用于按 Bot 隔离与卸载清理） */
  pluginId?: string;
  /** G21：工具副作用级别（自动联动 Air-Gap 断网拦截与 Dry-Run 影子演练暂存） */
  sideEffect?: "none" | "write" | "network" | "exec";
}

const obj = (
  properties: Record<string, unknown>,
  required?: string[],
): Record<string, unknown> => ({
  type: "object",
  properties,
  ...(required?.length ? { required } : {}),
});

/** 核心工具 Schema 与读写属性表 */
export const CORE_TOOL_META: Record<string, CoreToolMeta> = {
  // ---- 文件系统 ----
  "fs.read": {
    native: true,
    readOnly: true,
    schema: obj({
      path: { type: "string", description: "文件绝对路径或 ~/ 路径" },
      startLine: { type: "integer", description: "起始行号（1-based，可选）" },
      endLine: { type: "integer", description: "结束行号（含，可选）" },
      offset: { type: "integer", description: "字符偏移量（兼容旧翻页，可选）" },
    }, ["path"]),
  },
  "fs.write": {
    native: true,
    readOnly: false,
    schema: obj({
      path: { type: "string", description: "目标文件路径（绝对路径或 ~/）" },
      content: { type: "string", description: "完整文件内容" },
    }, ["path", "content"]),
  },
  "fs.edit": {
    native: true,
    readOnly: false,
    schema: obj({
      path: { type: "string", description: "目标文件路径" },
      old: { type: "string", description: "要替换的原始片段（支持空白/缩进容错唯一匹配，除非 replaceAll=true）" },
      new: { type: "string", description: "替换后的新片段" },
      replaceAll: { type: "boolean", description: "是否替换全部匹配项（默认 false）" },
      edits: {
        type: "array",
        description: "同一文件多处原子批量编辑（全成功才落盘，推荐替代多次单点 fs.edit）",
        items: {
          type: "object",
          properties: {
            old: { type: "string", description: "原始片段" },
            new: { type: "string", description: "替换后片段" },
            replaceAll: { type: "boolean", description: "是否替换全部匹配项" },
          },
          required: ["old", "new"],
        },
      },
      content: { type: "string", description: "整文件覆盖内容（与 old/new 或 edits 二选一）" },
    }, ["path"]),
  },
  "fs.list": {
    native: true,
    readOnly: true,
    schema: obj({
      path: { type: "string", description: "目录路径（默认 .）" },
    }, ["path"]),
  },
  "fs.glob": {
    native: true,
    readOnly: true,
    schema: obj({
      pattern: { type: "string", description: "glob 模式，如 **/*.ts" },
      path: { type: "string", description: "搜索根目录（可选）" },
      limit: { type: "integer", description: "最大返回条数（默认 80，上限 200）" },
    }, ["pattern"]),
  },
  "fs.search": {
    native: true,
    readOnly: true,
    schema: obj({
      query: { type: "string", description: "搜索关键词或正则表达式" },
      path: { type: "string", description: "搜索根目录（可选）" },
      glob: { type: "string", description: "文件过滤 glob（可选）" },
      regex: { type: "boolean", description: "是否按正则匹配（默认 false）" },
      caseSensitive: { type: "boolean", description: "是否区分大小写（默认 false）" },
      limit: { type: "integer", description: "最大命中条数（默认 40，上限 100）" },
    }, ["query"]),
  },
  "fs.mkdir": {
    native: true,
    readOnly: false,
    schema: obj({
      path: { type: "string", description: "要创建的目录路径" },
    }, ["path"]),
  },
  "fs.delete": {
    native: true,
    readOnly: false,
    schema: obj({
      path: { type: "string", description: "要删除的文件或目录路径" },
      recursive: { type: "boolean", description: "删除目录时必须为 true" },
    }, ["path"]),
  },
  "file.send": {
    native: true,
    readOnly: true,
    schema: obj({
      path: { type: "string", description: "要交付给用户的单个文件或目录绝对路径" },
      paths: { type: "array", items: { type: "string" }, description: "多个文件路径数组" },
    }),
  },

  // ---- Shell & Coding CLI ----
  "bash.run": {
    native: true,
    readOnly: false,
    schema: obj({
      command: { type: "string", description: "要执行的 shell 命令" },
      cwd: { type: "string", description: "工作目录（可选）" },
      timeoutMs: { type: "integer", description: "超时毫秒数（默认 30000，最大 120000）" },
    }, ["command"]),
  },
  "cli.agent": {
    native: true,
    readOnly: false,
    schema: obj({
      task: { type: "string", description: "交给 Coding CLI 完成的明确编码任务" },
      cwd: { type: "string", description: "工程根目录绝对路径（可选，默认正在看的工程）" },
      cli: {
        type: "string",
        description: "指定 Coding CLI（可选，支持 cursor/agy/claude/codex/gemini/opencode/qwen/aider/copilot/amp/cline/kiro/goose/auggie/droid 及自定义 CLI）",
      },
      fresh: { type: "boolean", description: "是否新开会话而非续上次会话" },
    }, ["task"]),
  },

  // ---- 联网与浏览器 ----
  "web.search": {
    native: true,
    readOnly: true,
    schema: obj({
      query: { type: "string", description: "搜索查询词" },
      limit: { type: "integer", description: "返回条数（默认 6，最多 10）" },
    }, ["query"]),
  },
  "web.fetch": {
    native: true,
    readOnly: true,
    schema: obj({
      url: { type: "string", description: "http(s) 网页地址" },
    }, ["url"]),
  },
  "browser.open": {
    native: true,
    readOnly: false,
    schema: obj({
      url: { type: "string", description: "要打开的网址（可选）" },
    }),
  },
  "browser.goto": {
    native: true,
    readOnly: false,
    schema: obj({
      url: { type: "string", description: "目标网址" },
    }, ["url"]),
  },
  "browser.snapshot": {
    native: true,
    readOnly: true,
    schema: obj({}),
  },
  "browser.click": {
    native: true,
    readOnly: false,
    schema: obj({
      ref: { type: "string", description: "来自 browser.snapshot 或带 annotate 截屏的元素编号，如 e1" },
      selector: { type: "string", description: "CSS 选择器（无 ref 时用）" },
      x: { type: "number", description: "直接点击的视口 X 坐标（可选，配合 screenshot 用）" },
      y: { type: "number", description: "直接点击的视口 Y 坐标（可选）" },
      doubleClick: { type: "boolean", description: "是否双击" },
      button: { type: "string", enum: ["left", "right", "middle"], description: "鼠标按键（默认 left，右键菜单传 right）" },
    }),
  },
  "browser.drag": {
    native: true,
    readOnly: false,
    schema: obj({
      fromRef: { type: "string", description: "起点元素编号（如 e3）" },
      fromSelector: { type: "string", description: "起点 CSS 选择器" },
      fromX: { type: "number", description: "起点视口 X 坐标" },
      fromY: { type: "number", description: "起点视口 Y 坐标" },
      toRef: { type: "string", description: "终点元素编号（如 e7）" },
      toSelector: { type: "string", description: "终点 CSS 选择器" },
      toX: { type: "number", description: "终点视口 X 坐标" },
      toY: { type: "number", description: "终点视口 Y 坐标" },
      steps: { type: "number", description: "插值平滑步数（默认 12）" },
    }),
  },
  "browser.type": {
    native: true,
    readOnly: false,
    schema: obj({
      text: { type: "string", description: "要输入的文本" },
      ref: { type: "string", description: "来自 browser.snapshot 的元素编号" },
      selector: { type: "string", description: "CSS 选择器" },
      clear: { type: "boolean", description: "输入前是否先清空原内容（默认 true；传 false 为追加输入）" },
      submit: { type: "boolean", description: "输入后是否回车提交" },
    }, ["text"]),
  },
  "browser.hover": {
    native: true,
    readOnly: false,
    schema: obj({
      ref: { type: "string", description: "元素编号（来自 snapshot）" },
      selector: { type: "string", description: "CSS 选择器" },
    }),
  },
  "browser.select": {
    native: true,
    readOnly: false,
    schema: obj({
      ref: { type: "string", description: "下拉框元素编号" },
      selector: { type: "string", description: "CSS 选择器" },
      value: { type: "string", description: "option 的 value 值" },
      label: { type: "string", description: "option 的可见文本" },
    }),
  },
  "browser.scroll": {
    native: true,
    readOnly: false,
    schema: obj({
      direction: { type: "string", enum: ["down", "up", "top", "bottom"], description: "滚动方向（默认 down）" },
      amount: { type: "number", description: "滚动像素（默认 600）" },
      ref: { type: "string", description: "可选：滚动指定容器 ref" },
      selector: { type: "string", description: "可选：滚动指定容器 selector" },
    }),
  },
  "browser.wait": {
    native: true,
    readOnly: true,
    schema: obj({
      ms: { type: "number", description: "固定等待毫秒数（上限 15000）" },
      selector: { type: "string", description: "等待该选择器元素出现" },
      text: { type: "string", description: "等待页面出现该文本" },
      timeoutMs: { type: "number", description: "超时毫秒（默认 8000）" },
    }),
  },
  "browser.eval": {
    native: true,
    readOnly: false,
    schema: obj({
      script: { type: "string", description: "在页面上下文执行的 JS 表达式或函数体，用于提取表格/结构化 JSON" },
    }, ["script"]),
  },
  "browser.keys": {
    native: true,
    readOnly: false,
    schema: obj({
      keys: { type: "string", description: "按键或组合快捷键，如 Enter / Tab / Escape / Cmd+A / Ctrl+C / Shift+Enter" },
    }, ["keys"]),
  },
  "browser.fillLogin": {
    native: true,
    readOnly: false,
    schema: obj({
      loginId: { type: "string", description: "登录保险库 ID 或网站名（先用 vault.login.list 查询）" },
      userRef: { type: "string", description: "可选：用户名框 ref" },
      passRef: { type: "string", description: "可选：密码框 ref" },
    }, ["loginId"]),
  },
  "browser.takeover": {
    native: true,
    readOnly: false,
    schema: obj({
      reason: { type: "string", description: "需要用户人工接管的原因（如验证码 / SSO / 扫码登录）" },
    }),
  },
  "browser.back": { native: true, readOnly: false, schema: obj({}) },
  "browser.forward": { native: true, readOnly: false, schema: obj({}) },
  "browser.reload": { native: true, readOnly: false, schema: obj({}) },
  "browser.tabs": { native: true, readOnly: true, schema: obj({}) },
  "browser.newTab": {
    native: true,
    readOnly: false,
    schema: obj({
      url: { type: "string", description: "可选：新标签页要打开的网址" },
    }),
  },
  "browser.switchTab": {
    native: true,
    readOnly: false,
    schema: obj({
      tabId: { type: "string", description: "目标标签页 ID（来自 browser.tabs，如 t1、t2）" },
    }, ["tabId"]),
  },
  "browser.closeTab": {
    native: true,
    readOnly: false,
    schema: obj({
      tabId: { type: "string", description: "可选：要关闭的标签页 ID，默认关闭当前标签页" },
    }),
  },
  "browser.upload": {
    native: true,
    readOnly: false,
    schema: obj({
      files: { type: "array", items: { type: "string" }, description: "本地文件绝对路径或 ~/ 路径数组" },
      ref: { type: "string", description: "可选：文件上传框 ref" },
      selector: { type: "string", description: "可选：文件上传框 CSS 选择器，默认 input[type=file]" },
    }, ["files"]),
  },
  "browser.downloads": { native: true, readOnly: true, schema: obj({}) },
  "browser.console": {
    native: true,
    readOnly: true,
    schema: obj({
      level: { type: "string", enum: ["all", "error", "warn"], description: "日志过滤级别（默认 all）" },
      limit: { type: "number", description: "最多返回条数（默认 40）" },
      clear: { type: "boolean", description: "读取后是否清空缓存" },
    }),
  },
  "browser.network": {
    native: true,
    readOnly: true,
    schema: obj({
      failedOnly: { type: "boolean", description: "是否只看失败/4xx/5xx 请求" },
      filter: { type: "string", description: "按 URL 或请求方法子串过滤" },
      includeBody: { type: "boolean", description: "是否附带捕获的 JSON/文本响应正文摘要（联调排查接口时传 true）" },
      limit: { type: "number", description: "最多返回条数（默认 40）" },
      clear: { type: "boolean", description: "读取后是否清空缓存" },
    }),
  },
  "browser.clearSession": { native: true, readOnly: false, schema: obj({}) },
  "browser.stop": { native: true, readOnly: false, schema: obj({}) },
  "browser.read": {
    native: true,
    readOnly: true,
    schema: obj({}),
  },
  "browser.screenshot": {
    native: true,
    readOnly: true,
    schema: obj({
      annotate: { type: "boolean", description: "是否在画面上叠加 [e1]/[e2] Set-of-Marks 视觉框与编号，方便看图精准点击" },
    }),
  },
  "browser.pdf": {
    native: true,
    readOnly: false,
    schema: obj({
      filename: { type: "string", description: "可选：导出的 PDF 文件名" },
      landscape: { type: "boolean", description: "是否横向排版打印（默认 false）" },
    }),
  },

  // ---- 记忆、协作与用户交互 ----
  "memory.add": {
    native: true,
    readOnly: false,
    schema: obj({
      content: { type: "string", description: "要长期记住的事实或规范内容" },
      kind: { type: "string", enum: ["rule", "fact"], description: "rule=做事规范，fact=用户稳定事实" },
      scope: { type: "string", enum: ["bot", "all"], description: "all=所有 bot 共享，默认按类型" },
    }, ["content", "kind"]),
  },
  "memory.search": {
    native: true,
    readOnly: true,
    schema: obj({
      query: { type: "string", description: "语义/关键词查询" },
    }, ["query"]),
  },
  "memory.list": { readOnly: true },
  "bot.list": { readOnly: true },
  "bot.ask": {
    native: true,
    readOnly: true,
    schema: obj({
      to: { type: "string", description: "目标 bot 名称" },
      message: { type: "string", description: "有实质内容的问题或子任务" },
      context: { type: "string", description: "可选：交接给对方的关键背景、文件路径或约束条件" },
      expect: { type: "string", description: "可选：期望对方返回的格式或交付物说明" },
    }, ["to", "message"]),
  },
  "bot.broadcast": {
    native: true,
    readOnly: true,
    schema: obj({
      targets: { type: "array", items: { type: "string" }, description: "要并发咨询的 bot 名称列表；省略则并发咨询团队所有可用成员（最多 5 位）" },
      message: { type: "string", description: "同时发给多位专家的问题或评审主题" },
      context: { type: "string", description: "可选：共享背景信息或文件路径" },
      expect: { type: "string", description: "可选：期望每位成员回答的要点格式" },
    }, ["message"]),
  },
  "ui.ask": {
    native: true,
    readOnly: false,
    schema: obj({
      question: { type: "string", description: "要让用户决定的简短问题" },
      options: { type: "array", items: { type: "string" }, description: "2–6 个简短选项按钮文案" },
    }, ["question", "options"]),
  },
  "ui.confirm": {
    native: true,
    readOnly: false,
    schema: obj({
      action: { type: "string", description: "即将执行的关键操作摘要" },
      detail: { type: "string", description: "影响范围或参数细节（可选）" },
    }, ["action"]),
  },
  "ui.secret": {
    native: true,
    readOnly: false,
    schema: obj({
      name: { type: "string", description: "英文大写密钥标识，如 TAVILY_API_KEY" },
      label: { type: "string", description: "展示给用户的中文名称" },
      note: { type: "string", description: "用途说明（可选）" },
    }, ["name", "label"]),
  },
  "sys.observe": { readOnly: true },
  "sys.processes": { readOnly: true },
  "sys.disk": { readOnly: true },
  "sys.activity": { readOnly: true },
  "sys.scan": { readOnly: true },
  "task.list": { readOnly: true },
  "mcp.list": { readOnly: true },
  "webhook.list": { readOnly: true },
  "vault.login.list": { readOnly: true },
  "kb.search": {
    native: true,
    readOnly: true,
    schema: obj({
      query: { type: "string", description: "检索本地知识库的关键词或自然语言问题" },
      limit: { type: "number", description: "返回条数，默认 6，最多 12" },
    }, ["query"]),
  },
  "macos.notes": {
    native: true,
    readOnly: false,
    schema: obj({
      action: { type: "string", enum: ["list", "search", "read", "create"], description: "操作类型（read 可读取匹配备忘录正文）" },
      query: { type: "string", description: "搜索关键词（search 时必填）" },
      title: { type: "string", description: "新建备忘录标题（create 时必填）" },
      body: { type: "string", description: "新建备忘录正文" },
      folder: { type: "string", description: "可选文件夹名称" },
    }, ["action"]),
  },
  "macos.reminders": {
    native: true,
    readOnly: false,
    schema: obj({
      action: { type: "string", enum: ["list", "create", "complete"], description: "操作类型" },
      title: { type: "string", description: "提醒事项标题" },
      list: { type: "string", description: "提醒列表名称（可选）" },
      due: { type: "string", description: "截止时间（可选）" },
    }, ["action"]),
  },
  "macos.calendar": {
    native: true,
    readOnly: false,
    schema: obj({
      action: { type: "string", enum: ["list", "create"], description: "操作类型" },
      days: { type: "number", description: "查询未来天数（list 时可选，默认 7）" },
      title: { type: "string", description: "日程标题（create 时必填）" },
      start: { type: "string", description: "开始时间（create 时必填）" },
      end: { type: "string", description: "结束时间（可选）" },
      calendar: { type: "string", description: "日历名称（可选）" },
    }, ["action"]),
  },
  "macos.shortcuts": {
    native: true,
    readOnly: false,
    schema: obj({
      action: { type: "string", enum: ["list", "run"], description: "操作类型" },
      name: { type: "string", description: "快捷指令名称（run 时必填）" },
      input: { type: "string", description: "传给快捷指令的文本输入（可选）" },
    }, ["action"]),
  },
  "macos.mail": {
    native: true,
    readOnly: false,
    schema: obj({
      action: { type: "string", enum: ["list", "search", "draft"], description: "操作类型" },
      query: { type: "string", description: "搜索关键词（search 时可选）" },
      to: { type: "string", description: "收件人邮箱（draft 时必填）" },
      subject: { type: "string", description: "邮件主题（draft 时可选）" },
      body: { type: "string", description: "邮件正文（draft 时可选）" },
    }, ["action"]),
  },
  "macos.spotlight": {
    native: true,
    readOnly: true,
    schema: obj({
      action: { type: "string", enum: ["search"], description: "聚焦检索" },
      query: { type: "string", description: "检索词" },
      dir: { type: "string", description: "限定搜索目录（可选）" },
      limit: { type: "number", description: "返回条数上限（可选）" },
    }, ["query"]),
  },
  "plan.update": {
    native: true,
    readOnly: true,
    schema: obj({
      title: { type: "string", description: "可选：任务总标题" },
      steps: {
        type: "array",
        description: "当前任务的有序步骤清单（2-12 步）",
        items: {
          type: "object",
          properties: {
            title: { type: "string", description: "步骤简短标题" },
            status: { type: "string", enum: ["pending", "in_progress", "done", "skipped", "failed"] },
          },
          required: ["title", "status"],
        },
      },
    }, ["steps"]),
  },
  "todo.write": {
    native: true,
    readOnly: true,
    schema: obj({
      title: { type: "string", description: "可选：工程任务总标题" },
      steps: {
        type: "array",
        description: "持久跨轮结构化进度账本（支持 1-16 步，每完成一步核销并确保包含最终编译/测试验证步骤）",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "可选步骤 ID" },
            title: { type: "string", description: "步骤标题" },
            status: { type: "string", enum: ["pending", "in_progress", "done", "skipped", "failed"] },
            note: { type: "string", description: "可选进展备注或产物路径" },
            engine: { type: "string", description: "可选执行器标记（如 cli:claude / subagent:explore / verify）" },
          },
          required: ["title", "status"],
        },
      },
    }, ["steps"]),
  },
  "todo.read": {
    native: true,
    readOnly: true,
    schema: obj({}),
  },
  "subagent.spawn": {
    native: true,
    readOnly: false,
    schema: obj({
      mode: {
        type: "string",
        enum: ["explore", "cli_worker", "verify", "oracle"],
        description:
          "分身模式：explore(极速只读扫仓，隔离数万字原始代码不污染主上下文) | cli_worker(驱动本机成熟 Coding CLI 独立施工) | verify(独立运行编译/单测并提炼报错) | oracle(路由顶级深度推理模型做架构/死锁/安全会诊)",
      },
      title: { type: "string", description: "简短子任务标题（用于界面进度卡片展示）" },
      task: { type: "string", description: "明确自包含的子任务指令与期望返回内容" },
      cwd: { type: "string", description: "可选工程根目录绝对路径（默认使用当前绑定工程目录）" },
      cli: { type: "string", description: "cli_worker 模式下可选指定 CLI（省略则由智能路由器自动优选健康旗舰 CLI）" },
      isolateWorktree: { type: "boolean", description: "cli_worker 模式下是否在独立 Git Worktree 分支中隔离施工（默认 false）" },
      autoMerge: { type: "boolean", description: "启用 isolateWorktree 时，完工后是否自动无冲突合并回主仓库并清理临时目录（默认 true）" },
      command: { type: "string", description: "verify 模式下可选指定验收命令（如 bun test / swift build，省略则自动推导）" },
    }, ["mode", "task"]),
  },
  "subagent.parallel": {
    native: true,
    readOnly: false,
    schema: obj({
      tasks: {
        type: "array",
        description: "并发派生的 2~8 个瞬态分身任务（同 Git 仓库的多个 cli_worker 将自动启用独立 Git Worktree 分支并行施工并在完工后自动无冲突合流回主工程）",
        items: {
          type: "object",
          properties: {
            title: { type: "string", description: "子任务短标题" },
            mode: { type: "string", enum: ["explore", "cli_worker", "verify", "oracle"] },
            task: { type: "string", description: "明确自包含的子任务指令" },
            cwd: { type: "string", description: "可选工程目录绝对路径" },
            cli: { type: "string", description: "可选指定 Coding CLI" },
            isolateWorktree: { type: "boolean", description: "是否强制独立 Git Worktree" },
            autoMerge: { type: "boolean", description: "完工后是否自动合流回主工程（默认 true）" },
            command: { type: "string", description: "verify 模式可选自定义验收命令" },
          },
          required: ["mode", "task"],
        },
      },
    }, ["tasks"]),
  },
  "worktree.list": {
    native: true,
    readOnly: true,
    schema: obj({
      cwd: { type: "string", description: "Git 主仓库路径（默认当前绑定工程目录）" },
    }),
  },
  "worktree.merge": {
    native: true,
    readOnly: false,
    schema: obj({
      repoPath: { type: "string", description: "Git 主仓库绝对路径（可选，默认当前绑定工程目录）" },
      worktreePath: { type: "string", description: "隔离 Worktree 目录绝对路径" },
      branch: { type: "string", description: "要合并回主分支的 harness/* 分支名" },
      cleanup: { type: "boolean", description: "合并成功后是否自动删除临时 Worktree 目录与分支（默认 true）" },
      dryRun: { type: "boolean", description: "是否仅预检冲突而不实际合并（默认 false）" },
    }, ["worktreePath", "branch"]),
  },
  "worktree.discard": {
    native: true,
    readOnly: false,
    schema: obj({
      repoPath: { type: "string", description: "Git 主仓库绝对路径（可选，默认当前绑定工程目录）" },
      worktreePath: { type: "string", description: "要移除清理的隔离 Worktree 目录绝对路径" },
      branch: { type: "string", description: "可选：一并删除的 harness/* 临时分支名" },
    }, ["worktreePath"]),
  },
  "router.status": {
    native: true,
    readOnly: true,
    schema: obj({
      query: { type: "string", description: "可选：传入任务描述以获取智能路由策略判定与部门分诊建议" },
    }),
  },

  // ---- v4 通用任务契约、分级验证与群决议编译工具 ----
  "mission.init": {
    native: true,
    readOnly: false,
    schema: obj({
      title: { type: "string", description: "任务总标题" },
      domain: {
        type: "string",
        enum: ["general", "research", "content", "commerce", "audit", "ops", "coding"],
        description: "任务业务域（全行业通用）",
      },
      goalAncestry: { type: "array", items: { type: "string" }, description: "目标血统链（公司目标→项目目标→当前里程碑）" },
      workspaceDir: { type: "string", description: "可选：产物落地目录绝对路径（自动镜像 .harness/mission.json）" },
      deliverables: {
        type: "array",
        description: "可验收交付物契约清单（默认 passes=false，仅实测证据或独立验收可翻绿）",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            title: { type: "string" },
            artifactPath: { type: "string" },
            verifySpec: { type: "string" },
            ownerBot: { type: "string" },
            priority: { type: "string", enum: ["p0", "p1", "p2"] },
          },
          required: ["title"],
        },
      },
      scopeBoundaries: { type: "array", items: { type: "string" }, description: "明确不做什么/红线边界" },
    }, ["title", "deliverables"]),
  },
  "mission.status": {
    native: true,
    readOnly: true,
    schema: obj({}),
  },
  "mission.verify": {
    native: true,
    readOnly: true,
    schema: obj({
      deliverableId: { type: "string", description: "可选：只验证单个交付物 ID（省略则验证当前契约）" },
      cwd: { type: "string", description: "可选：工作目录绝对路径" },
      level: { type: "string", enum: ["L0", "L1", "L2"], description: "分级验证档位（L0 存在/构建，L1 测试/来源，L2 视觉/模拟器截图）" },
    }),
  },
  "mission.evaluate": {
    native: true,
    readOnly: false,
    schema: obj({
      evaluations: {
        type: "array",
        description: "批量验收结论列表",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            passes: { type: "boolean" },
            evidence: { type: "string" },
            lastError: { type: "string" },
          },
          required: ["id", "passes"],
        },
      },
      deliverableId: { type: "string", description: "单个交付物 ID（与 evaluations 二选一）" },
      passes: { type: "boolean", description: "单个交付物是否通过" },
      evidence: { type: "string", description: "可核验的客观实测证据" },
      workspaceDir: { type: "string", description: "可选：产物落地目录" },
    }),
  },
  "group.compile_to_mission": {
    native: true,
    readOnly: false,
    schema: obj({
      group: { type: "string", description: "群聊名称或 ID" },
      title: { type: "string", description: "可选：契约标题（默认使用群名）" },
      domain: { type: "string", enum: ["general", "research", "content", "commerce", "audit", "ops", "coding"] },
      workspaceDir: { type: "string", description: "可选：产物落地目录" },
    }, ["group"]),
  },
  "human.decision": {
    native: true,
    readOnly: false,
    schema: obj({
      title: { type: "string", description: "简短明确的待拍板标题（如：是否保留「续命杯」宣传口径）" },
      context: { type: "string", description: "关键上下文与风险背景（供人类快速决策）" },
      deliverableId: { type: "string", description: "可选：关联的 MissionContract 交付物 ID（挂起该分支，其余无依赖分支继续推进）" },
      blocking: { type: "boolean", description: "是否阻断当前分支继续执行（默认 true）" },
      options: {
        type: "array",
        description: "供人类一键点选的结构化选项（2~5 项）",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "选项短码（如 A / B / C）" },
            label: { type: "string", description: "选项文案" },
            impact: { type: "string", description: "选择该项后的影响说明（可选）" },
          },
          required: ["id", "label"],
        },
      },
    }, ["title", "options"]),
  },

  // ---- G21 AI Creator Mode 插件内省与自编程工具 ----
  "plugin.list": {
    native: true,
    readOnly: true,
    schema: obj({}),
  },
  "plugin.search_market": {
    native: true,
    readOnly: true,
    schema: obj({
      query: { type: "string", description: "搜索关键词（功能、场景或插件名）" },
    }),
  },
  "plugin.scaffold": {
    native: true,
    readOnly: false,
    schema: obj({
      id: { type: "string", description: "插件英文短横线 ID（如 docker-monitor）" },
      name: { type: "string", description: "插件中文显示名称" },
      description: { type: "string", description: "插件用途说明" },
      permissions: {
        type: "array",
        items: { type: "string" },
        description: "所需权限数组，如 [\"tools\", \"ui\", \"storage\", \"net\"]",
      },
      code: { type: "string", description: "index.ts 完整源码（export default function apply(ctx) {...}）" },
      panelHtml: { type: "string", description: "可选：右侧 LiveStage 交互面板 ui/index.html 完整 HTML 源码" },
      panelTitle: { type: "string", description: "可选：面板标题" },
    }, ["id", "name", "description", "code"]),
  },
  "plugin.reload": {
    native: true,
    readOnly: false,
    schema: obj({
      id: { type: "string", description: "要热重载并自检的插件 ID" },
    }, ["id"]),
  },
  "plugin.test_tool": {
    native: true,
    readOnly: false,
    schema: obj({
      pluginId: { type: "string", description: "插件 ID" },
      tool: { type: "string", description: "插件注册的工具名" },
      args: { type: "object", description: "测试入参对象" },
    }, ["pluginId", "tool"]),
  },
  "mcp.read_resource": {
    native: true,
    readOnly: true,
    schema: obj({
      serverId: { type: "string", description: "MCP Server ID（省略则列出全部可用资源）" },
      uri: { type: "string", description: "资源 URI（如 schema://users）" },
    }),
  },
  "mcp.get_prompt": {
    native: true,
    readOnly: true,
    schema: obj({
      serverId: { type: "string", description: "MCP Server ID（省略则列出全部可用模板）" },
      name: { type: "string", description: "Prompt 模板名" },
      arguments: { type: "object", description: "模板参数对象（可选）" },
    }),
  },
};

/** 内部工具名 ↔ OpenAI 原生函数名（仅允许 [a-zA-Z0-9_-]） */
export function toNativeFnName(tool: string): string {
  return tool.replace(/\./g, "_");
}

/** 给 UI 执行轨迹胶囊用的一句话人话摘要 */
export function summarizeToolCall(tool: string, args?: Record<string, unknown>): string {
  const a = args ?? {};
  const base = (p: unknown) => {
    const s = String(p ?? "").trim();
    if (!s) return "";
    const parts = s.split("/").filter(Boolean);
    return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : s;
  };
  const clip = (v: unknown, n = 44) => {
    const s = String(v ?? "").replace(/\s+/g, " ").trim();
    return s.length > n ? `${s.slice(0, n)}…` : s;
  };
  switch (tool) {
    case "fs.read": return `读取 ${base(a.path) || "文件"}${a.startLine ? ` (L${a.startLine}${a.endLine ? `–${a.endLine}` : ""})` : ""}`;
    case "fs.write": return `写入 ${base(a.path) || "文件"}`;
    case "fs.edit": return `修改 ${base(a.path) || "文件"}`;
    case "fs.list": return `查看目录 ${base(a.path || ".")}`;
    case "fs.glob": return `查找文件 ${clip(a.pattern, 32)}`;
    case "fs.search": return `搜索代码「${clip(a.query ?? a.q ?? a.pattern, 28)}」`;
    case "kb.search": return `检索知识库「${clip(a.query ?? a.q, 28)}」`;
    case "plan.update":
    case "todo.write": {
      const steps = Array.isArray(a.steps) ? a.steps : [];
      const done = steps.filter((s: any) => s?.status === "done").length;
      return `更新任务账本${a.title ? `「${clip(a.title, 18)}」` : ""}（${done}/${steps.length}）`;
    }
    case "todo.read":
      return "读取当前会话结构化进度账本";
    case "subagent.spawn": {
      const m = String(a.mode || "explore");
      const tag = m === "cli_worker" ? "CLI 施工分身" : m === "verify" ? "独立验收分身" : m === "oracle" ? "Oracle 会诊分身" : "Explore 探路分身";
      return `派生${tag}：${clip(a.title ?? a.task, 30)}`;
    }
    case "subagent.parallel": {
      const ts = Array.isArray(a.tasks) ? a.tasks : [];
      return `并行派生 ${ts.length} 个瞬态分身（Map-Reduce）`;
    }
    case "router.status":
      return a.query ? `智能路由分诊「${clip(a.query, 24)}」` : "查看三级认知路由与 CLI 健康矩阵";
    case "mission.init": {
      const ds = Array.isArray(a.deliverables) ? a.deliverables.length : 0;
      return `冻结任务交付契约「${clip(a.title, 20)}」（${ds} 项）`;
    }
    case "mission.status":
      return "查看任务契约与实时 ROI 状态";
    case "mission.verify":
      return `运行 ${a.level || "L0/L1"} 分级验证${a.deliverableId ? `（${a.deliverableId}）` : ""}`;
    case "mission.evaluate":
      return `验收交付物 ${clip(a.deliverableId, 12)} → ${a.passes ? "PASS" : "FAIL"}`;
    case "group.compile_to_mission":
      return `编译群聊「${clip(a.group, 18)}」决议为交付契约`;
    case "human.decision":
      return `发起异步拍板「${clip(a.title, 22)}」`;
    case "worktree.list":
      return `查看 Git Worktree 隔离分支列表`;
    case "worktree.merge":
      return `${a.dryRun ? "预检合并" : "合并"}隔离分支 ${clip(a.branch, 28)}`;
    case "worktree.discard":
      return `清理隔离工作树 ${base(a.worktreePath)}`;
    case "bot.broadcast": {
      const ts = Array.isArray(a.targets) ? a.targets.map(String).filter(Boolean) : [];
      return ts.length ? `并发咨询 ${ts.slice(0, 3).join("、")}${ts.length > 3 ? ` 等 ${ts.length} 位` : ""}` : "并发咨询团队专家";
    }
    case "fs.mkdir": return `创建目录 ${base(a.path)}`;
    case "fs.delete": return `删除 ${base(a.path)}`;
    case "bash.run": return `执行命令 \`${clip(a.command, 42)}\``;
    case "web.search": return `联网搜索「${clip(a.query ?? a.q, 32)}」`;
    case "web.fetch": return `读取网页 ${clip(String(a.url ?? "").replace(/^https?:\/\//, ""), 40)}`;
    case "browser.open": return a.url ? `打开浏览器 ${clip(String(a.url).replace(/^https?:\/\//, ""), 36)}` : "打开内置浏览器";
    case "browser.goto": return `访问 ${clip(String(a.url ?? "").replace(/^https?:\/\//, ""), 40)}`;
    case "browser.snapshot": return "扫描页面可交互元素";
    case "browser.click": return a.x != null && a.y != null ? `点击页面坐标 (${a.x}, ${a.y})` : `${a.button === "right" ? "右键" : "点击"}元素 ${clip(a.ref ?? a.selector, 24)}`;
    case "browser.drag": return `拖拽元素 ${clip(a.fromRef ?? a.fromSelector ?? `(${a.fromX},${a.fromY})`, 16)} → ${clip(a.toRef ?? a.toSelector ?? `(${a.toX},${a.toY})`, 16)}`;
    case "browser.type": return `输入内容到 ${clip(a.ref ?? a.selector, 24)}`;
    case "browser.hover": return `悬停元素 ${clip(a.ref ?? a.selector, 24)}`;
    case "browser.select": return `选择下拉项 ${clip(a.label ?? a.value, 24)}`;
    case "browser.scroll": return `滚动页面（${a.direction || "down"}）`;
    case "browser.wait": return `等待页面 ${clip(a.text ?? a.selector ?? (a.ms ? `${a.ms}ms` : "加载完成"), 24)}`;
    case "browser.eval": return "执行页面脚本提取数据";
    case "browser.keys": return `发送快捷键 ${clip(a.keys, 24)}`;
    case "browser.fillLogin": return `保险库自动填表 ${clip(a.loginId ?? a.website, 24)}`;
    case "browser.takeover": return "请用户接管浏览器";
    case "browser.back": return "浏览器后退";
    case "browser.forward": return "浏览器前进";
    case "browser.reload": return "刷新当前网页";
    case "browser.tabs": return "查看浏览器标签页";
    case "browser.newTab": return a.url ? `新标签打开 ${clip(String(a.url).replace(/^https?:\/\//, ""), 32)}` : "新建浏览器标签页";
    case "browser.switchTab": return `切换到标签页 ${clip(a.tabId, 16)}`;
    case "browser.closeTab": return `关闭标签页 ${clip(a.tabId ?? "当前", 16)}`;
    case "browser.upload": return "向网页上传本地文件";
    case "browser.downloads": return "查看浏览器下载文件";
    case "browser.console": return "查看网页控制台报错日志";
    case "browser.network": return a.failedOnly ? "排查网页失败网络请求" : "查看网页网络请求日志";
    case "browser.clearSession": return "清除浏览器登录态";
    case "browser.stop": return "关闭内置浏览器";
    case "browser.read": return "读取当前网页正文";
    case "browser.screenshot": return a.annotate ? "截取带 SoM 编号标记的网页画面" : "截取当前网页画面";
    case "browser.pdf": return "导出当前网页为 PDF";
    case "cli.agent": return `派工 ${a.cli || "Coding CLI"}：${clip(a.task, 32)}`;
    case "bot.ask": return `询问 ${clip(a.to, 20)}`;
    case "memory.add": return `记住：${clip(a.content, 30)}`;
    case "memory.search": return `检索记忆「${clip(a.query, 28)}」`;
    case "file.send": return `交付文件 ${base(a.path ?? (Array.isArray(a.paths) ? a.paths[0] : ""))}`;
    case "plugin.list": return "查看已装插件与运行态";
    case "plugin.search_market": return `检索插件市场「${clip(a.query, 24) || "精选"}」`;
    case "plugin.scaffold": return `创建并热挂载插件「${clip(a.name ?? a.id, 24)}」`;
    case "plugin.reload": return `热重载插件 ${clip(a.id, 24)}`;
    case "plugin.test_tool": return `试跑插件工具 ${clip(a.tool, 24)}`;
    case "mcp.read_resource": return a.uri ? `读取 MCP 资源 ${clip(a.uri, 32)}` : "查看可用 MCP 资源列表";
    case "mcp.get_prompt": return a.name ? `加载 MCP 模板 ${clip(a.name, 28)}` : "查看可用 MCP 模板列表";
    default:
      if (tool.startsWith("mcp:")) return `调用 MCP ${tool.slice(4)}`;
      if (tool.startsWith("skill:")) return `运行技能「${tool.slice(6)}」`;
      return tool;
  }
}
