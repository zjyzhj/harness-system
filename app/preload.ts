import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";

const api = {
  skins: {
    list: () => ipcRenderer.invoke("skins:list"),
    download: (input: { id: string; name: string; url: string; rows?: number; cols?: number }) => ipcRenderer.invoke("skins:download", input),
    setMeta: (id: string, meta: { cellW: number; cellH: number; rows?: number }) => ipcRenderer.invoke("skins:setMeta", id, meta),
    recommended: () => ipcRenderer.invoke("skins:recommended"),
    catalog: (query: string) => ipcRenderer.invoke("skins:catalog", query),
    installPetdex: (slug: string, name?: string) => ipcRenderer.invoke("skins:installPetdex", slug, name),
  },
  bots: {
    list: () => ipcRenderer.invoke("bots:list"),
    previews: () => ipcRenderer.invoke("bots:previews"),
    draft: (text: string) => ipcRenderer.invoke("bots:draft", text) as Promise<{ name: string; role: string; persona: string; systemPrompt?: string; model?: string }>,
    create: (text: string, opts?: { name?: string; role?: string; persona?: string; systemPrompt?: string; avatar?: { shape: string; color: string }; permissionMode?: "ask" | "auto" | "always" }) => ipcRenderer.invoke("bots:create", text, opts),
    remove: (id: string) => ipcRenderer.invoke("bots:delete", id),
    update: (id: string, patch: {
      name?: string; role?: string; persona?: string; systemPrompt?: string | null; providerId?: string; model?: string | null; isMaster?: boolean; order?: number;
      pinned?: boolean; hidden?: boolean; section?: string | null; disabledSkills?: string[] | null; disabledPlugins?: string[] | null; disabledMcpServers?: string[] | null;
      avatar?: { shape: string; color: string }; reasoning?: string; agentCwd?: string | null; dropAgentCwd?: string | null;
      agentCli?: string | null; agentResume?: "auto" | "always" | "once" | null;
      computer?: "off" | "host" | "desktop-local" | "desktop-cloud" | null;
      readOnlyBoundary?: boolean | null;
      roleKind?: "coordinator" | "producer" | "evaluator" | "specialist" | null;
      activationTags?: string[] | null;
      chiefOfStaff?: boolean; managedSections?: string[] | null; syncThreadModels?: boolean;
      applySmartPermissions?: boolean; permissionMode?: "ask" | "auto" | "always";
    }) => ipcRenderer.invoke("bots:update", id, patch),
    setPet: (id: string, enabled: boolean) => ipcRenderer.invoke("bots:setPet", id, enabled),
    setSkin: (id: string, skinId: string) => ipcRenderer.invoke("bots:setSkin", id, skinId),
    duplicate: (id: string) => ipcRenderer.invoke("bots:duplicate", id),
    share: (id: string) => ipcRenderer.invoke("bots:share", id),
    parseTemplate: (input: string) => ipcRenderer.invoke("bots:parseTemplate", input),
    diffNeeds: (needs: unknown) => ipcRenderer.invoke("bots:diffNeeds", needs),
    pickTemplate: () => ipcRenderer.invoke("bots:pickTemplate"),
    importTemplate: (tpl: unknown) => ipcRenderer.invoke("bots:importTemplate", tpl),
  },
  persona: {
    generate: (id: string, desc: string, style?: string) => ipcRenderer.invoke("persona:generate", id, desc, style),
  },
  pet: {
    direct: (botId: string, text: string) => ipcRenderer.invoke("pet:direct", botId, text) as Promise<{ handled: boolean; message?: string; chat?: boolean; intent?: string; via?: string }>,
    prefs: (botId?: string) => ipcRenderer.invoke("pet:prefs", botId) as Promise<{
      companionChat: boolean; proactiveFollowup: boolean; idleWork: boolean; autoAppearance: boolean;
      agentMaySpawn: boolean; selfEvolve: boolean; autoEvolve: boolean; petVisit: boolean;
      idleMinutes: number; maxChatPerDay: number; maxWorkPerDay: number; maxAppearPerWeek: number;
    }>,
    setPrefs: (patch: Record<string, unknown>, botId?: string) => ipcRenderer.invoke("pet:setPrefs", patch, botId) as Promise<{
      companionChat: boolean; proactiveFollowup: boolean; idleWork: boolean; autoAppearance: boolean;
      agentMaySpawn: boolean; selfEvolve: boolean; autoEvolve: boolean; petVisit: boolean;
      idleMinutes: number; maxChatPerDay: number; maxWorkPerDay: number; maxAppearPerWeek: number;
    }>,
    clearBotPrefs: (botId: string) => ipcRenderer.invoke("pet:clearBotPrefs", botId),
    activity: (botId?: string, limit?: number) => ipcRenderer.invoke("pet:activity", botId, limit) as Promise<Array<{
      at: number; botId: string; kind: string; via: string; note: string; blocked?: boolean;
    }>>,
    mind: (botId: string) => ipcRenderer.invoke("pet:mind", botId),
    trial: (kind?: string) => ipcRenderer.invoke("pet:trial", kind) as Promise<{ ok: boolean; kind?: string; message: string }>,
    evolveHistory: (botId?: string) => ipcRenderer.invoke("pet:evolveHistory", botId) as Promise<Array<{
      id: string; botId: string; kind: string; title: string; detail: string; status: string; createdAt: number;
    }>>,
  },
  chat: {
    send: (botId: string, text: string, sessionId?: string) => ipcRenderer.invoke("chat:send", botId, text, sessionId),
    sendStream: (botId: string, content: unknown, sessionId?: string, opts?: { think?: boolean; projectId?: string | null }) => ipcRenderer.invoke("chat:sendStream", botId, content, sessionId, opts),
    sendWhenIdle: (botId: string, content: unknown, sessionId?: string, opts?: { think?: boolean; projectId?: string | null }) =>
      ipcRenderer.invoke("chat:sendWhenIdle", botId, content, sessionId, opts),
    sendRich: (botId: string, content: unknown[], sessionId?: string) => ipcRenderer.invoke("chat:sendStream", botId, content, sessionId),
    cancel: (sessionId: string, opts?: { cascade?: boolean }) => ipcRenderer.invoke("chat:cancel", sessionId, opts),
    listDelegations: (sessionId?: string) => ipcRenderer.invoke("chat:listDelegations", sessionId) as Promise<Array<{
      runId: string;
      parentSessionId: string;
      childSessionId?: string;
      fromBotId: string;
      toBotId: string;
      toBotName: string;
      preview: string;
      startedAt: number;
      lastActivityAt: number;
      currentTool?: string;
      currentToolSummary?: string;
      lastActivityPreview?: string;
      stepCount: number;
    }>>,
    cancelDelegation: (runId: string) => ipcRenderer.invoke("chat:cancelDelegation", runId) as Promise<{ ok: boolean }>,
    steer: (
      sessionId: string,
      text: string,
      opts?: { target?: "auto" | "master" | "children" | string },
    ) => ipcRenderer.invoke("chat:steer", sessionId, text, opts) as Promise<{
      ok: boolean;
      queued: number;
      mode?: "status_snapshot" | "steered_children" | "steered_master" | "steered_both";
      deliveredTo?: string[];
      message?: string;
      error?: string;
    }>,
  },
  bus: {
    send: (fromId: string, toId: string, text: string) => ipcRenderer.invoke("bus:send", fromId, toId, text),
  },
  groups: {
    list: (botId?: string) => ipcRenderer.invoke("groups:list", botId),
    create: (name: string, members: string[], opts?: { settings?: { goal?: string; relay?: boolean; maxTurns?: number; moderator?: string }; starterId?: string }) =>
      ipcRenderer.invoke("groups:create", name, members, opts),
    join: (groupId: string, botId: string) => ipcRenderer.invoke("groups:join", groupId, botId),
    leave: (groupId: string, botId: string) => ipcRenderer.invoke("groups:leave", groupId, botId),
    remove: (groupId: string) => ipcRenderer.invoke("groups:remove", groupId),
    broadcast: (groupId: string, fromId: string, text: string) => ipcRenderer.invoke("groups:broadcast", groupId, fromId, text),
    chat: (groupId: string, content: unknown, sessionId?: string) => ipcRenderer.invoke("groups:chat", groupId, content, sessionId),
    gaze: (groupId: string, sessionId: string | null) => ipcRenderer.invoke("groups:gaze", groupId, sessionId),
    peek: (sessionId: string) => ipcRenderer.invoke("groups:peek", sessionId),
    board: (sessionId: string) => ipcRenderer.invoke("groups:board", sessionId),
    boardUpdate: (sessionId: string, patch: { add?: string; remove?: string; clear?: boolean }) =>
      ipcRenderer.invoke("groups:boardUpdate", sessionId, patch) as Promise<string[]>,
    interject: (groupId: string, sessionId: string, content: unknown) => ipcRenderer.invoke("groups:interject", groupId, sessionId, content),
    update: (groupId: string, patch: unknown) => ipcRenderer.invoke("groups:update", groupId, patch),
    taskDone: (sessionId: string, msgId: number, index: number, done: boolean) => ipcRenderer.invoke("groups:taskDone", sessionId, msgId, index, done),
    dispatch: (groupId: string, sessionId: string, msgId: number, indexes: number[]) => ipcRenderer.invoke("groups:dispatch", groupId, sessionId, msgId, indexes),
  },
  consent: {
    list: (botId?: string) => ipcRenderer.invoke("consent:list", botId),
    grant: (botId: string, cap: string, opts?: any) => ipcRenderer.invoke("consent:grant", botId, cap, opts),
    revoke: (botId: string, cap?: string) => ipcRenderer.invoke("consent:revoke", botId, cap),
    caps: () => ipcRenderer.invoke("consent:caps"),
    respond: (id: string, decision: string, meta?: { viaVoice?: boolean }) => ipcRenderer.invoke("consent:respond", id, decision, meta),
    parseSpoken: (text: string) => ipcRenderer.invoke("consent:parseSpoken", text) as Promise<"allow-once" | "deny" | null>,
    rules: () => ipcRenderer.invoke("consent:rules"),
    setRule: (botId: string, command: string, decision: string) => ipcRenderer.invoke("consent:setRule", botId, command, decision),
    removeRule: (botId: string, command: string) => ipcRenderer.invoke("consent:removeRule", botId, command),
    actionRules: () => ipcRenderer.invoke("consent:actionRules"),
    addActionRule: (text: string, decision: "ask_first" | "allow") => ipcRenderer.invoke("consent:addActionRule", text, decision),
    updateActionRule: (id: string, patch: { text?: string; decision?: "ask_first" | "allow" }) => ipcRenderer.invoke("consent:updateActionRule", id, patch),
    removeActionRule: (id: string) => ipcRenderer.invoke("consent:removeActionRule", id),
    setTrusted: (botId: string, on: boolean) => ipcRenderer.invoke("consent:setTrusted", botId, on),
    setMode: (botId: string, mode: "ask" | "auto" | "always") => ipcRenderer.invoke("consent:setMode", botId, mode),
    mode: (botId: string) => ipcRenderer.invoke("consent:mode", botId) as Promise<"ask" | "auto" | "always">,
    cliPaths: (botId?: string) => ipcRenderer.invoke("consent:cliPaths", botId),
    revokeCliPath: (botId: string, cwd?: string) => ipcRenderer.invoke("consent:revokeCliPath", botId, cwd),
    termPaths: (botId?: string) => ipcRenderer.invoke("consent:termPaths", botId),
    revokeTermPath: (botId: string, cwd?: string) => ipcRenderer.invoke("consent:revokeTermPath", botId, cwd),
    overview: (botId: string) => ipcRenderer.invoke("consent:overview", botId),
    diagnoseProfile: (
      botId: string,
      draft?: {
        name?: string;
        role?: string;
        persona?: string;
        systemPrompt?: string;
        isMaster?: boolean;
        agentCwd?: string;
        disabledPlugins?: string[];
        disabledMcpServers?: string[];
        disabledSkills?: string[];
        permMode?: "ask" | "auto" | "always";
      },
    ) =>
      ipcRenderer.invoke("consent:diagnoseProfile", botId, draft) as Promise<{
        aligned: boolean;
        severity: "ok" | "under" | "over" | "mixed";
        issues: string[];
        recommendation: {
          profileId: string;
          label: string;
          summary: string;
          permissionMode: "ask" | "auto" | "always";
          grants: string[];
          allowCommands: string[];
          trustedDirs: string[];
          recommendedComputer?: "host" | "off";
          disabledPlugins: string[];
          disabledMcpServers: string[];
          disabledSkills: string[];
          untrustedLocked?: boolean;
        };
      }>,
    applyProfile: (
      botId: string,
      draft?: {
        name?: string;
        role?: string;
        persona?: string;
        systemPrompt?: string;
        isMaster?: boolean;
        agentCwd?: string;
      },
    ) =>
      ipcRenderer.invoke("consent:applyProfile", botId, draft) as Promise<{
        recommendation: {
          profileId: string;
          label: string;
          summary: string;
          permissionMode: "ask" | "auto" | "always";
          grants: string[];
          allowCommands: string[];
          trustedDirs: string[];
          disabledPlugins: string[];
          disabledMcpServers: string[];
          disabledSkills: string[];
        };
      }>,
  },
  coding: {
    presence: (botId: string) => ipcRenderer.invoke("coding:presence", botId),
    list: (botId: string) => ipcRenderer.invoke("coding:list", botId),
    focus: (botId: string, cwd: string) => ipcRenderer.invoke("coding:focus", botId, cwd),
    open: (botId: string, cwd: string) => ipcRenderer.invoke("coding:open", botId, cwd),
    replay: (botId: string, cwd?: string) => ipcRenderer.invoke("coding:replay", botId, cwd),
    resize: (botId: string, cols: number, rows: number, cwd?: string) => ipcRenderer.invoke("coding:resize", botId, cols, rows, cwd),
    stop: (botId: string, cwd?: string) => ipcRenderer.invoke("coding:stop", botId, cwd),
    write: (botId: string, data: string, cwd?: string) => ipcRenderer.invoke("coding:write", botId, data, cwd),
    pickDir: () => ipcRenderer.invoke("coding:pickDir"),
  },
  browser: {
    state: (botId: string) => ipcRenderer.invoke("browser:state", botId),
    list: () => ipcRenderer.invoke("browser:list"),
    open: (botId: string, url?: string) => ipcRenderer.invoke("browser:open", botId, url),
    goto: (botId: string, url: string) => ipcRenderer.invoke("browser:goto", botId, url),
    stop: (botId: string) => ipcRenderer.invoke("browser:stop", botId),
    focus: (botId: string) => ipcRenderer.invoke("browser:focus", botId),
    show: (botId: string, on: boolean) => ipcRenderer.invoke("browser:show", botId, on),
    bounds: (botId: string, bounds: { x: number; y: number; width: number; height: number }) =>
      ipcRenderer.invoke("browser:bounds", botId, bounds),
    back: (botId: string) => ipcRenderer.invoke("browser:back", botId),
    forward: (botId: string) => ipcRenderer.invoke("browser:forward", botId),
    reload: (botId: string) => ipcRenderer.invoke("browser:reload", botId),
    tabs: (botId: string) => ipcRenderer.invoke("browser:tabs", botId),
    newTab: (botId: string, url?: string) => ipcRenderer.invoke("browser:newTab", botId, url),
    switchTab: (botId: string, tabId: string) => ipcRenderer.invoke("browser:switchTab", botId, tabId),
    closeTab: (botId: string, tabId?: string) => ipcRenderer.invoke("browser:closeTab", botId, tabId),
    consoleLogs: (botId: string, opts?: any) => ipcRenderer.invoke("browser:console", botId, opts),
    networkLogs: (botId: string, opts?: any) => ipcRenderer.invoke("browser:network", botId, opts),
    downloads: (botId: string) => ipcRenderer.invoke("browser:downloads", botId),
    screenshot: (botId: string, opts?: { annotate?: boolean }) => ipcRenderer.invoke("browser:screenshot", botId, opts),
    pdf: (botId: string, opts?: { filename?: string; landscape?: boolean }) => ipcRenderer.invoke("browser:pdf", botId, opts),
    clearSession: (botId: string) => ipcRenderer.invoke("browser:clearSession", botId),
    cdpStatus: () => ipcRenderer.invoke("browser:cdpStatus"),
    cdpConnect: (opts?: { port?: number; launch?: boolean; browser?: "chrome" | "edge" | "brave" | "arc"; url?: string }) =>
      ipcRenderer.invoke("browser:cdpConnect", opts),
    cdpDisconnect: () => ipcRenderer.invoke("browser:cdpDisconnect"),
    openExternal: (url: string) => ipcRenderer.invoke("browser:openExternal", url),
  },
  audit: {
    list: (opts?: any) => ipcRenderer.invoke("audit:list", opts),
    export: (filePath: string) => ipcRenderer.invoke("audit:export", filePath),
  },
  system: {
    notify: (title: string, body: string) => ipcRenderer.invoke("system:notify", title, body),
    copy: (text: string) => ipcRenderer.invoke("system:copy", text),
    openPath: (path: string) => ipcRenderer.invoke("system:openPath", path),
    reveal: (path: string) => ipcRenderer.invoke("system:reveal", path),
    preview: (path: string) => ipcRenderer.invoke("files:preview", path),
    library: (botId: string | null, groupId?: string) => ipcRenderer.invoke("library:list", botId, groupId),
    workspace: (botId: string) => ipcRenderer.invoke("workspace:info", botId),
    readFile: (path: string) => ipcRenderer.invoke("system:readFile", path),
    writeFile: (path: string, content: string) => ipcRenderer.invoke("system:writeFile", path, content),
    tcc: () => ipcRenderer.invoke("system:tcc"),
    openPrefs: (pane: string) => ipcRenderer.invoke("system:openPrefs", pane),
    revealElectronApp: () => ipcRenderer.invoke("system:revealElectronApp"),
    notifyState: () => ipcRenderer.invoke("system:notifyState"),
    notifyRecheck: () => ipcRenderer.invoke("system:notifyRecheck"),
    notifyMute: () => ipcRenderer.invoke("system:notifyMute"),
    pickFile: (opts: {
      save?: boolean;
      defaultPath?: string;
      title?: string;
      filters?: Array<{ name: string; extensions: string[] }>;
      allFiles?: boolean;
    }) => ipcRenderer.invoke("system:pickFile", opts),
    appInfo: () => ipcRenderer.invoke("system:appInfo") as Promise<{ version: string; channel: string; schema: number; home?: string; update: { available: boolean; message: string } }>,
    checkUpdate: () => ipcRenderer.invoke("system:checkUpdate") as Promise<{ available: boolean; currentVersion?: string; latestVersion?: string; releaseUrl?: string; notes?: string; message: string }>,
  },
  providers: {
    list: () => ipcRenderer.invoke("providers:list"),
    add: (input: any) => ipcRenderer.invoke("providers:add", input),
    test: (id: string) => ipcRenderer.invoke("providers:test", id),
    testConfig: (input: any) => ipcRenderer.invoke("providers:testConfig", input),
    update: (id: string, patch: any) => ipcRenderer.invoke("providers:update", id, patch),
    remove: (id: string) => ipcRenderer.invoke("providers:delete", id),
    setDefault: (id: string) => ipcRenderer.invoke("providers:setDefault", id),
    capabilities: (force?: boolean) => ipcRenderer.invoke("providers:capabilities", !!force),
  },
  codingCli: {
    list: (force?: boolean) =>
      ipcRenderer.invoke("codingCli:list", !!force) as Promise<{
        items: Array<{
          id: string;
          bin: string;
          resolvedPath?: string;
          label: string;
          vendor?: string;
          tagline?: string;
          category?: "flagship" | "opensource" | "enterprise" | "custom";
          installCmd?: string;
          loginCmd?: string;
          docsUrl?: string;
          envHints?: string[];
          supportsResume?: boolean;
          supportsStream?: boolean;
          isCustom?: boolean;
          argsTemplate?: string;
          binOverride?: string;
          extraArgs?: string;
          disabled?: boolean;
          isDefault?: boolean;
          installed: boolean;
          version?: string;
          account?: string;
          chat: boolean;
          agent: boolean;
          ready: boolean;
        }>;
        defaultAgentCli: string | null;
        linkedCliIds: string[];
      }>,
    test: (id: string) =>
      ipcRenderer.invoke("codingCli:test", id) as Promise<{
        ok: boolean;
        id: string;
        bin: string;
        resolvedPath?: string;
        version?: string;
        account?: string;
        latencyMs: number;
        detail: string;
      }>,
    saveConfig: (
      id: string,
      patch: { binOverride?: string; extraArgs?: string; disabled?: boolean; order?: number; setDefault?: boolean },
    ) => ipcRenderer.invoke("codingCli:saveConfig", id, patch) as Promise<{ ok: boolean }>,
    setDefault: (id: string | null) =>
      ipcRenderer.invoke("codingCli:setDefault", id) as Promise<{ ok: boolean; defaultAgentCli: string | null }>,
    addCustom: (spec: {
      id: string;
      label: string;
      bin: string;
      vendor?: string;
      tagline?: string;
      argsTemplate: string;
      chat?: boolean;
      installCmd?: string;
      docsUrl?: string;
    }) => ipcRenderer.invoke("codingCli:addCustom", spec) as Promise<{ ok: boolean; id: string }>,
    removeCustom: (id: string) => ipcRenderer.invoke("codingCli:removeCustom", id) as Promise<{ ok: boolean }>,
    linkProvider: (
      id: string,
      opts?: { model?: string; baseUrl?: string; apiKey?: string; setDefault?: boolean },
    ) => ipcRenderer.invoke("codingCli:linkProvider", id, opts) as Promise<{ ok: boolean; provider?: any; existed?: boolean }>,
    pickBin: () => ipcRenderer.invoke("codingCli:pickBin") as Promise<string | null>,
    runInTerminal: (command: string) =>
      ipcRenderer.invoke("codingCli:runInTerminal", command) as Promise<{ ok: boolean; copied?: boolean; error?: string }>,
  },
  window: {
    openSession: (sessionId?: string) => ipcRenderer.invoke("window:openSession", sessionId),
  },
  migration: {
    export: (filePath: string, mask?: boolean) => ipcRenderer.invoke("migration:export", filePath, mask),
    import: (filePath: string) => ipcRenderer.invoke("migration:import", filePath),
  },
  pets: {
    list: () => ipcRenderer.invoke("pets:list"),
    save: (p: { botId: string; x: number; y: number; visible: boolean }) => ipcRenderer.invoke("pets:save", p),
    addXp: (botId: string, n: number) => ipcRenderer.invoke("pets:addXp", botId, n),
    getLastSession: (botId: string) => ipcRenderer.invoke("pets:getLastSession", botId),
    showStatus: (botId: string, state: string) => ipcRenderer.invoke("pets:showStatus", botId, state),
    hide: (botId?: string) => ipcRenderer.invoke("pets:hide", botId),
    show: (botId?: string) => ipcRenderer.invoke("pets:show", botId),
    visit: (fromId: string, toId: string) => ipcRenderer.invoke("pets:visit", fromId, toId),
    visitHistory: (botId?: string) => ipcRenderer.invoke("pets:visitHistory", botId),
    peers: (botId: string) => ipcRenderer.invoke("pets:peers", botId) as Promise<Array<{ id: string; name: string }>>,
    setScale: (botId: string, scale: number) => ipcRenderer.invoke("pets:setScale", botId, scale),
    act: (botId: string, action: string, holdSec?: number) => ipcRenderer.invoke("pets:act", botId, action, holdSec),
    fx: (botId: string, phrase?: string) => ipcRenderer.invoke("pets:fx", botId, phrase),
    activeApp: () => ipcRenderer.invoke("pets:activeApp") as Promise<{
      appName: string | null;
      category: string;
      badge: string;
      greeting: string;
      contextChip: { id: string; label: string; icon: string; action?: string; prompt?: string };
    }>,
    captureScreen: (botId?: string) => ipcRenderer.invoke("pets:captureScreen", botId) as Promise<{
      ok: boolean;
      dataUrl?: string;
      displayName?: string;
      appName?: string | null;
      profile?: { appName: string | null; category: string; badge: string; greeting: string };
      error?: string;
    }>,
    readClipboard: () => ipcRenderer.invoke("pets:readClipboard") as Promise<{
      ok: boolean;
      kind: string;
      label: string;
      text: string;
      preview: string;
      suggestedPrompt: string;
      charCount: number;
      imageDataUrl?: string;
      imageSize?: { width: number; height: number };
      error?: string;
    }>,
    snooze: (botId?: string, minutes?: number) => ipcRenderer.invoke("pets:snooze", botId, minutes) as Promise<{ ok: boolean; minutes: number; resumeAt: number }>,
    move: (botId: string, to: string, distancePx?: number) =>
      ipcRenderer.invoke("pets:move", botId, to, distancePx) as Promise<{ ok: boolean; message?: string; durationMs?: number; error?: string }>,
    roam: (botId: string, mode: "on" | "off" | "follow-cursor", durationSec?: number) =>
      ipcRenderer.invoke("pets:roam", botId, mode, durationSec) as Promise<{ ok: boolean; message?: string; roaming?: boolean; error?: string }>,
    roamStatus: (botId: string) =>
      ipcRenderer.invoke("pets:roamStatus", botId) as Promise<{ roaming: boolean; following: boolean; fullscreenDodge: boolean }>,
    fullscreenDodge: (enabled?: boolean) =>
      ipcRenderer.invoke("pets:fullscreenDodge", enabled) as Promise<{ enabled: boolean }>,
    captureRegion: (botId?: string) => ipcRenderer.invoke("pets:captureRegion", botId) as Promise<{
      ok: boolean;
      cancelled?: boolean;
      dataUrl?: string;
      width?: number;
      height?: number;
      appName?: string | null;
      profile?: { appName: string | null; category: string; badge: string; greeting: string };
      error?: string;
    }>,
    setIgnoreMouse: (ignore: boolean) => ipcRenderer.send("pet:setIgnoreMouse", ignore),
    reportHeight: (height: number) => ipcRenderer.send("pet:height", height),
    drag: (phase: "start" | "end") => ipcRenderer.send("pet:drag", phase),
  },
  sessions: {
    list: (botId?: string) => ipcRenderer.invoke("sessions:list", botId),
    page: (opts?: any) => ipcRenderer.invoke("sessions:page", opts),
    archive: (sessionId: string, archived: boolean) => ipcRenderer.invoke("sessions:archive", sessionId, archived),
    remove: (sessionId: string) => ipcRenderer.invoke("sessions:delete", sessionId),
    get: (sessionId: string) => ipcRenderer.invoke("sessions:get", sessionId),
    rename: (sessionId: string, title: string) => ipcRenderer.invoke("sessions:rename", sessionId, title),
    export: (sessionId: string) => ipcRenderer.invoke("sessions:export", sessionId),
    usage: (sessionId: string) => ipcRenderer.invoke("sessions:usage", sessionId) as Promise<{
      input: number; output: number; cached: number; cacheKnown: boolean; calls: number; tip: string;
    }>,
    contextStats: (sessionId: string) => ipcRenderer.invoke("sessions:contextStats", sessionId) as Promise<{
      sessionId: string; liveTokens: number; summaryTokens: number; budgetTokens: number; windowTokens: number;
      ratio: number; totalMessages: number; liveMessages: number; compactedMessages: number; hasSummary: boolean; canCompact: boolean;
    }>,
    compact: (sessionId: string) => ipcRenderer.invoke("sessions:compact", sessionId) as Promise<{
      ok: boolean; reason?: string; compactedMessages?: number; beforeTokens?: number; afterTokens?: number; savedTokens?: number; summaryPreview?: string;
    }>,
    models: (sessionId: string) => ipcRenderer.invoke("sessions:models", sessionId) as Promise<{
      resolved: { providerId: string; model?: string; label: string; usingBot: boolean; fallback: boolean } | null;
      botModel: { providerId: string; model?: string };
      permissionMode: "ask" | "auto" | "always" | null;
      botPermissionMode: "ask" | "auto" | "always";
      options: Array<{ id: string; name: string; model?: string; usable: boolean; reason: string }>;
    }>,
  },
  threads: {
    list: (botId: string) => ipcRenderer.invoke("threads:list", botId) as Promise<{
      threads: Array<{ id: string; title: string; updatedAt: number; folderId?: string | null; runState: string; live: boolean }>;
      folders: Array<{ id: string; name: string }>;
      liveCount: number;
    }>,
    create: (botId: string, opts?: { title?: string; folderId?: string | null }) => ipcRenderer.invoke("threads:create", botId, opts),
    branch: (sessionId: string, rootMsgId: number, newText: string) =>
      ipcRenderer.invoke("threads:branch", sessionId, rootMsgId, newText) as Promise<{ id: string; botId: string; text: string }>,
    forkFrom: (sessionId: string, msgId: number) =>
      ipcRenderer.invoke("threads:forkFrom", sessionId, msgId) as Promise<{ id: string; botId: string; title: string; count: number }>,
    patch: (sessionId: string, patch: Record<string, unknown>) => ipcRenderer.invoke("threads:patch", sessionId, patch),
    createFolder: (botId: string, name: string) => ipcRenderer.invoke("threads:folders:create", botId, name),
    renameFolder: (id: string, name: string) => ipcRenderer.invoke("threads:folders:rename", id, name),
    deleteFolder: (id: string) => ipcRenderer.invoke("threads:folders:delete", id),
  },
  inbox: {
    list: () => ipcRenderer.invoke("inbox:list") as Promise<{ needs: any[]; info: any[]; done: any[] }>,
    markDone: (id: string) => ipcRenderer.invoke("inbox:markDone", id),
  },
  composio: {
    status: () => ipcRenderer.invoke("composio:status"),
    setAllowedHosts: (hosts: string[]) => ipcRenderer.invoke("composio:setAllowedHosts", hosts),
    ensureSession: () => ipcRenderer.invoke("composio:ensureSession"),
    connectToolkit: (toolkit: string) => ipcRenderer.invoke("composio:connectToolkit", toolkit),
    confirmAccount: (input: { toolkit: string; label?: string }) => ipcRenderer.invoke("composio:confirmAccount", input),
    syncAccounts: () => ipcRenderer.invoke("composio:syncAccounts"),
    removeAccount: (id: string) => ipcRenderer.invoke("composio:removeAccount", id),
    checkMcpUrl: (url: string) => ipcRenderer.invoke("composio:checkMcpUrl", url),
    openUrl: (url: string) => ipcRenderer.invoke("composio:openUrl", url),
  },
  pair: {
    list: () => ipcRenderer.invoke("pair:list"),
    create: (label?: string) => ipcRenderer.invoke("pair:create", label),
    revoke: (id: string) => ipcRenderer.invoke("pair:revoke", id),
    pruneRevoked: () => ipcRenderer.invoke("pair:pruneRevoked"),
    ensureServer: () => ipcRenderer.invoke("pair:ensureServer"),
    status: () => ipcRenderer.invoke("pair:status"),
  },
  sections: {
    list: () => ipcRenderer.invoke("sections:list") as Promise<Array<{ name: string; mission?: string; boundaryNote?: string; color?: string; defaultCwd?: string; updatedAt: number }>>,
    upsert: (input: { name: string; mission?: string; boundaryNote?: string; color?: string; defaultCwd?: string }) =>
      ipcRenderer.invoke("sections:upsert", input),
    rename: (from: string, to: string) => ipcRenderer.invoke("sections:rename", from, to),
    remove: (name: string) => ipcRenderer.invoke("sections:delete", name),
    batchConfigure: (
      sectionName: string,
      patch: {
        agentCwd?: string | null;
        permissionMode?: "ask" | "auto" | "always";
        mission?: string;
        boundaryNote?: string;
        color?: string;
      },
    ) => ipcRenderer.invoke("sections:batchConfigure", sectionName, patch) as Promise<{ ok: boolean; count: number }>,
  },
  orgArchitect: {
    environment: () => ipcRenderer.invoke("orgArchitect:environment") as Promise<any>,
    exportCurrent: () => ipcRenderer.invoke("orgArchitect:exportCurrent") as Promise<any>,
    generate: (
      scenario: string,
      opts?: {
        preferredCwd?: string;
        preferredTier?: "lite" | "balanced" | "enterprise";
        strictIsolation?: boolean;
        providerId?: string;
        allTiers?: boolean;
      },
    ) => ipcRenderer.invoke("orgArchitect:generate", scenario, opts) as Promise<any>,
    diagnose: () => ipcRenderer.invoke("orgArchitect:diagnose") as Promise<{
      score: number;
      analyzedBots: number;
      suggestions: Array<{
        id: string;
        severity: "high" | "medium" | "low";
        kind: string;
        title: string;
        evidence: string;
        recommendation: string;
        targetBotId?: string;
        patch?: Record<string, unknown>;
      }>;
      generatedAt: number;
    }>,
    refine: (input: {
      scenario: string;
      instruction: string;
      currentVariant: any;
      strictIsolation?: boolean;
      providerId?: string;
    }) => ipcRenderer.invoke("orgArchitect:refine", input) as Promise<any>,
    cancel: () => ipcRenderer.invoke("orgArchitect:cancel") as Promise<{ ok: boolean }>,
    resolveModelHint: (input: { providerId?: string; modelHint?: string; agentCli?: string }) =>
      ipcRenderer.invoke("orgArchitect:resolveModelHint", input) as Promise<{
        providerId?: string;
        model?: string;
        agentCli?: string;
      }>,
    syncDepartments: (
      items: Array<{
        name: string;
        mission?: string;
        boundaryNote?: string;
        color?: string;
        defaultCwd?: string;
      }>,
    ) => ipcRenderer.invoke("orgArchitect:syncDepartments", items) as Promise<{ ok: boolean; count: number }>,
    listSnapshots: () =>
      ipcRenderer.invoke("orgArchitect:listSnapshots") as Promise<
        Array<{
          id: string;
          label: string;
          createdAt: number;
          botCount: number;
          departmentCount: number;
          groupCount: number;
        }>
      >,
    createSnapshot: (label?: string) =>
      ipcRenderer.invoke("orgArchitect:createSnapshot", label) as Promise<{
        ok: boolean;
        id: string;
        label: string;
        createdAt: number;
        botCount: number;
      }>,
    restoreSnapshot: (snapshotId: string) =>
      ipcRenderer.invoke("orgArchitect:restoreSnapshot", snapshotId) as Promise<{
        ok: boolean;
        restoredBots: number;
        restoredDepartments: number;
        restoredGroups: number;
        label: string;
      }>,
  },
  chief: {
    faults: (chiefId: string) => ipcRenderer.invoke("chief:faults", chiefId),
    proposeConfig: (chiefId: string, targetBotId: string, proposal: string) =>
      ipcRenderer.invoke("chief:proposeConfig", chiefId, targetBotId, proposal),
    retryThread: (chiefId: string, sessionId: string) =>
      ipcRenderer.invoke("chief:retryThread", chiefId, sessionId),
  },
  places: {
    list: () => ipcRenderer.invoke("places:list") as Promise<{
      places: Array<{ id: string; name: string; color: string; kind: string; pending: number; active?: boolean }>;
      show: boolean;
      activeId: string;
    }>,
    add: (input: { name: string; kind: "profile" | "remote"; path?: string; url?: string; token?: string; color?: string }) =>
      ipcRenderer.invoke("places:add", input),
    update: (id: string, patch: { name?: string; color?: string; url?: string; token?: string; path?: string }) =>
      ipcRenderer.invoke("places:update", id, patch),
    remove: (id: string) => ipcRenderer.invoke("places:remove", id),
    probe: (id: string) => ipcRenderer.invoke("places:probe", id) as Promise<{ ok: boolean; status?: number; latencyMs: number; detail?: string; error?: string }>,
    pickDir: () => ipcRenderer.invoke("places:pickDir") as Promise<string | null>,
    switch: (id: string) => ipcRenderer.invoke("places:switch", id) as Promise<{
      ok: boolean; kind: string; message?: string; needsRelaunch?: boolean; path?: string | null; openUrl?: string | null;
    }>,
    relaunch: (id: string) => ipcRenderer.invoke("places:relaunch", id),
    openUrl: (url: string) => ipcRenderer.invoke("places:openUrl", url),
  },
  resources: {
    list: () => ipcRenderer.invoke("resources:list"),
  },
  messages: {
    list: (sessionId: string) => ipcRenderer.invoke("messages:list", sessionId),
    page: (sessionId: string, opts?: any) => ipcRenderer.invoke("messages:page", sessionId, opts),
    search: (opts?: any) => ipcRenderer.invoke("messages:search", opts),
    remove: (sessionId: string, ids: number[]) => ipcRenderer.invoke("messages:delete", sessionId, ids),
    answer: (sessionId: string, id: number, choiceId: string, answer: string) => ipcRenderer.invoke("messages:answer", sessionId, id, choiceId, answer),
    formAnswer: (sessionId: string, id: number, formId: string, answer: Record<string, string>) =>
      ipcRenderer.invoke("messages:formAnswer", sessionId, id, formId, answer),
    react: (sessionId: string, id: number, emoji: string) =>
      ipcRenderer.invoke("messages:react", sessionId, id, emoji) as Promise<{
        ok: boolean;
        reaction?: string;
        sendText?: string;
        queued?: boolean;
        cancelled?: boolean;
        error?: string;
      }>,
  },
  secrets: {
    save: (sessionId: string, id: number, name: string, value: string, label?: string) => ipcRenderer.invoke("secrets:save", sessionId, id, name, value, label),
    set: (input: { name: string; value: string; label?: string; note?: string }) => ipcRenderer.invoke("secrets:set", input),
    list: () => ipcRenderer.invoke("secrets:list"),
    remove: (name: string) => ipcRenderer.invoke("secrets:remove", name),
    scope: (name: string, botId: string | null) => ipcRenderer.invoke("secrets:scope", name, botId),
  },
  env: {
    list: () => ipcRenderer.invoke("env:list"),
    set: (input: { key: string; value: string; label?: string; note?: string; botId?: string }) => ipcRenderer.invoke("env:set", input),
    remove: (key: string, botId?: string) => ipcRenderer.invoke("env:remove", key, botId),
  },
  vault: {
    list: (query?: string) => ipcRenderer.invoke("vault:list", query),
    catalog: () => ipcRenderer.invoke("vault:catalog"),
  },
  contacts: {
    list: () => ipcRenderer.invoke("contacts:list"),
    upsert: (input: { id?: string; name: string; email?: string; phone?: string; address?: string; hint?: string; note?: string }) => ipcRenderer.invoke("contacts:upsert", input),
    remove: (id: string) => ipcRenderer.invoke("contacts:remove", id),
  },
  logins: {
    list: () => ipcRenderer.invoke("logins:list"),
    upsert: (input: { id?: string; website: string; username: string; password?: string; hint?: string; note?: string }) => ipcRenderer.invoke("logins:upsert", input),
    remove: (id: string) => ipcRenderer.invoke("logins:remove", id),
  },
  connectors: {
    listWebhooks: () => ipcRenderer.invoke("connectors:listWebhooks"),
    upsertWebhook: (input: { id?: string; name: string; url: string; note?: string; headers?: Record<string, string> }) =>
      ipcRenderer.invoke("connectors:upsertWebhook", input),
    removeWebhook: (id: string) => ipcRenderer.invoke("connectors:removeWebhook", id),
  },
  voice: {
    status: () => ipcRenderer.invoke("voice:status") as Promise<{
      localWhisperCached: boolean;
      macosSayAvailable: boolean;
      sttMode: "local" | "api";
      ttsMode: "local" | "api";
      activeSttEngine: string;
      activeTtsEngine: string;
    }>,
    config: (cfg?: { mode?: "local" | "api"; baseUrl?: string; apiKey?: string; model?: string }) => ipcRenderer.invoke("voice:config", cfg),
    ttsConfig: (cfg?: { mode?: "local" | "api"; baseUrl?: string; apiKey?: string; model?: string; voice?: string; localVoice?: string; localRate?: number }) =>
      ipcRenderer.invoke("voice:ttsConfig", cfg),
    synthesize: (text: string) => ipcRenderer.invoke("voice:synthesize", text) as Promise<{ ok: boolean; dataUrl?: string; engine?: string; fallback?: boolean; error?: string }>,
    micAccess: () => ipcRenderer.invoke("voice:micAccess") as Promise<boolean>,
    transcribe: (audio: ArrayBuffer, mime: string) => ipcRenderer.invoke("voice:transcribe", audio, mime) as Promise<string>,
    pickAudio: () => ipcRenderer.invoke("voice:pickAudio") as Promise<string | null>,
    transcribeFile: (filePath: string) => ipcRenderer.invoke("voice:transcribeFile", filePath) as Promise<{ ok: boolean; text: string; fileName: string; engine: string }>,
  },
  realm: {
    consentText: () => ipcRenderer.invoke("realm:consentText") as Promise<string>,
    list: (includeArchived?: boolean) => ipcRenderer.invoke("realm:list", includeArchived),
    get: (id: string) => ipcRenderer.invoke("realm:get", id),
    create: (input: {
      name: string; relation?: string; bio?: string; styleNotes?: string; corpus?: string;
      providerId: string; consentRole: "self" | "with-consent" | "kin"; consentAffirmed: boolean;
    }) => ipcRenderer.invoke("realm:create", input),
    update: (id: string, patch: Record<string, unknown>) => ipcRenderer.invoke("realm:update", id, patch),
    archive: (id: string) => ipcRenderer.invoke("realm:archive", id),
    remove: (id: string) => ipcRenderer.invoke("realm:remove", id),
    ttsConfig: (cfg?: {
      baseUrl: string; apiKey: string; model: string;
      cloneMode?: "none" | "upload" | "inline"; uploadPath?: string; defaultVoice?: string;
    }) => ipcRenderer.invoke("realm:ttsConfig", cfg),
    setPresetVoice: (presenceId: string, voiceName: string) => ipcRenderer.invoke("realm:setPresetVoice", presenceId, voiceName),
    cloneVoice: (presenceId: string, refText: string) => ipcRenderer.invoke("realm:cloneVoice", presenceId, refText),
    cloneVoiceBuf: (presenceId: string, audio: ArrayBuffer, mime: string, refText: string) =>
      ipcRenderer.invoke("realm:cloneVoiceBuf", presenceId, audio, mime, refText),
    previewVoice: (presenceId: string, text?: string) => ipcRenderer.invoke("realm:previewVoice", presenceId, text) as Promise<string>,
    chat: (presenceId: string, text: string, sessionId?: string) => ipcRenderer.invoke("realm:chat", presenceId, text, sessionId),
    messages: (sessionId: string) => ipcRenderer.invoke("realm:messages", sessionId),
    sessions: (presenceId: string) => ipcRenderer.invoke("realm:sessions", presenceId),
    // 灵境 2.0 空间指挥舱扩展
    cameraAccess: () => ipcRenderer.invoke("realm:cameraAccess") as Promise<{ granted: boolean; status: string }>,
    mediaStatus: () => ipcRenderer.invoke("realm:mediaStatus") as Promise<{
      camera: string;
      microphone: string;
      screen: string;
      airGapMode: boolean;
      live2dAvailable: boolean;
    }>,
    screenSources: () => ipcRenderer.invoke("realm:screenSources") as Promise<Array<{ id: string; name: string; kind: "screen" | "window"; thumbnail: string }>>,
    captureScreenFrame: (sourceId?: string) => ipcRenderer.invoke("realm:captureScreenFrame", sourceId) as Promise<{ id: string; name: string; dataUrl: string } | null>,
    spatialSettings: (patch?: Record<string, unknown>) => ipcRenderer.invoke("realm:spatialSettings", patch),
    hudDispatch: (cmd: Record<string, unknown>) => ipcRenderer.invoke("realm:hudDispatch", cmd),
    streamChat: (req: {
      turnId?: string;
      mode: "spatial" | "presence";
      botId?: string;
      presenceId?: string;
      sessionId?: string;
      text: string;
      images?: string[];
      speak?: boolean;
      visionPolicy?: "on-demand" | "adaptive" | "always" | "off";
      explicitScan?: boolean;
      motionDelta?: number;
    }) => ipcRenderer.invoke("realm:streamChat", req) as Promise<{ ok: boolean; turnId: string; sessionId: string; botId?: string; text: string; visionReason?: string }>,
    abortTurn: (turnId?: string) => ipcRenderer.invoke("realm:abortTurn", turnId) as Promise<{ ok: boolean; aborted: number }>,
    realtimeConfig: (cfg?: Record<string, unknown>) => ipcRenderer.invoke("realm:realtimeConfig", cfg),
    realtimeConnect: (opts?: { sessionId?: string; systemPrompt?: string; presenceId?: string; protocol?: "stream-pipeline" | "gemini-live" | "openai-realtime" }) => ipcRenderer.invoke("realm:realtimeConnect", opts) as Promise<{ ok: boolean; sessionId?: string; protocol: string }>,
    realtimeSendAudio: (pcmBase64: string, sampleRate?: number) => ipcRenderer.invoke("realm:realtimeSendAudio", pcmBase64, sampleRate),
    realtimeSendFrame: (jpegBase64: string) => ipcRenderer.invoke("realm:realtimeSendFrame", jpegBase64),
    realtimeSendText: (text: string) => ipcRenderer.invoke("realm:realtimeSendText", text),
    realtimeInterrupt: () => ipcRenderer.invoke("realm:realtimeInterrupt"),
    realtimeDisconnect: () => ipcRenderer.invoke("realm:realtimeDisconnect"),
    saveVisualMemory: (input: {
      botId: string;
      title: string;
      summary: string;
      decisions?: string[];
      createIssue?: boolean;
      frameDataUrl?: string;
    }) => ipcRenderer.invoke("realm:saveVisualMemory", input) as Promise<{ ok: boolean; memorySaved: boolean; issueId?: string }>,
    visionModelsStatus: () =>
      ipcRenderer.invoke("realm:visionModelsStatus") as Promise<{
        wasmBaseUrl: string;
        airGapMode: boolean;
        models: Array<{ id: "selfie" | "face" | "hand"; label: string; fileName: string; approxMb: number; cached: boolean; sizeBytes: number; modelUrl: string }>;
      }>,
    ensureVisionModels: (ids?: Array<"selfie" | "face" | "hand">) =>
      ipcRenderer.invoke("realm:ensureVisionModels", ids) as Promise<{
        ok: boolean;
        wasmBaseUrl: string;
        models: Array<{ id: "selfie" | "face" | "hand"; label: string; fileName: string; approxMb: number; cached: boolean; sizeBytes: number; modelUrl: string }>;
        downloaded: string[];
      }>,
    importLive2dModel: () =>
      ipcRenderer.invoke("realm:importLive2dModel") as Promise<{ ok: boolean; id: string; name: string; model: string } | null>,
  },
  memory: {
    list: (botId: string) => ipcRenderer.invoke("memory:list", botId),
    add: (botId: string, entry: any) => ipcRenderer.invoke("memory:add", botId, entry),
    update: (nsOrBotId: string, id: string, content: string, kind?: string) => ipcRenderer.invoke("memory:update", nsOrBotId, id, content, kind),
    remove: (botId: string, id: string) => ipcRenderer.invoke("memory:delete", botId, id),
    autoDream: (nsOrBotId: string, opts?: { removeIds?: string[]; rewriteMemo?: boolean }) =>
      ipcRenderer.invoke("memory:autoDream", nsOrBotId, opts) as Promise<{
        merged: number;
        conflicts: Array<{ aId: string; aContent: string; bId: string; bContent: string; reason: string }>;
        remaining: number;
        memoUpdated: boolean;
      }>,
    import: (botId: string, payload: string | Array<{ kind?: string; content: string }>, opts?: { namespace?: string }) =>
      ipcRenderer.invoke("memory:import", botId, payload, opts),
    search: (botId: string, q: string) => ipcRenderer.invoke("memory:search", botId, q),
    stats: (botId: string) => ipcRenderer.invoke("memory:stats", botId),
    retrieve: (botId: string, q: string) => ipcRenderer.invoke("memory:retrieve", botId, q),
    namespaces: () => ipcRenderer.invoke("memory:namespaces"),
    memo: (ns: string) => ipcRenderer.invoke("memory:memo", ns),
    setMemo: (ns: string, text: string) => ipcRenderer.invoke("memory:setMemo", ns, text),
    rewriteMemo: (ns: string) => ipcRenderer.invoke("memory:rewriteMemo", ns),
    merge: (ns: string) => ipcRenderer.invoke("memory:merge", ns),
    evict: (ns: string, budget: number) => ipcRenderer.invoke("memory:evict", ns, budget),
  },
  skills: {
    list: () => ipcRenderer.invoke("skills:list"),
    create: (text: string) => ipcRenderer.invoke("skills:create", text),
    createRaw: (key: string, markdown: string) => ipcRenderer.invoke("skills:createRaw", key, markdown),
    setEnabled: (key: string, enabled: boolean) => ipcRenderer.invoke("skills:setEnabled", key, enabled),
    remove: (key: string) => ipcRenderer.invoke("skills:delete", key),
    forBot: (botId: string) => ipcRenderer.invoke("skills:forBot", botId),
    save: (input: any) => ipcRenderer.invoke("skills:save", input),
    importFile: (rawMarkdown?: string, suggestedKey?: string) => ipcRenderer.invoke("skills:importFile", rawMarkdown, suggestedKey),
    templates: () => ipcRenderer.invoke("skills:templates"),
    installTemplate: (key: string, botId?: string) => ipcRenderer.invoke("skills:installTemplate", key, botId),
  },
  status: {
    list: () => ipcRenderer.invoke("status:list"),
  },
  tools: {
    run: (tool: string, args: any) => ipcRenderer.invoke("tools:run", tool, args),
  },
  mcp: {
    list: () => ipcRenderer.invoke("mcp:list"),
    call: (serverId: string, tool: string, args: any) => ipcRenderer.invoke("mcp:call", serverId, tool, args),
    servers: () => ipcRenderer.invoke("mcp:servers"),
    serversAll: () => ipcRenderer.invoke("mcp:serversAll"),
    saveServers: (servers: unknown[]) => ipcRenderer.invoke("mcp:saveServers", servers),
    reloadServer: (server: unknown) => ipcRenderer.invoke("mcp:reloadServer", server),
    ping: (serverId: string) =>
      ipcRenderer.invoke("mcp:ping", serverId) as Promise<{
        ok: boolean;
        latencyMs: number;
        tools: number;
        resources: number;
        prompts: number;
        stderrTail?: string;
        error?: string;
      }>,
    resources: (serverId?: string) => ipcRenderer.invoke("mcp:resources", serverId) as Promise<any[]>,
    readResource: (serverId: string, uri: string) => ipcRenderer.invoke("mcp:readResource", serverId, uri) as Promise<string>,
    prompts: (serverId?: string) => ipcRenderer.invoke("mcp:prompts", serverId) as Promise<any[]>,
    getPrompt: (serverId: string, name: string, args?: Record<string, string>) =>
      ipcRenderer.invoke("mcp:getPrompt", serverId, name, args) as Promise<string>,
    diagnostics: (serverId?: string) =>
      ipcRenderer.invoke("mcp:diagnostics", serverId) as Promise<{
        stderrByServer: Record<string, string>;
        recentCalls: Array<{ id: string; serverId: string; tool: string; ok: boolean; durationMs: number; at: number; error?: string }>;
      }>,
  },
  systemObserve: {
    status: () => ipcRenderer.invoke("systemObserve:status"),
  },
  systemWatch: {
    get: (botId: string) => ipcRenderer.invoke("systemWatch:get", botId),
    set: (botId: string, patch: unknown) => ipcRenderer.invoke("systemWatch:set", botId, patch),
    status: (botId: string) => ipcRenderer.invoke("systemWatch:status", botId),
    installedApps: () => ipcRenderer.invoke("systemWatch:installedApps"),
  },
  computerUse: {
    status: () => ipcRenderer.invoke("computerUse:status"),
    setEnabled: (on: boolean) => ipcRenderer.invoke("computerUse:setEnabled", on),
    doctor: () => ipcRenderer.invoke("computerUse:doctor"),
    onProgress: (cb: (msg: string) => void) => {
      const listener = (_: IpcRendererEvent, msg: string) => cb(msg);
      ipcRenderer.on("computerUse:progress", listener);
      return () => ipcRenderer.removeListener("computerUse:progress", listener);
    },
  },
  inspector: {
    list: (sessionId: string) => ipcRenderer.invoke("inspector:list", sessionId),
    page: (sessionId: string, limit?: number) =>
      ipcRenderer.invoke("inspector:page", sessionId, limit) as Promise<{
        events: Array<{
          id: string; botId: string; kind: string; title: string; detail?: string; status?: string; tool?: string; callId?: string; durationMs?: number; createdAt?: number; at?: number;
        }>;
        total: number;
        truncated: boolean;
      }>,
    clear: (sessionId: string) => ipcRenderer.invoke("inspector:clear", sessionId),
  },
  host: {
    status: (botId?: string) => ipcRenderer.invoke("host:status", botId),
    frame: (botId?: string) => ipcRenderer.invoke("host:frame", botId) as Promise<{ ok: boolean; dataUrl?: string; label?: string; error?: string }>,
    takeover: (botId?: string) => ipcRenderer.invoke("host:takeover", botId),
    release: (opts?: { botId?: string; user?: boolean }) => ipcRenderer.invoke("host:release", opts),
    forceRelease: () => ipcRenderer.invoke("host:forceRelease") as Promise<{ ok: boolean }>,
  },
  desktop: {
    status: (botId: string) => ipcRenderer.invoke("desktop:status", botId),
    start: (botId: string) => ipcRenderer.invoke("desktop:start", botId),
    stop: (botId: string) => ipcRenderer.invoke("desktop:stop", botId),
    setPlacement: (botId: string, placement: "off" | "host" | "desktop-local" | "desktop-cloud") =>
      ipcRenderer.invoke("desktop:setPlacement", botId, placement),
    engineStatus: () => ipcRenderer.invoke("desktop:engineStatus") as Promise<{
      containerEngine: { engine: "docker" | "podman" | "none"; version?: string; error?: string };
      hostLock: { kind: "bot" | "user"; botId?: string; label: string; since?: number } | null;
      localStatuses: Record<string, { phase: string; containerId?: string; reason?: string }>;
    }>,
  },
  call: {
    summary: (input: {
      sessionId: string;
      botId: string;
      durationMs: number;
      steps?: string[];
      decisions?: Array<{ action: string; decision: string; viaVoice?: boolean }>;
      connected?: boolean;
    }) => ipcRenderer.invoke("call:summary", input),
  },
  files: {
    ingest: (paths: string[]) => ipcRenderer.invoke("files:ingest", paths),
    pick: () => ipcRenderer.invoke("files:pickAttachments"),
    /** 拖进来 / 粘贴的 File 对象 → 本机路径（沙箱里 File.path 不可用） */
    pathOf: (f: File) => webUtils.getPathForFile(f),
    save: (path: string, content: string) => ipcRenderer.invoke("files:save", path, content),
    watch: (path: string, on: boolean) => ipcRenderer.invoke("files:watch", path, on),
  },
  projects: {
    list: () => ipcRenderer.invoke("projects:list"),
    create: (name: string, instructions?: string) => ipcRenderer.invoke("projects:create", name, instructions),
    update: (id: string, patch: { name?: string; instructions?: string }) => ipcRenderer.invoke("projects:update", id, patch),
    remove: (id: string) => ipcRenderer.invoke("projects:remove", id),
    addFiles: (id: string) => ipcRenderer.invoke("projects:addFiles", id),
    removeFile: (id: string, path: string) => ipcRenderer.invoke("projects:removeFile", id, path),
    setForSession: (sid: string, projectId: string | null) => ipcRenderer.invoke("sessions:setProject", sid, projectId),
  },
  usage: { summary: () => ipcRenderer.invoke("usage:summary") },
  embedding: {
    get: () => ipcRenderer.invoke("embedding:get"),
    set: (value: unknown) => ipcRenderer.invoke("embedding:set", value),
    status: () => ipcRenderer.invoke("embedding:status"),
    syncNow: () => ipcRenderer.invoke("embedding:syncNow"),
  },
  config: {
    get: (key: string) => ipcRenderer.invoke("config:get", key),
    set: (key: string, value: unknown) => ipcRenderer.invoke("config:set", key, value),
  },
  share: {
    export: (sessionId: string, format: "png" | "html", msgIds?: number[]) => ipcRenderer.invoke("share:export", sessionId, format, msgIds),
  },
  tasks: {
    list: (botId?: string) => ipcRenderer.invoke("tasks:list", botId),
    calendar: (opts?: { view?: "day" | "three" | "week"; botId?: string | null; day?: number }) =>
      ipcRenderer.invoke("tasks:calendar", opts) as Promise<{
        view: string;
        start: number;
        events: Array<{ taskId: string; botId: string; name: string; at: number; status: string; statusLabel: string }>;
      }>,
    create: (input: any) => ipcRenderer.invoke("tasks:create", input),
    update: (id: string, patch: any) => ipcRenderer.invoke("tasks:update", id, patch),
    remove: (id: string) => ipcRenderer.invoke("tasks:delete", id),
    setEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke("tasks:setEnabled", id, enabled),
    runNow: (id: string) => ipcRenderer.invoke("tasks:runNow", id),
    ensureWebhook: (id: string) => ipcRenderer.invoke("tasks:ensureWebhook", id),
    rotateWebhook: (id: string) => ipcRenderer.invoke("tasks:rotateWebhook", id),
    clearWebhook: (id: string) => ipcRenderer.invoke("tasks:clearWebhook", id),
  },
  demo: {
    status: (botId: string) => ipcRenderer.invoke("demo:status", botId),
    start: (botId: string, opts?: { title?: string; sessionId?: string }) => ipcRenderer.invoke("demo:start", botId, opts),
    cancel: (botId: string) => ipcRenderer.invoke("demo:cancel", botId),
    removeStep: (botId: string, index: number) => ipcRenderer.invoke("demo:removeStep", botId, index),
    finish: (botId: string, opts?: { name?: string; description?: string; cron?: string; in?: string | number; testNow?: boolean; webhook?: boolean }) =>
      ipcRenderer.invoke("demo:finish", botId, opts),
  },
  connect: {
    cards: () => ipcRenderer.invoke("connect:cards"),
    gateway: () => ipcRenderer.invoke("connect:gateway"),
    setGateway: (input: { enabled: boolean; port?: number; host?: string; allowRemote?: boolean }) =>
      ipcRenderer.invoke("connect:setGateway", input),
    probeGateway: () => ipcRenderer.invoke("connect:probeGateway"),
    gatewayMsgToken: () => ipcRenderer.invoke("connect:gatewayMsgToken"),
    rotateGatewayMsgToken: () => ipcRenderer.invoke("connect:rotateGatewayMsgToken"),
    shareBridge: () => ipcRenderer.invoke("connect:shareBridge"),
    saveShareBridge: (input: { base: string; putKey?: string; ttlDays?: number }) =>
      ipcRenderer.invoke("connect:saveShareBridge", input),
    clearShareBridge: () => ipcRenderer.invoke("connect:clearShareBridge"),
    probeShareBridge: () => ipcRenderer.invoke("connect:probeShareBridge"),
    cloudflare: () => ipcRenderer.invoke("connect:cloudflare"),
    saveCloudflare: (input: { apiToken?: string; accountId?: string }) =>
      ipcRenderer.invoke("connect:saveCloudflare", input),
    clearCloudflare: () => ipcRenderer.invoke("connect:clearCloudflare"),
    provisionShareBridge: (input?: { apiToken?: string; accountId?: string; subdomain?: string; ttlDays?: number }) =>
      ipcRenderer.invoke("connect:provisionShareBridge", input),
    listShareLinks: () => ipcRenderer.invoke("connect:listShareLinks"),
    deleteShareLink: (id: string) => ipcRenderer.invoke("connect:deleteShareLink", id),
  },
  checkpoints: {
    list: (sessionId?: string) => ipcRenderer.invoke("checkpoints:list", sessionId),
    detail: (id: string) => ipcRenderer.invoke("checkpoints:detail", id) as Promise<{ ok: boolean; id?: string; path?: string; diffLines?: string[]; added?: number; removed?: number; truncated?: boolean; error?: string }>,
    netBySession: (sessionId: string) => ipcRenderer.invoke("checkpoints:netBySession", sessionId) as Promise<Array<{ path: string; checkpointIds: string[]; existed: boolean; added: number; removed: number; diffLines: string[]; truncated: boolean; editCount: number; latestAt: number }>>,
    undo: (id: string, opts?: { force?: boolean }) => ipcRenderer.invoke("checkpoints:undo", id, opts) as Promise<{ ok: boolean; path?: string; action?: "restored" | "deleted"; conflict?: boolean; error?: string }>,
    redo: (id: string, opts?: { force?: boolean }) => ipcRenderer.invoke("checkpoints:redo", id, opts) as Promise<{ ok: boolean; path?: string; action?: "reapplied"; conflict?: boolean; error?: string }>,
    revertHunk: (id: string, hunkIndex: number, opts?: { force?: boolean }) => ipcRenderer.invoke("checkpoints:revertHunk", id, hunkIndex, opts) as Promise<{ ok: boolean; path?: string; conflict?: boolean; error?: string; remainingAdded?: number; remainingRemoved?: number }>,
    undoBatch: (ids: string[], opts?: { force?: boolean }) => ipcRenderer.invoke("checkpoints:undoBatch", ids, opts) as Promise<{ ok: boolean; hasConflict?: boolean; results: Array<{ id: string; ok: boolean; path?: string; action?: string; conflict?: boolean; error?: string }> }>,
  },
  plan: {
    get: (sessionId: string) => ipcRenderer.invoke("plan:get", sessionId),
    clear: (sessionId: string) => ipcRenderer.invoke("plan:clear", sessionId),
  },
  channels: {
    list: () => ipcRenderer.invoke("channels:list"),
    upsert: (input: {
      id?: string;
      kind: "telegram" | "feishu" | "dingtalk" | "wecom" | "slack" | "discord" | "email";
      name: string;
      botId: string;
      enabled?: boolean;
      botToken?: string;
      appToken?: string;
      appId?: string;
      appSecret?: string;
      allowedChatIds?: string[];
      webhookUrl?: string;
      signSecret?: string;
      targetEmail?: string;
      remoteApproval?: boolean;
      requireMention?: boolean;
    }) => ipcRenderer.invoke("channels:upsert", input),
    verify: (input: Record<string, unknown>) =>
      ipcRenderer.invoke("channels:verify", input) as Promise<{ ok: boolean; botLabel?: string; detail: string }>,
    reconnect: (id: string) => ipcRenderer.invoke("channels:reconnect", id),
    events: (channelId?: string, limit?: number) =>
      ipcRenderer.invoke("channels:events", channelId, limit) as Promise<Array<{ id: string; channelId: string; channelName: string; kind: string; summary: string; at: number }>>,
    setEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke("channels:setEnabled", id, enabled),
    remove: (id: string) => ipcRenderer.invoke("channels:remove", id),
    test: (id: string, text?: string) => ipcRenderer.invoke("channels:test", id, text) as Promise<{ ok: boolean; error?: string }>,
    startPairing: (id: string) => ipcRenderer.invoke("channels:startPairing", id) as Promise<{ active: boolean; expiresAt?: number; captured?: { chatId: string; senderName?: string; text?: string; at: number } }>,
    stopPairing: (id: string) => ipcRenderer.invoke("channels:stopPairing", id),
    pairingState: (id: string) => ipcRenderer.invoke("channels:pairingState", id) as Promise<{ active: boolean; expiresAt?: number; captured?: { chatId: string; senderName?: string; text?: string; at: number } }>,
  },
  integrations: {
    list: () =>
      ipcRenderer.invoke("integrations:list") as Promise<{
        isMacos: boolean;
        items: Array<{
          id: string;
          name: string;
          vendor: string;
          category: "macos_native" | "office_cn" | "engineering" | "browser_research" | "database_files";
          kind: "macos_native" | "mcp";
          badgeText: string;
          badgeColor: string;
          tagline: string;
          capabilities: string[];
          popular?: boolean;
          docsUrl?: string;
          macosModule?: string;
          mcp?: {
            serverId: string;
            name: string;
            command: string;
            args: string[];
            pathArgIndex?: number;
            pathArgKind?: "dir" | "file";
            pathArgLabel?: string;
            pathArgPlaceholder?: string;
          };
          secrets?: Array<{
            secretKey: string;
            envName?: string;
            label: string;
            placeholder: string;
            required?: boolean;
            helpUrl?: string;
          }>;
          installed: boolean;
          enabled: boolean;
          ready: boolean;
          status: "ready" | "needs_secret" | "error" | "disabled" | "not_installed" | "unsupported";
          missingSecrets: string[];
          configuredSecrets: string[];
          mcpServerId?: string;
          mcpConnected?: boolean;
          mcpToolCount?: number;
          mcpError?: string;
          currentPathArg?: string;
        }>;
        readyCount: number;
        installedCount: number;
      }>,
    install: (id: string, opts?: { secrets?: Record<string, string>; pathArg?: string }) =>
      ipcRenderer.invoke("integrations:install", id, opts) as Promise<{ ok: boolean; name?: string; serverId?: string; connected?: boolean; tools?: number; error?: string }>,
    uninstall: (id: string) => ipcRenderer.invoke("integrations:uninstall", id) as Promise<{ ok: boolean; error?: string }>,
    toggleMacos: (moduleId: string, enabled: boolean) =>
      ipcRenderer.invoke("integrations:toggleMacos", moduleId, enabled) as Promise<{ ok: boolean; enabled: boolean }>,
    saveSecrets: (id: string, kv: Record<string, string>, opts?: { pathArg?: string }) =>
      ipcRenderer.invoke("integrations:saveSecrets", id, kv, opts) as Promise<{ ok: boolean; connected?: boolean; tools?: number; error?: string }>,
    test: (id: string) =>
      ipcRenderer.invoke("integrations:test", id) as Promise<{ ok: boolean; detail: string; latencyMs: number }>,
    runMacos: (moduleId: string, action: string, args?: Record<string, unknown>) =>
      ipcRenderer.invoke("integrations:runMacos", moduleId, action, args) as Promise<{ ok: boolean; output: string; items?: string[]; latencyMs: number; error?: string }>,
  },
  pipelines: {
    list: () => ipcRenderer.invoke("pipelines:list") as Promise<Array<{
      id: string;
      name: string;
      description?: string;
      enabled: boolean;
      trigger: { kind: "folder_watch" | "git_change" | "webhook_inbound" | "manual"; watchPath?: string; extensions?: string; webhookToken?: string; debounceMs?: number };
      steps: Array<{ id: string; title: string; botId: string; promptTemplate: string }>;
      notifyChannelId?: string;
      createdAt: number;
      updatedAt: number;
      lastRunAt?: number;
      lastStatus?: "ok" | "error" | "running";
      runCount: number;
    }>>,
    blueprints: () => ipcRenderer.invoke("pipelines:blueprints") as Promise<Array<{
      id: string;
      name: string;
      description: string;
      badge: string;
      trigger: { kind: "folder_watch" | "git_change" | "webhook_inbound" | "manual"; watchPath?: string; extensions?: string; debounceMs?: number };
      steps: Array<{ title: string; roleHint: string; promptTemplate: string }>;
    }>>,
    runs: (pipelineId?: string, limit?: number) =>
      ipcRenderer.invoke("pipelines:runs", pipelineId, limit) as Promise<Array<{
        id: string;
        pipelineId: string;
        pipelineName: string;
        triggerKind: string;
        triggerSummary: string;
        startedAt: number;
        finishedAt: number;
        status: "ok" | "error";
        steps: Array<{ stepId: string; title: string; botId: string; status: "ok" | "error"; outputPreview: string; durationMs: number; error?: string }>;
        notifiedChannel?: boolean;
        error?: string;
      }>>,
    upsert: (input: any) => ipcRenderer.invoke("pipelines:upsert", input),
    setEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke("pipelines:setEnabled", id, enabled),
    remove: (id: string) => ipcRenderer.invoke("pipelines:remove", id),
    cancel: (id: string) => ipcRenderer.invoke("pipelines:cancel", id) as Promise<boolean>,
    generateDraft: (prompt: string) => ipcRenderer.invoke("pipelines:generateDraft", prompt),
    runNow: (id: string, payloadOrOpts?: string | { payload?: string; file?: string }) =>
      ipcRenderer.invoke("pipelines:runNow", id, payloadOrOpts),
    pickDir: () => ipcRenderer.invoke("pipelines:pickDir") as Promise<string | null>,
    pickFile: () => ipcRenderer.invoke("pipelines:pickFile") as Promise<string | null>,
  },
  kb: {
    list: (projectId?: string) => ipcRenderer.invoke("kb:list", projectId),
    status: () => ipcRenderer.invoke("kb:status") as Promise<{ enabled: boolean; embedderId: string | null; vectorizedChunks: number; totalChunks: number }>,
    addFolder: (folderPath: string, opts?: { name?: string; projectId?: string }) => ipcRenderer.invoke("kb:addFolder", folderPath, opts),
    addFile: (filePath: string, opts?: { name?: string; projectId?: string }) => ipcRenderer.invoke("kb:addFile", filePath, opts),
    updateFolder: (id: string, patch: { name?: string; projectId?: string | null }) => ipcRenderer.invoke("kb:updateFolder", id, patch),
    removeFolder: (id: string) => ipcRenderer.invoke("kb:removeFolder", id),
    reindex: (id?: string) => ipcRenderer.invoke("kb:reindex", id),
    search: (query: string, opts?: { limit?: number; folderId?: string; projectId?: string }) => ipcRenderer.invoke("kb:search", query, opts),
    pickFolder: () => ipcRenderer.invoke("kb:pickFolder") as Promise<string | null>,
    pickFiles: () => ipcRenderer.invoke("kb:pickFiles") as Promise<string[]>,
    openFile: (filePath: string, revealOnly?: boolean) => ipcRenderer.invoke("kb:openFile", filePath, revealOnly) as Promise<boolean>,
  },
  issues: {
    list: (filter?: { status?: string; assigneeBotId?: string; parentId?: string }) => ipcRenderer.invoke("issues:list", filter),
    get: (id: string) => ipcRenderer.invoke("issues:get", id),
    create: (input: {
      title: string; description?: string; status?: string; priority?: string; assigneeBotId?: string;
      reviewerBotId?: string; parentId?: string; blockedBy?: string[]; repoPath?: string; autoWorktree?: boolean; requireReview?: boolean; labels?: string[]; autoStart?: boolean;
    }) => ipcRenderer.invoke("issues:create", input),
    update: (id: string, patch: Record<string, unknown>) => ipcRenderer.invoke("issues:update", id, patch),
    comment: (id: string, body: string, kind?: "comment" | "review" | "steer" | "blocker") => ipcRenderer.invoke("issues:comment", id, body, kind),
    handoff: (id: string, toBotId: string, note: string) => ipcRenderer.invoke("issues:handoff", id, toBotId, note),
    review: (id: string, decision: "approve" | "request_changes", note?: string) => ipcRenderer.invoke("issues:review", id, decision, note),
    remove: (id: string) => ipcRenderer.invoke("issues:remove", id),
    run: (id: string, extra?: string) => ipcRenderer.invoke("issues:run", id, extra),
    liveRuns: () => ipcRenderer.invoke("issues:liveRuns") as Promise<Array<{ issueId: string; botId: string; sessionId: string; startedAt: number; lastEventAt: number; phase?: "executing" | "reviewing"; currentTool?: string; stepCount: number; preview?: string }>>,
    stop: (id: string) => ipcRenderer.invoke("issues:stop", id) as Promise<{ ok: boolean; wasLive: boolean }>,
    resume: (id: string) => ipcRenderer.invoke("issues:resume", id) as Promise<{ ok: boolean; sessionId?: string; error?: string }>,
    resumeInterrupted: () => ipcRenderer.invoke("issues:resumeInterrupted") as Promise<{ ok: boolean; count: number; resumedIds: string[] }>,
    provisionWorktree: (id: string, repoPath?: string) => ipcRenderer.invoke("issues:provisionWorktree", id, repoPath),
    worktreeDiff: (id: string) => ipcRenderer.invoke("issues:worktreeDiff", id),
    mergeWorktree: (id: string, opts?: { dryRun?: boolean; cleanup?: boolean }) => ipcRenderer.invoke("issues:mergeWorktree", id, opts) as Promise<{ ok: boolean; commits?: number; conflict?: boolean; summary?: string; error?: string }>,
    removeWorktree: (id: string, deleteBranch?: boolean) => ipcRenderer.invoke("issues:removeWorktree", id, deleteBranch),
  },
  discovery: {
    scan: () => ipcRenderer.invoke("discovery:scan"),
    importProvider: (candidate: { id: string; source: "ollama" | "lmstudio"; name: string; model: string; baseUrl: string }) =>
      ipcRenderer.invoke("discovery:importProvider", candidate),
  },
  extreme: {
    searchFts: (q: string, opts?: { botId?: string; limit?: number }) =>
      ipcRenderer.invoke("extreme:searchFts", q, opts) as Promise<Array<{ sessionId: string; botId: string; msgId: number; role: string; createdAt: number; snippet: string }>>,
    searchStats: () => ipcRenderer.invoke("extreme:searchStats") as Promise<{ backend: string; indexedDocs: number; dbBytes: number }>,
    createBackup: (tag?: string) => ipcRenderer.invoke("extreme:createBackup", tag) as Promise<{ ok: boolean; backupDir: string; files: string[] }>,
    journalInterrupted: () => ipcRenderer.invoke("extreme:journalInterrupted") as Promise<Array<{ runId: string; kind: string; botId: string; sessionId: string; issueId?: string; prompt: string; updatedAt: number; steps: Array<{ at: number; phase: string; tool?: string }> }>>,
    journalDismiss: (runId: string) => ipcRenderer.invoke("extreme:journalDismiss", runId),
    journalResume: (runId: string) => ipcRenderer.invoke("extreme:journalResume", runId) as Promise<{ ok: boolean; sessionId?: string; error?: string }>,
    governorGet: () => ipcRenderer.invoke("extreme:governorGet") as Promise<{ maxDailyTokens: number; maxSessionTurns: number; maxToolRoundsPerTurn?: number; airGapMode: boolean; dryRunMode: boolean; requireTouchIdHighRisk: boolean; autoRouteFastModel: boolean; seatbeltSandbox: boolean; autoSnapshotBeforeShell: boolean; delegationIdleTimeoutSec?: number; delegationMaxTimeoutMin?: number; preferMatureCliForCoding?: boolean; enableSmartTierRouting?: boolean; maxParallelSubagents?: number; fastProviderId?: string; codingProviderId?: string; oracleProviderId?: string; defaultCodingEngine?: "opencode-sdk" | "codex-sdk" | "claude-sdk" | "local-cli" }>,
    governorSet: (patch: Record<string, unknown>) => ipcRenderer.invoke("extreme:governorSet", patch),
    routerStatus: () => ipcRenderer.invoke("extreme:routerStatus") as Promise<{
      preferMatureCliForCoding: boolean;
      enableSmartTierRouting: boolean;
      maxParallelSubagents: number;
      tierPins?: {
        fastProviderId?: string;
        codingProviderId?: string;
        oracleProviderId?: string;
      };
      tiers: {
        fast: { providerId: string; name: string; model?: string; reason: string; pinned?: boolean } | null;
        coding: { providerId: string; name: string; model?: string; reason: string; pinned?: boolean } | null;
        oracle: { providerId: string; name: string; model?: string; reason: string; pinned?: boolean } | null;
      };
      readyClis: Array<{ id: string; label: string; healthy: boolean; cooldownSecLeft: number; lastError?: string; rankScore: number }>;
      providerCircuits: Array<{ id: string; healthy: boolean; cooldownSecLeft: number; lastError?: string }>;
    }>,
    routerResetHealth: () => ipcRenderer.invoke("extreme:routerResetHealth") as Promise<{ ok: boolean }>,
    upstreamSdkStatus: () => ipcRenderer.invoke("extreme:upstreamSdkStatus") as Promise<{
      defaultEngine: "opencode-sdk" | "codex-sdk" | "claude-sdk" | "local-cli";
      packages: Array<{
        id: "opencode-sdk" | "codex-sdk" | "claude-sdk";
        label: string;
        npmPackages: string[];
        version: string;
        binaryReady: boolean;
        binaryPath?: string;
        supportsCustomBaseUrl: boolean;
        license: string;
      }>;
    }>,
    upstreamSdkUpgrade: () => ipcRenderer.invoke("extreme:upstreamSdkUpgrade") as Promise<{
      ok: boolean;
      output: string;
      snapshot: {
        defaultEngine: "opencode-sdk" | "codex-sdk" | "claude-sdk" | "local-cli";
        packages: Array<{
          id: "opencode-sdk" | "codex-sdk" | "claude-sdk";
          label: string;
          npmPackages: string[];
          version: string;
          binaryReady: boolean;
          binaryPath?: string;
          supportsCustomBaseUrl: boolean;
          license: string;
        }>;
      };
    }>,
    worktreeMerge: (input: { repoPath: string; worktreePath: string; branch: string; cleanup?: boolean }) =>
      ipcRenderer.invoke("extreme:worktreeMerge", input) as Promise<{ ok: boolean; commits?: number; conflict?: boolean; summary?: string; error?: string }>,
    worktreeDiscard: (input: { repoPath: string; worktreePath: string; branch?: string }) =>
      ipcRenderer.invoke("extreme:worktreeDiscard", input) as Promise<{ ok: boolean; error?: string }>,
    snapshotCapture: (workspaceDir: string, label?: string) => ipcRenderer.invoke("extreme:snapshotCapture", workspaceDir, label),
    snapshotList: () => ipcRenderer.invoke("extreme:snapshotList") as Promise<Array<{ id: string; label: string; workspaceDir: string; cow: boolean; fileCount: number; createdAt: number }>>,
    snapshotRestore: (snapshotId: string) => ipcRenderer.invoke("extreme:snapshotRestore", snapshotId) as Promise<{ ok: boolean; restoredDir?: string; error?: string }>,
    seatbeltStatus: () => ipcRenderer.invoke("extreme:seatbeltStatus") as Promise<{ available: boolean; platform: string }>,
    seatbeltPreview: (workspaceDir: string, allowNetwork?: boolean) => ipcRenderer.invoke("extreme:seatbeltPreview", workspaceDir, allowNetwork) as Promise<string>,
    dryRunList: (sessionId?: string) => ipcRenderer.invoke("extreme:dryRunList", sessionId) as Promise<Array<{ id: string; sessionId: string; botId: string; tool: string; args: Record<string, unknown>; summary: string; path?: string; previewDiff?: string; added?: number; removed?: number; status: "pending" | "applied" | "rejected"; createdAt: number; result?: string }>>,
    dryRunApprove: (id: string) => ipcRenderer.invoke("extreme:dryRunApprove", id) as Promise<{ ok: boolean; output?: string; error?: string }>,
    dryRunReject: (id: string) => ipcRenderer.invoke("extreme:dryRunReject", id) as Promise<{ ok: boolean }>,
    dryRunClear: (sessionId?: string) => ipcRenderer.invoke("extreme:dryRunClear", sessionId) as Promise<{ ok: boolean }>,
    dlpScrub: (text: string) => ipcRenderer.invoke("extreme:dlpScrub", text) as Promise<{ text: string; redactedCount: number; findings: string[] }>,
    touchIdStatus: () => ipcRenderer.invoke("extreme:touchIdStatus") as Promise<{ available: boolean }>,
    touchIdAuth: (reason?: string) => ipcRenderer.invoke("extreme:touchIdAuth", reason) as Promise<{ ok: boolean; unavailable?: boolean; error?: string }>,
    tearOffStage: (mode: "diffs" | "timeline" | "artifact" | "plugins" | "board" | "realm" | "realm-mini", ctx?: { botId?: string; sessionId?: string }) => ipcRenderer.invoke("extreme:tearOffStage", mode, ctx),
    evolveRecord: (input: { botId: string; kind: "diff_rework" | "undo" | "steer"; note: string; path?: string }) => ipcRenderer.invoke("extreme:evolveRecord", input),
    evolvePending: (botId?: string) => ipcRenderer.invoke("extreme:evolvePending", botId) as Promise<Array<{ id: string; botId: string; rule: string; sourceKind: string; createdAt: number }>>,
    evolvePromote: (id: string) => ipcRenderer.invoke("extreme:evolvePromote", id),
    evolveDismiss: (id: string) => ipcRenderer.invoke("extreme:evolveDismiss", id),
    exportTimeCapsule: (sessionId: string) => ipcRenderer.invoke("extreme:exportTimeCapsule", sessionId) as Promise<{ ok: boolean; path?: string; redactedSecretsCount?: number; error?: string }>,
    localMcpStatus: () => ipcRenderer.invoke("extreme:localMcpStatus") as Promise<{
      running: boolean;
      enabled: boolean;
      port: number;
      endpoint: string;
      token: string;
      clientSnippet: string;
      clientSnippets?: { cursor: string; claudeCode: string; antigravity: string; curl: string };
      tools?: Array<{ name: string; description: string }>;
      recentCalls?: Array<{ id: string; at: number; tool: string; ok: boolean; durationMs: number; summary: string; error?: string }>;
    }>,
    localMcpSetEnabled: (enabled: boolean, port?: number) => ipcRenderer.invoke("extreme:localMcpSetEnabled", enabled, port),
    localMcpRotateToken: () => ipcRenderer.invoke("extreme:localMcpRotateToken"),
    localMcpWriteClient: (target: "cursor" | "claude_code" | "claude_desktop" | "windsurf" | "antigravity" | "vscode") =>
      ipcRenderer.invoke("extreme:localMcpWriteClient", target) as Promise<{ ok: boolean; path: string; backupPath?: string; message: string }>,
    missionStatus: (sessionId: string) =>
      ipcRenderer.invoke("extreme:missionStatus", sessionId) as Promise<{
        contract: {
          missionId: string;
          title: string;
          goal: string;
          domain: string;
          deliverables: Array<{ id: string; title: string; kind: string; passes: boolean; evidence?: string; lastError?: string; awaitingDecisionId?: string }>;
          latestVerify?: { level: string; ok: boolean; summary: string; screenshots?: string[]; at: number };
        } | null;
        roi: { coordCalls: number; productiveCalls: number; coordMs: number; productiveMs: number; rollupProductiveMs?: number; productivePct: number; updatedAt: number };
        autopilot?: {
          missionId: string;
          status: string;
          waveIndex: number;
          maxWaves: number;
          activeWaveDeliverableIds: string[];
          parkReason?: string;
          lastHandoffPath?: string;
        } | null;
        pendingDecisionsCount?: number;
      }>,
    missionVerify: (sessionId: string, maxLevel?: "L0" | "L1" | "L2") =>
      ipcRenderer.invoke("extreme:missionVerify", sessionId, maxLevel) as Promise<{ ok: boolean; report?: any; contract?: any }>,
    missionInitFromDraft: (input: { sessionId: string; botId: string; workspaceDir?: string; autoStartAutopilot?: boolean; draft: any }) =>
      ipcRenderer.invoke("extreme:missionInitFromDraft", input) as Promise<{ ok: boolean; contract?: any; autopilot?: any; error?: string }>,
    groupCompileMission: (groupIdOrName: string, sessionId?: string) =>
      ipcRenderer.invoke("extreme:groupCompileMission", groupIdOrName, sessionId) as Promise<{ ok: boolean; count?: number; error?: string; contract?: any }>,
    decisionsList: (opts?: { status?: "pending" | "resolved" | "dismissed"; sessionId?: string }) =>
      ipcRenderer.invoke("extreme:decisionsList", opts) as Promise<Array<{
        id: string;
        missionId?: string;
        sessionId: string;
        botId: string;
        botName: string;
        deliverableId?: string;
        title: string;
        context: string;
        options: Array<{ id: string; label: string; impact?: string }>;
        blocking: boolean;
        status: "pending" | "resolved" | "dismissed";
        chosenOptionId?: string;
        chosenLabel?: string;
        note?: string;
        createdAt: number;
        resolvedAt?: number;
      }>>,
    decisionResolve: (id: string, optionId: string, note?: string) =>
      ipcRenderer.invoke("extreme:decisionResolve", id, optionId, note) as Promise<{ ok: boolean; item?: any; error?: string }>,
    decisionDismiss: (id: string) =>
      ipcRenderer.invoke("extreme:decisionDismiss", id) as Promise<{ ok: boolean }>,
    autopilotStart: (input: { sessionId: string; botId?: string; maxWaves?: number; workspaceDir?: string; leaseRoots?: string[] }) =>
      ipcRenderer.invoke("extreme:autopilotStart", input) as Promise<{ ok: boolean; state?: any; error?: string }>,
    autopilotStop: (missionId: string) =>
      ipcRenderer.invoke("extreme:autopilotStop", missionId) as Promise<{ ok: boolean }>,
    autopilotStatus: (missionId?: string) =>
      ipcRenderer.invoke("extreme:autopilotStatus", missionId) as Promise<any>,
  },
  plugins: {
    snapshot: () => ipcRenderer.invoke("plugins:snapshot") as Promise<any>,
    install: (specifier: string, opts?: { approvePermissions?: boolean; secrets?: Record<string, string> }) =>
      ipcRenderer.invoke("plugins:install", specifier, opts) as Promise<any>,
    uninstall: (pluginId: string, opts?: { purgeData?: boolean }) =>
      ipcRenderer.invoke("plugins:uninstall", pluginId, opts) as Promise<{ ok: boolean }>,
    setEnabled: (pluginId: string, enabled: boolean) =>
      ipcRenderer.invoke("plugins:setEnabled", pluginId, enabled) as Promise<any>,
    setExecutionMode: (pluginId: string, mode: "worker" | "in-process") =>
      ipcRenderer.invoke("plugins:setExecutionMode", pluginId, mode) as Promise<any>,
    setDevWatch: (pluginId: string, devWatch: boolean) =>
      ipcRenderer.invoke("plugins:setDevWatch", pluginId, devWatch) as Promise<any>,
    trustWorkspace: (pluginId: string) =>
      ipcRenderer.invoke("plugins:trustWorkspace", pluginId) as Promise<any>,
    reload: (pluginId: string) => ipcRenderer.invoke("plugins:reload", pluginId) as Promise<any>,
    grantPermission: (pluginId: string, permission: string) =>
      ipcRenderer.invoke("plugins:grantPermission", pluginId, permission) as Promise<any>,
    updateConfig: (pluginId: string, configPatch: Record<string, unknown>, secretPatch?: Record<string, string>) =>
      ipcRenderer.invoke("plugins:updateConfig", pluginId, configPatch, secretPatch) as Promise<any>,
    healthcheck: (pluginId: string) =>
      ipcRenderer.invoke("plugins:healthcheck", pluginId) as Promise<{ ok: boolean; message: string; checkedAt: number; latencyMs: number }>,
    fork: (sourceId: string, opts?: { newId?: string; newName?: string }) =>
      ipcRenderer.invoke("plugins:fork", sourceId, opts) as Promise<any>,
    createNoCode: (spec: Record<string, unknown>, secrets?: Record<string, string>) =>
      ipcRenderer.invoke("plugins:createNoCode", spec, secrets) as Promise<any>,
    aiGenerate: (prompt: string, opts?: { existingPluginId?: string; fixErrorOnly?: boolean }) =>
      ipcRenderer.invoke("plugins:aiGenerate", prompt, opts) as Promise<any>,
    readFiles: (pluginId: string) =>
      ipcRenderer.invoke("plugins:readFiles", pluginId) as Promise<{ files: Record<string, string> }>,
    writeFile: (pluginId: string, relPath: string, content: string, autoReload?: boolean) =>
      ipcRenderer.invoke("plugins:writeFile", pluginId, relPath, content, autoReload) as Promise<any>,
    testTool: (pluginId: string, toolName: string, args?: Record<string, unknown>) =>
      ipcRenderer.invoke("plugins:testTool", pluginId, toolName, args) as Promise<{ ok: boolean; output: string; durationMs: number }>,
    executeCommand: (pluginId: string, commandId: string, args?: Record<string, unknown>) =>
      ipcRenderer.invoke("plugins:executeCommand", pluginId, commandId, args) as Promise<{ ok: boolean; output: string }>,
    renderPanel: (pluginId: string, panelId: string, themeMode?: "light" | "dark") =>
      ipcRenderer.invoke("plugins:renderPanel", pluginId, panelId, themeMode) as Promise<{ title: string; html: string }>,
    panelRpc: (pluginId: string, method: string, params?: Record<string, unknown>) =>
      ipcRenderer.invoke("plugins:panelRpc", pluginId, method, params) as Promise<{ ok: boolean; result: unknown }>,
    addRegistry: (input: { name: string; indexUrl: string; trusted?: boolean }) =>
      ipcRenderer.invoke("plugins:addRegistry", input) as Promise<any>,
    removeRegistry: (id: string) =>
      ipcRenderer.invoke("plugins:removeRegistry", id) as Promise<{ ok: boolean; removed: boolean }>,
    syncRegistries: () =>
      ipcRenderer.invoke("plugins:syncRegistries") as Promise<{ synced: number; errors: Record<string, string> }>,
    pickLocalDir: () =>
      ipcRenderer.invoke("plugins:pickLocalDir") as Promise<{ canceled: boolean; path?: string }>,
    pickBundleFile: () =>
      ipcRenderer.invoke("plugins:pickBundleFile") as Promise<{ canceled: boolean; path?: string }>,
    exportBundle: (pluginId: string, revealInFinder?: boolean) =>
      ipcRenderer.invoke("plugins:exportBundle", pluginId, revealInFinder) as Promise<{ ok: boolean; path: string; sha256: string; sizeBytes: number }>,
    ecosystemSearch: (query: string, opts?: { source?: "all" | "mcp_registry" | "clawhub" | "dsh_catalog" | "github" | "npm"; limit?: number }) =>
      ipcRenderer.invoke("ecosystem:search", query, opts) as Promise<any>,
    installOpenMcp: (plan: Record<string, unknown>, envValues?: Record<string, string>, opts?: { jobId?: string }) =>
      ipcRenderer.invoke("ecosystem:installMcp", plan, envValues, opts) as Promise<any>,
    installClawHub: (slug: string) =>
      ipcRenderer.invoke("ecosystem:installClawHub", slug) as Promise<any>,
    installDsh: (item: Record<string, unknown>, opts?: { forceTranspile?: boolean; mode?: "instant" | "ai" | "auto"; jobId?: string }) =>
      ipcRenderer.invoke("ecosystem:installDsh", item, opts) as Promise<any>,
    cancelInstall: (jobId: string, opts?: { fallbackInstant?: boolean }) =>
      ipcRenderer.invoke("ecosystem:cancelInstall", jobId, opts) as Promise<{ ok: boolean }>,
    discoverLocalEcosystem: () =>
      ipcRenderer.invoke("ecosystem:discoverLocal") as Promise<any>,
    importLocalEcosystem: (payload: { mcpUids?: string[]; skillUids?: string[] }) =>
      ipcRenderer.invoke("ecosystem:importLocal", payload) as Promise<any>,
    detectRuntimes: () =>
      ipcRenderer.invoke("ecosystem:runtimes") as Promise<any[]>,
    preflightMcp: (cfg: { command?: string; args?: string[]; url?: string }) =>
      ipcRenderer.invoke("ecosystem:preflightMcp", cfg) as Promise<any>,
    importExternalPackage: (input: { localDir?: string; githubRepo?: string }) =>
      ipcRenderer.invoke("ecosystem:importExternalPackage", input) as Promise<any>,
    listStarterBundles: () =>
      ipcRenderer.invoke("ecosystem:bundles") as Promise<any[]>,
    installStarterBundle: (bundleId: string) =>
      ipcRenderer.invoke("ecosystem:installBundle", bundleId) as Promise<any>,
    checkEcosystemUpdates: () =>
      ipcRenderer.invoke("ecosystem:checkUpdates") as Promise<any>,
    wrapMcpAsPlugin: (serverId: string) =>
      ipcRenderer.invoke("ecosystem:wrapMcpAsPlugin", serverId) as Promise<any>,
    mcpOAuthStatuses: () =>
      ipcRenderer.invoke("mcp:oauthStatuses") as Promise<Record<string, any>>,
    mcpOAuthStart: (input: { serverId: string; serverUrl: string; clientId?: string; scopes?: string[] }) =>
      ipcRenderer.invoke("mcp:oauthStart", input) as Promise<any>,
    mcpOAuthRevoke: (serverId: string) =>
      ipcRenderer.invoke("mcp:oauthRevoke", serverId) as Promise<{ ok: boolean }>,
    safeModeToggle: (enable: boolean) =>
      ipcRenderer.invoke("plugins:safeModeToggle", enable) as Promise<{ ok: boolean; active: boolean; affected: number }>,
    upgradeEcosystemItem: (item: { kind: "plugin" | "mcp"; id: string; packageName?: string; latestVersion?: string }) =>
      ipcRenderer.invoke("ecosystem:upgradeItem", item) as Promise<any>,
    exportEcosystemProfile: (saveDialog = true) =>
      ipcRenderer.invoke("ecosystem:exportProfile", saveDialog) as Promise<any>,
    importEcosystemProfile: (rawJson?: string) =>
      ipcRenderer.invoke("ecosystem:importProfile", rawJson) as Promise<any>,
  },
  quickbar: {
    toggle: () => ipcRenderer.invoke("quickbar:toggle"),
    hide: () => ipcRenderer.invoke("quickbar:hide"),
    resize: (height: number) => ipcRenderer.invoke("quickbar:resize", height),
    clipboard: () => ipcRenderer.invoke("quickbar:clipboard") as Promise<string>,
    clipboardHistory: () => ipcRenderer.invoke("quickbar:clipboardHistory") as Promise<Array<{ id: string; text: string; at: number }>>,
    clearClipboardHistory: () => ipcRenderer.invoke("quickbar:clearClipboardHistory"),
    captureRegion: () => ipcRenderer.invoke("quickbar:captureRegion") as Promise<{ path?: string; dataUrl?: string; cancelled?: boolean } | null>,
    captureScreen: () => ipcRenderer.invoke("quickbar:captureScreen") as Promise<{ path: string; dataUrl: string } | null>,
    openInMain: (botId: string, sessionId?: string | null) => ipcRenderer.invoke("quickbar:openInMain", botId, sessionId),
  },
};

