import { randomUUID } from "node:crypto";
import type { Bot } from "./types";
import type { Store } from "./store";
import type { ConsentCenter } from "./consent-center";
import { defaultAvatar } from "./avatar";
import {
  applyBotPermissionProfile,
  type PermissionEnvContext,
} from "./bot-permission-profile";
import {
  buildSystemPrompt,
  extractModel,
  inferArchetypeColor,
  ruleParse,
  type ParsedCreateRequest,
} from "./bot-draft-parse";

export {
  buildSystemPrompt,
  extractModel,
  inferArchetypeColor,
  ruleParse,
  type ParsedCreateRequest,
};

export interface LLMParser {
  parseCreate(text: string): Promise<ParsedCreateRequest | null>;
}

/**
 * 一句话创建 bot。
 * 优先用 LLMParser（注入），不可用时回退到规则抽取。
 */
export class AgentRegistry {
  constructor(private store: Store, private parser?: LLMParser) {}

  /** 只解析、不落盘——创建页预填用 */
  async draftFromText(text: string): Promise<ParsedCreateRequest> {
    return (this.parser && (await this.parser.parseCreate(text).catch(() => null))) || ruleParse(text);
  }

  async createBotFromText(
    text: string,
    opts?: {
      defaultProviderId?: string;
      petEnabled?: boolean;
      skipLlmParse?: boolean;
      consent?: ConsentCenter;
      permissionEnv?: PermissionEnvContext;
    },
  ): Promise<Bot> {
    const parsed = opts?.skipLlmParse ? ruleParse(text) : await this.draftFromText(text);
    const providerId = parsed.providerId || opts?.defaultProviderId || this.store.getDefaultProvider()?.id || "default";
    const id = randomUUID();
    const fallbackAvatar = defaultAvatar(id);
    const archetypeColor = inferArchetypeColor(`${parsed.name} ${parsed.role} ${parsed.persona}`);
    let bot: Bot = {
      id,
      name: parsed.name,
      role: parsed.role,
      persona: parsed.persona,
      providerId,
      model: parsed.model,
      systemPrompt: parsed.systemPrompt || buildSystemPrompt(parsed),
      // 桌宠不随创建默认上台；要宠物请在详情打开，或一句话里明确说要桌宠
      petEnabled: opts?.petEnabled ?? parsed.petEnabled ?? false,
      createdAt: Date.now(),
      avatar: archetypeColor ? { shape: fallbackAvatar.shape, color: archetypeColor } : fallbackAvatar,
    };
    if (opts?.consent) {
      const { botPatch } = applyBotPermissionProfile({
        bot,
        consent: opts.consent,
        env: opts.permissionEnv,
      });
      bot = {
        ...bot,
        ...(botPatch.disabledPlugins?.length ? { disabledPlugins: botPatch.disabledPlugins } : {}),
        ...(botPatch.disabledMcpServers?.length ? { disabledMcpServers: botPatch.disabledMcpServers } : {}),
        ...(botPatch.disabledSkills?.length ? { disabledSkills: botPatch.disabledSkills } : {}),
        ...(botPatch.computer ? { computer: botPatch.computer } : {}),
      };
    }
    this.store.saveBot(bot);
    return bot;
  }

  updateBot(id: string, patch: Partial<Bot>): Bot | null {
    const bot = this.store.getBot(id);
    if (!bot) return null;
    const next = { ...bot, ...patch, id };
    this.store.saveBot(next);
    return next;
  }

  listBots(): Bot[] {
    return this.store.listBots();
  }

  getBot(id: string): Bot | null {
    return this.store.getBot(id);
  }

  deleteBot(id: string) {
    this.store.deleteBot(id);
  }

  setPetEnabled(id: string, enabled: boolean): Bot | null {
    return this.updateBot(id, { petEnabled: enabled });
  }
}