type StreamBlock = { type: string; text?: string; tool?: string; callId?: string; args?: any; result?: string; status?: string };

const onPetEvent = (cb: (event: { type: string; text?: string; title?: string }) => void) => {
  const listener = (_e: IpcRendererEvent, ev: { type: string; text?: string; title?: string }) => cb(ev);
  ipcRenderer.on("pet:event", listener);
  return () => ipcRenderer.removeListener("pet:event", listener);
};

/** 流式会话：注册增量块回调（text/tool_call），返回取消函数 */
const onChatStream = (cb: (chunk: StreamBlock) => void) => {
  const listener = (_e: IpcRendererEvent, ev: StreamBlock) => cb(ev);
  ipcRenderer.on("chat:stream", listener);
  return () => ipcRenderer.removeListener("chat:stream", listener);
};

/** 宠物请求打开主面板会话（聚焦 + 跳转） */
const onBotCreated = (cb: (ev: { botId: string; sessionId: string }) => void) => {
  const listener = (_: unknown, ev: { botId: string; sessionId: string }) => cb(ev);
  ipcRenderer.on("bot:created", listener);
  return () => ipcRenderer.removeListener("bot:created", listener);
};
const onOpenSession = (cb: (sessionId: string | null) => void) => {
  const listener = (_e: IpcRendererEvent, sid: string | null) => cb(sid);
  ipcRenderer.on("window:open-session", listener);
  return () => ipcRenderer.removeListener("window:open-session", listener);
};

/** 宠物窗口：全局鼠标位置（相对窗口坐标），用于 Live2D 视线跟随 */
const onPetCursor = (cb: (p: { x: number; y: number }) => void) => {
  const listener = (_e: IpcRendererEvent, p: { x: number; y: number }) => cb(p);
  ipcRenderer.on("pet:cursor", listener);
  return () => ipcRenderer.removeListener("pet:cursor", listener);
};

/** bot.ask 期间被问 bot 的流式输出（parentSessionId = 发起提问的会话） */
const onB2bStream = (cb: (ev: { parentSessionId: string; botId: string; block: StreamBlock }) => void) => {
  const listener = (_e: IpcRendererEvent, ev: { parentSessionId: string; botId: string; block: StreamBlock }) => cb(ev);
  ipcRenderer.on("chat:b2b", listener);
  return () => ipcRenderer.removeListener("chat:b2b", listener);
};

/** 任意新消息落盘（定时任务、bot 间问答、被 @ 回复等后台消息） */
const onStatus = (cb: (st: { botId: string; state: string; currentTask?: string }) => void) => {
  const listener = (_e: IpcRendererEvent, st: { botId: string; state: string; currentTask?: string }) => cb(st);
  ipcRenderer.on("status:changed", listener);
  return () => ipcRenderer.removeListener("status:changed", listener);
};

const onNewMessage = (cb: (m: { sessionId: string; from: string; to: string }) => void) => {
  const listener = (_e: IpcRendererEvent, m: { sessionId: string; from: string; to: string }) => cb(m);
  ipcRenderer.on("messages:new", listener);
  return () => ipcRenderer.removeListener("messages:new", listener);
};

const onAppChanged = (cb: (what: string) => void) => {
  const listener = (_e: IpcRendererEvent, what: string) => cb(what);
  ipcRenderer.on("app:changed", listener);
  return () => ipcRenderer.removeListener("app:changed", listener);
};

const on = (channel: string) => (cb: (p: any) => void) => {
  const listener = (_e: unknown, p: any) => cb(p);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};
const exposedBridge = {
  ...api, onPetEvent, onChatStream, onOpenSession, onBotCreated, onPetCursor, onB2bStream, onNewMessage, onStatus, onAppChanged,
  onConsentRequest: on("consent:request"), onConsentResolved: on("consent:resolved"), onGroupProgress: on("group:progress"),   onNotifyState: on("notify:state"),
  onNotifyChip: on("notify:chip"),
  onReactionDeliver: on("reaction:deliver"),
  onInboxChanged: on("inbox:changed"),
  onInboxOpenNeeds: on("inbox:openNeeds"),
  onThreadsChanged: on("threads:changed"),
  onSuggestions: on("chat:suggestions"), onFileChanged: on("files:changed"), onImportLink: on("bots:importLink"),
  onOpenAbout: on("app:openAbout"),
  onCodingScreen: on("coding:screen"),
  onCodingBytes: on("coding:bytes"),
  onBrowserState: on("browser:state"),
  onInspectorEvent: on("inspector:event"),
  onHostChanged: on("host:changed"),
  onPlacesChanged: on("places:changed"),
  onPlanState: on("plan:state"),
  onIssuesChanged: on("issues:changed"),
  onIssuesLive: on("issues:live"),
  onDryRunChanged: on("dryrun:changed"),
  onPluginUiEvent: on("plugins:ui-event"),
  onPluginOpenPanel: on("plugins:open-panel"),
  onPluginInstallProgress: on("plugins:install-progress"),
  onOpenOrgArchitect: on("org:openArchitect"),
  onOrgArchitectProgress: on("orgArchitect:progress"),
  onDecisionsChanged: on("decisions:changed"),
  onAutopilotChanged: on("autopilot:changed"),
  onRealmHud: on("realm:hud-command"),
  onRealmStreamDelta: on("realm:stream-delta"),
  onRealmRealtime: on("realm:realtime-event"),
  onRealmSummon: on("realm:summon"),
  onRealmModelProgress: on("realm:model-progress"),
  theme: {
    set: (mode: "auto" | "light" | "dark") => ipcRenderer.send("theme:set", mode),
  },
  onThemeChanged: on("theme:changed"),
};
contextBridge.exposeInMainWorld("harness", exposedBridge);
export type { StreamBlock };
export type HarnessApi = typeof api;
export type HarnessBridge = typeof exposedBridge;
